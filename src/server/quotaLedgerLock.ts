import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/** Persistence is opt-in outside production and can be explicitly disabled. */
export function quotaLedgerPersistenceEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const explicit = env.ALO_QUOTA_LEDGER_PERSIST?.trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(explicit || "")) return true;
  if (["0", "false", "no", "off"].includes(explicit || "")) return false;
  return env.NODE_ENV === "production";
}

interface LockOwner {
  ownerId: string;
  pid: number;
  expiresAt: number;
}

const LOCK_TTL_MS = 30_000;
const LOCK_TIMEOUT_MS = 1_000;
const LOCK_POLL_MS = 10;

// All callers are synchronous. A set, rather than a single boolean, also
// permits a short nested operation on a different ledger lock without
// accidentally releasing the outer operation's ownership.
const activeLockDirectories = new Set<string>();

function sleepSync(ms: number): void {
  // The ledger API is synchronous. This bounded wait is only for contention;
  // the critical section itself contains no await and is intentionally short.
  const buffer = new SharedArrayBuffer(4);
  Atomics.wait(new Int32Array(buffer), 0, 0, ms);
}

function readOwner(directory: string): LockOwner | null {
  try {
    const owner = JSON.parse(fs.readFileSync(path.join(directory, "owner.json"), "utf8")) as LockOwner;
    if (
      typeof owner.ownerId !== "string" ||
      typeof owner.pid !== "number" ||
      !Number.isFinite(owner.expiresAt)
    ) return null;
    return owner;
  } catch {
    return null;
  }
}

function writeOwner(directory: string, owner: LockOwner): void {
  const temporary = path.join(
    directory,
    `owner.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`
  );
  try {
    fs.writeFileSync(temporary, JSON.stringify(owner), { encoding: "utf8", mode: 0o600, flag: "wx" });
    fs.renameSync(temporary, path.join(directory, "owner.json"));
  } finally {
    try { fs.rmSync(temporary, { force: true }); } catch { /* best effort */ }
  }
}

function lockIsStale(directory: string, now: number): boolean {
  const owner = readOwner(directory);
  if (owner) return owner.expiresAt <= now;
  try {
    // A just-created directory may not have its owner file yet.
    return now - fs.statSync(directory).mtimeMs > 5_000;
  } catch {
    return true;
  }
}

function takeOverStale(directory: string): boolean {
  const tombstone = `${directory}.stale-${process.pid}-${crypto.randomBytes(4).toString("hex")}`;
  try {
    fs.renameSync(directory, tombstone);
  } catch {
    return false;
  }
  try { fs.rmSync(tombstone, { recursive: true, force: true }); } catch { /* inert leftover */ }
  return true;
}

function acquire(directory: string): { ownerId: string; release: () => void } {
  const started = Date.now();
  for (;;) {
    const ownerId = `${process.pid}-${crypto.randomBytes(6).toString("hex")}`;
    try {
      fs.mkdirSync(directory, { mode: 0o700 });
      const owner: LockOwner = { ownerId, pid: process.pid, expiresAt: Date.now() + LOCK_TTL_MS };
      try {
        writeOwner(directory, owner);
      } catch (error) {
        fs.rmSync(directory, { recursive: true, force: true });
        throw error;
      }
      let released = false;
      return {
        ownerId,
        release: () => {
          if (released) return;
          released = true;
          const current = readOwner(directory);
          if (current?.ownerId === ownerId) fs.rmSync(directory, { recursive: true, force: true });
        }
      };
    } catch (error: any) {
      if (error?.code !== "EEXIST") throw error;
    }

    const now = Date.now();
    if (lockIsStale(directory, now) && takeOverStale(directory)) continue;
    if (now - started >= LOCK_TIMEOUT_MS) {
      throw new Error(`Timed out waiting for quota ledger lock at ${directory}.`);
    }
    sleepSync(LOCK_POLL_MS);
  }
}

/**
 * Run a short synchronous ledger critical section under an inter-process lock.
 * A stale lock is taken over only after its owner expires. Callers must not
 * await inside the callback; nested callers reuse the outer lock.
 */
export function withQuotaLedgerFileLock<T>(filePath: string, callback: () => T): T {
  if (!quotaLedgerPersistenceEnabled()) return callback();
  const directory = `${path.resolve(filePath)}.lock`;
  if (activeLockDirectories.has(directory)) return callback();
  fs.mkdirSync(path.dirname(directory), { recursive: true, mode: 0o700 });
  const lock = acquire(directory);
  activeLockDirectories.add(directory);
  try {
    return callback();
  } finally {
    activeLockDirectories.delete(directory);
    lock.release();
  }
}
