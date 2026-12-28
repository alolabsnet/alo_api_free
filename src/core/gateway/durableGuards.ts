/**
 * Durable account guards — cross-process quota reservations and RPM windows.
 *
 * The in-process guard in `accountGuard.ts` is correct for one Node process. A
 * second process (another replica, a maintenance worker, a test worker) has its
 * own maps, so two processes could each admit "the last" request against one
 * daily quota. This module keeps the same semantics but stores the state in a
 * small JSON file guarded by the cross-process file lock:
 *
 *   read current rows -> prune expired -> check committed + reserved + estimate
 *   -> insert -> atomic write -> release lock
 *
 * The read/check/insert happens while the lock is held, so two independent
 * processes cannot both pass. Reservations carry an expiry (crash recovery): a
 * process that dies without releasing leaves a row that is pruned by the next
 * operation after the TTL, so capacity is never leaked permanently.
 *
 * Honest scope: this makes coordination correct for processes sharing the same
 * data directory (single host or a filesystem with atomic `mkdir` + `rename`).
 * It is not a substitute for a transactional database across hosts — see
 * docs/operations/SCALABILITY.md and DB-PG.
 */
import crypto from "crypto";
import fs from "fs";
import path from "path";
import type { RotationReasonCode } from "../../types";
import { acquireFileLock } from "../storage/fileLock";

const WINDOW_MS = 60_000;
const DEFAULT_RESERVATION_TTL_MS = 180_000;
const LOCK_TTL_MS = 15_000;
const LOCK_TIMEOUT_MS = 10_000;
const MAX_ROWS_PER_ACCOUNT = 500;
const MAX_RPM_ENTRIES = 1_000;

export interface DurableReservationRow {
  id: string;
  tokens: number;
  owner: string;
  expiresAt: number;
}

interface GuardFile {
  version: 1;
  reservations: Record<string, DurableReservationRow[]>;
  rpm: Record<string, number[]>;
}

export interface DurableReservationResult {
  ok: boolean;
  limit: number;
  committed: number;
  reserved: number;
  statusCode?: number;
  reasonCode?: RotationReasonCode;
  error?: string;
  /** Async: removes the persisted row under the cross-process lock. */
  release: () => Promise<void>;
}

const noopRelease = async () => undefined;

/** `durable` (default) coordinates across processes; `process` keeps the legacy maps. */
export function durableGuardsMode(env: NodeJS.ProcessEnv = process.env): "durable" | "process" {
  const raw = (env.ALO_ACCOUNT_GUARD_STORE || "").trim().toLowerCase();
  if (["process", "memory", "local", "off", "0", "false"].includes(raw)) return "process";
  return "durable";
}

export function getGuardsFilePath(): string {
  const dataDir = process.env.ALO_GATEWAY_DATA_DIR?.trim();
  const base = dataDir ? path.resolve(dataDir) : path.join(process.cwd(), "tmp");
  return path.join(base, "alo_account_guards.json");
}

const EMPTY: GuardFile = { version: 1, reservations: {}, rpm: {} };

function readGuardFile(): GuardFile {
  try {
    const raw = fs.readFileSync(getGuardsFilePath(), "utf-8");
    const parsed = JSON.parse(raw) as Partial<GuardFile>;
    if (!parsed || typeof parsed !== "object") return { ...EMPTY };
    return {
      version: 1,
      reservations:
        parsed.reservations && typeof parsed.reservations === "object" ? parsed.reservations : {},
      rpm: parsed.rpm && typeof parsed.rpm === "object" ? parsed.rpm : {}
    };
  } catch {
    // Missing or unreadable guard state means "nothing reserved". This is the
    // fail-safe direction for expired rows only because every row carries an
    // expiry; live in-flight work also exists in the caller's memory.
    return { ...EMPTY };
  }
}

function writeGuardFile(data: GuardFile): void {
  const target = getGuardsFilePath();
  fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
  const tmp = `${target}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data), { encoding: "utf-8", mode: 0o600 });
  fs.renameSync(tmp, target);
}

function prune(data: GuardFile, now: number): GuardFile {
  const reservations: GuardFile["reservations"] = {};
  for (const [accountId, rows] of Object.entries(data.reservations)) {
    const live = (Array.isArray(rows) ? rows : [])
      .filter((row) => row && Number.isFinite(row.expiresAt) && row.expiresAt > now)
      .slice(-MAX_ROWS_PER_ACCOUNT);
    if (live.length > 0) reservations[accountId] = live;
  }
  const rpm: GuardFile["rpm"] = {};
  for (const [accountId, stamps] of Object.entries(data.rpm)) {
    const cutoff = now - WINDOW_MS;
    const live = (Array.isArray(stamps) ? stamps : [])
      .filter((ts) => Number.isFinite(ts) && ts > cutoff)
      .slice(-MAX_RPM_ENTRIES);
    if (live.length > 0) rpm[accountId] = live;
  }
  return { version: 1, reservations, rpm };
}

function normalizeLimit(value: number | undefined): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.floor(n);
}

/** Read-only view of persisted reservations (stale rows excluded). */
export function peekReservedTokensDurable(accountId: string, now = Date.now()): number {
  const data = readGuardFile();
  const rows = data.reservations?.[accountId];
  if (!Array.isArray(rows)) return 0;
  return rows.filter((row) => row.expiresAt > now).reduce((sum, row) => sum + Math.max(0, row.tokens), 0);
}

/** Read-only view of persisted RPM usage inside the current 60s window. */
export function peekRpmUsedDurable(accountId: string, now = Date.now()): number {
  const stamps = readGuardFile().rpm?.[accountId];
  if (!Array.isArray(stamps)) return 0;
  return stamps.filter((ts) => ts > now - WINDOW_MS).length;
}

export interface DurableReservationInput {
  accountId: string;
  estimatedTokens: number;
  dailyTokenQuota: number;
  usedTokensToday: number;
  /** Authoritative committed usage, read while the lock is held. */
  committedTokens?: () => number;
  ttlMs?: number;
  now?: number;
}

/**
 * Atomically admits or rejects an estimated token spend across processes.
 * Rejections fail closed (a lock timeout is a rejection, never an admission).
 */
export async function reserveAccountTokensDurable(
  input: DurableReservationInput
): Promise<DurableReservationResult> {
  const limit = normalizeLimit(input.dailyTokenQuota);
  const estimated = Math.max(0, Math.ceil(Number(input.estimatedTokens) || 0));
  let committedRaw = Number(input.usedTokensToday) || 0;
  if (input.committedTokens) {
    try {
      committedRaw = Number(input.committedTokens());
    } catch {
      // Keep the caller-provided value; the guard must not fail open.
    }
  }
  const committed = Math.max(0, committedRaw);

  if (!input.accountId || limit === 0) {
    return { ok: true, limit: 0, committed, reserved: 0, release: noopRelease };
  }

  const now = input.now ?? Date.now();
  let lock;
  try {
    lock = await acquireFileLock("account-guards", {
      ttlMs: LOCK_TTL_MS,
      timeoutMs: LOCK_TIMEOUT_MS,
      purpose: "account quota reservation"
    });
  } catch (err: any) {
    return {
      ok: false,
      limit,
      committed,
      reserved: 0,
      statusCode: 429,
      reasonCode: "quota_exhausted",
      error: `Quota reservation could not establish cross-process coordination (${String(
        err?.message || err
      )}); the request was rejected rather than risking overspend.`,
      release: noopRelease
    };
  }

  try {
    const data = prune(readGuardFile(), now);
    const rows = data.reservations[input.accountId] || [];
    const reserved = rows.reduce((sum, row) => sum + Math.max(0, row.tokens), 0);

    if (committed + reserved + estimated > limit) {
      writeGuardFile(data);
      return {
        ok: false,
        limit,
        committed,
        reserved,
        statusCode: 429,
        reasonCode: "quota_exhausted",
        error: `Daily token quota for this provider account would be exceeded by completed, in-flight and requested usage (${committed} used + ${reserved} reserved + ${estimated} requested > ${limit}).`,
        release: noopRelease
      };
    }

    const row: DurableReservationRow = {
      id: `dres-${process.pid}-${crypto.randomBytes(5).toString("hex")}`,
      tokens: estimated,
      owner: `${process.pid}`,
      expiresAt: now + Math.max(1_000, input.ttlMs ?? DEFAULT_RESERVATION_TTL_MS)
    };
    data.reservations[input.accountId] = [...rows.slice(-(MAX_ROWS_PER_ACCOUNT - 1)), row];
    writeGuardFile(data);

    let released = false;
    return {
      ok: true,
      limit,
      committed,
      reserved: reserved + estimated,
      release: async () => {
        if (released) return;
        released = true;
        await releaseDurableReservation(input.accountId, row.id);
      }
    };
  } finally {
    await lock.release();
  }
}

/** Removes one persisted reservation. Safe to call twice or after expiry. */
export async function releaseDurableReservation(accountId: string, reservationId: string): Promise<void> {
  let lock;
  try {
    lock = await acquireFileLock("account-guards", {
      ttlMs: LOCK_TTL_MS,
      timeoutMs: LOCK_TIMEOUT_MS,
      purpose: "account reservation release"
    });
  } catch {
    // The row expires on its own; capacity is recovered, never leaked forever.
    return;
  }
  try {
    const data = readGuardFile();
    const rows = data.reservations[accountId];
    if (!Array.isArray(rows)) return;
    const next = rows.filter((row) => row.id !== reservationId);
    if (next.length === 0) delete data.reservations[accountId];
    else data.reservations[accountId] = next;
    writeGuardFile(prune(data, Date.now()));
  } finally {
    await lock.release();
  }
}

export interface DurableRateDecision {
  allowed: boolean;
  limit: number;
  used: number;
  retryAfterMs?: number;
}

/**
 * Consumes one RPM slot across processes. The window is pruned and appended
 * under the lock so a burst spread over processes cannot exceed the limit.
 */
export async function consumeAccountRateLimitDurable(
  accountId: string,
  rpmLimit: number | undefined,
  now = Date.now()
): Promise<DurableRateDecision> {
  const limit = normalizeLimit(rpmLimit);
  if (!accountId || limit === 0) return { allowed: true, limit: 0, used: 0 };

  let lock;
  try {
    lock = await acquireFileLock("account-guards", {
      ttlMs: LOCK_TTL_MS,
      timeoutMs: LOCK_TIMEOUT_MS,
      purpose: "account rpm slot"
    });
  } catch {
    // Fail closed: without coordination the RPM ceiling cannot be guaranteed.
    return { allowed: false, limit, used: limit, retryAfterMs: 1_000 };
  }

  try {
    const data = prune(readGuardFile(), now);
    const window = data.rpm[accountId] || [];
    if (window.length >= limit) {
      const oldest = window[0] ?? now;
      writeGuardFile(data);
      return {
        allowed: false,
        limit,
        used: window.length,
        retryAfterMs: Math.max(0, oldest + WINDOW_MS - now)
      };
    }
    data.rpm[accountId] = [...window, now].slice(-MAX_RPM_ENTRIES);
    writeGuardFile(data);
    return { allowed: true, limit, used: window.length + 1 };
  } finally {
    await lock.release();
  }
}

/** Test/maintenance helper: clears persisted guard state. */
export function resetDurableGuards(): void {
  try {
    fs.rmSync(getGuardsFilePath(), { force: true });
  } catch {
    // nothing to clear
  }
}

export function getDurableGuardsDiagnostics(): {
  mode: "durable" | "process";
  file: string;
  accountsWithReservations: number;
  accountsWithRpm: number;
} {
  const data = readGuardFile();
  return {
    mode: durableGuardsMode(),
    file: getGuardsFilePath(),
    accountsWithReservations: Object.keys(data.reservations).length,
    accountsWithRpm: Object.keys(data.rpm).length
  };
}
