/**
 * Cross-process file locks and leases.
 *
 * The gateway persists state in a JSON file. Within one Node process all writes
 * are serialized by an in-process promise chain, but two processes (a second
 * replica, a `--watch` worker, a CLI maintenance command) would race: read A,
 * read B, write A, write B loses A's update. This module provides an advisory
 * lock built on `mkdir` (atomic on every supported filesystem) with:
 *
 *  - an owner record (pid, host, acquisition time, expiry),
 *  - heartbeat renewal so a long transaction is not mistaken for a crash,
 *  - stale-takeover: an expired lock is renamed out of the way and rebuilt, so
 *    only one contender can take it over,
 *  - release that only removes the lock when the caller still owns it.
 *
 * Locks are advisory: every writer must use them. For a multi-host deployment a
 * shared network filesystem with reliable `mkdir` semantics is required; the
 * recommended production path is still a real database (see DB-PG).
 */
import crypto from "crypto";
import fs from "fs";
import os from "os";
import path from "path";

export class FileLockTimeoutError extends Error {
  readonly code = "ELOCKTIMEOUT";
  constructor(lockName: string, waitedMs: number) {
    super(`Timed out after ${waitedMs}ms waiting for cross-process lock "${lockName}".`);
    this.name = "FileLockTimeoutError";
  }
}

export interface FileLockHandle {
  name: string;
  ownerId: string;
  acquiredAt: number;
  expiresAt: number;
  /** True when this process renewed the lock at least once. */
  renewed: boolean;
  /** Idempotent; removes the lock only if this handle still owns it. */
  release: () => Promise<void>;
}

export interface FileLockOptions {
  /** How long the lock is considered valid without a heartbeat. */
  ttlMs?: number;
  /** Give up after this long. */
  timeoutMs?: number;
  /** Renew `expiresAt` while held (transactions can outlive a short TTL). */
  heartbeat?: boolean;
  pollMs?: number;
}

interface OwnerRecord {
  ownerId: string;
  pid: number;
  host: string;
  acquiredAt: number;
  expiresAt: number;
  purpose?: string;
}

const DEFAULT_TTL_MS = 30_000;
const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_POLL_MS = 25;
const HEARTBEAT_DIVISOR = 3;

function locksDisabled(): boolean {
  const raw = process.env.ALO_FILE_LOCK_DISABLED?.trim().toLowerCase();
  return raw === "1" || raw === "true" || raw === "yes" || raw === "on";
}

export function getLockRoot(): string {
  const explicit = process.env.ALO_FILE_LOCK_DIR?.trim();
  if (explicit) return path.resolve(explicit);
  const dataDir = process.env.ALO_GATEWAY_DATA_DIR?.trim();
  const base = dataDir ? path.resolve(dataDir) : path.join(process.cwd(), "tmp");
  return path.join(base, "locks");
}

function sanitize(name: string): string {
  const clean = name.replace(/[^a-zA-Z0-9._-]/g, "_");
  if (!clean) throw new Error("Lock name must contain at least one safe character.");
  return clean;
}

function lockPath(name: string): string {
  return path.join(getLockRoot(), `${sanitize(name)}.lock`);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function ensureRoot(): void {
  fs.mkdirSync(getLockRoot(), { recursive: true, mode: 0o700 });
}

function readOwner(dir: string): OwnerRecord | null {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(dir, "owner.json"), "utf-8")) as OwnerRecord;
    if (!parsed || typeof parsed.ownerId !== "string" || typeof parsed.expiresAt !== "number") return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeOwner(dir: string, owner: OwnerRecord): void {
  const tmp = path.join(dir, `owner.${process.pid}.${crypto.randomBytes(3).toString("hex")}.tmp`);
  fs.writeFileSync(tmp, JSON.stringify(owner), { encoding: "utf-8", mode: 0o600 });
  fs.renameSync(tmp, path.join(dir, "owner.json"));
}

function isExpired(dir: string, owner: OwnerRecord | null, now: number): boolean {
  if (owner) return owner.expiresAt <= now;
  // A directory without an owner record is either mid-acquisition by another
  // process or a crash between mkdir and write. Give the writer a grace period
  // derived from the directory mtime before declaring it stale.
  try {
    const stat = fs.statSync(dir);
    return now - stat.mtimeMs > 5_000;
  } catch {
    return true;
  }
}

/**
 * Removes a stale lock by atomically renaming it out of the way. Only one
 * contender can rename a given directory, so takeover cannot produce two owners.
 */
function takeOverStale(dir: string): boolean {
  const tombstone = `${dir}.stale-${process.pid}-${crypto.randomBytes(4).toString("hex")}`;
  try {
    fs.renameSync(dir, tombstone);
  } catch {
    return false;
  }
  try {
    fs.rmSync(tombstone, { recursive: true, force: true });
  } catch {
    // Best effort: a leftover tombstone is inert (the lock path is free).
  }
  return true;
}

function createLock(name: string, purpose?: string, ttlMs = DEFAULT_TTL_MS): FileLockHandle {
  ensureRoot();
  const dir = lockPath(name);
  const now = Date.now();
  const owner: OwnerRecord = {
    ownerId: `${process.pid}-${crypto.randomBytes(6).toString("hex")}`,
    pid: process.pid,
    host: os.hostname(),
    acquiredAt: now,
    expiresAt: now + ttlMs,
    purpose
  };
  fs.mkdirSync(dir, { mode: 0o700 });
  try {
    writeOwner(dir, owner);
  } catch (err) {
    fs.rmSync(dir, { recursive: true, force: true });
    throw err;
  }

  let released = false;
  let timer: ReturnType<typeof setInterval> | undefined;
  const handle: FileLockHandle = {
    name,
    ownerId: owner.ownerId,
    acquiredAt: owner.acquiredAt,
    expiresAt: owner.expiresAt,
    renewed: false,
    release: async () => {
      if (released) return;
      released = true;
      if (timer) clearInterval(timer);
      const current = readOwner(dir);
      if (!current || current.ownerId !== owner.ownerId) return;
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        // A failed removal only costs another wait for the next contender; the
        // lock expires on its own.
      }
    }
  };
  return handle;
}

function startHeartbeat(handle: FileLockHandle, ttlMs: number, purpose?: string): void {
  const dir = lockPath(handle.name);
  const every = Math.max(250, Math.floor(ttlMs / HEARTBEAT_DIVISOR));
  const timer = setInterval(() => {
    try {
      const current = readOwner(dir);
      if (!current || current.ownerId !== handle.ownerId) return;
      const now = Date.now();
      writeOwner(dir, { ...current, expiresAt: now + ttlMs, purpose });
      handle.expiresAt = now + ttlMs;
      handle.renewed = true;
    } catch {
      // The next contender will treat the lock as expired; the operation that
      // holds it must complete and release as usual.
    }
  }, every);
  timer.unref?.();
  // The handle's release clears the interval through this closure.
  const originalRelease = handle.release;
  handle.release = async () => {
    clearInterval(timer);
    await originalRelease();
  };
}

/**
 * Acquires a named cross-process lock, waiting up to `timeoutMs`.
 * Throws `FileLockTimeoutError` when the wait expires (callers fail closed).
 */
export async function acquireFileLock(
  name: string,
  options: FileLockOptions & { purpose?: string } = {}
): Promise<FileLockHandle> {
  const ttlMs = Math.max(1_000, options.ttlMs ?? DEFAULT_TTL_MS);
  const timeoutMs = Math.max(0, options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const pollMs = Math.max(5, options.pollMs ?? DEFAULT_POLL_MS);
  const started = Date.now();

  if (locksDisabled()) {
    return {
      name: sanitize(name),
      ownerId: `disabled-${process.pid}`,
      acquiredAt: started,
      expiresAt: Number.MAX_SAFE_INTEGER,
      renewed: false,
      release: async () => undefined
    };
  }

  const dir = lockPath(name);
  ensureRoot();

  for (;;) {
    try {
      const handle = createLock(name, options.purpose, ttlMs);
      if (options.heartbeat !== false) startHeartbeat(handle, ttlMs, options.purpose);
      return handle;
    } catch (err: any) {
      if (err?.code !== "EEXIST") throw err;
    }

    const now = Date.now();
    const owner = readOwner(dir);
    if (isExpired(dir, owner, now)) {
      // Another contender may win the rename; loop and retry either way.
      takeOverStale(dir);
      continue;
    }

    if (now - started >= timeoutMs) {
      throw new FileLockTimeoutError(name, now - started);
    }
    await sleep(pollMs + Math.floor(Math.random() * pollMs));
  }
}

/**
 * Single-attempt acquisition for leases (no waiting). Returns null when another
 * live owner holds it. Expired leases are taken over immediately.
 */
export function tryAcquireLease(name: string, ttlMs: number, purpose?: string): FileLockHandle | null {
  if (locksDisabled()) {
    return {
      name: sanitize(name),
      ownerId: `disabled-${process.pid}`,
      acquiredAt: Date.now(),
      expiresAt: Number.MAX_SAFE_INTEGER,
      renewed: false,
      release: async () => undefined
    };
  }
  ensureRoot();
  try {
    return createLock(name, purpose, Math.max(1_000, ttlMs));
  } catch (err: any) {
    if (err?.code !== "EEXIST") throw err;
  }
  const dir = lockPath(name);
  const owner = readOwner(dir);
  if (!isExpired(dir, owner, Date.now())) return null;
  if (!takeOverStale(dir)) return null;
  try {
    return createLock(name, purpose, Math.max(1_000, ttlMs));
  } catch {
    return null;
  }
}

/** Convenience wrapper that releases the lock even when `fn` throws. */
export async function withFileLock<T>(
  name: string,
  fn: () => Promise<T> | T,
  options: FileLockOptions & { purpose?: string } = {}
): Promise<T> {
  const handle = await acquireFileLock(name, options);
  try {
    return await fn();
  } finally {
    await handle.release();
  }
}

/** Diagnostic view of a lock (never throws). */
export function inspectLock(name: string): { held: boolean; owner?: OwnerRecord; expired?: boolean } {
  const dir = lockPath(name);
  if (!fs.existsSync(dir)) return { held: false };
  const owner = readOwner(dir);
  return { held: true, owner: owner || undefined, expired: owner ? owner.expiresAt <= Date.now() : undefined };
}
