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
import { failClosedUnknownQuotaPolicy, type AccountQuotaKind } from "./accountGuard";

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

function emptyGuardFile(): GuardFile {
  return { version: 1, reservations: {}, rpm: {} };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function preserveCorruptGuardFile(target: string): string | null {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const preserved = `${target}.corrupt-${process.pid}-${stamp}`;
  try {
    // Keep the original in place as well as the diagnostic copy. A later
    // mutation must not silently replace evidence of corrupted reservations.
    fs.copyFileSync(target, preserved, fs.constants.COPYFILE_EXCL);
    fs.chmodSync(preserved, 0o600);
    return preserved;
  } catch {
    return null;
  }
}

function readGuardFile(): GuardFile {
  const target = getGuardsFilePath();
  let raw: string;
  try {
    raw = fs.readFileSync(target, "utf-8");
  } catch (error: any) {
    if (error?.code === "ENOENT") return emptyGuardFile();
    throw new Error(`Account guard state could not be read: ${String(error?.message || error)}`);
  }

  try {
    const parsed = JSON.parse(raw) as Partial<GuardFile>;
    if (!isRecord(parsed)) throw new Error("root must be an object");
    if (parsed.version !== undefined && parsed.version !== 1) throw new Error("unsupported version");
    const reservations = parsed.reservations === undefined ? {} : parsed.reservations;
    const rpm = parsed.rpm === undefined ? {} : parsed.rpm;
    if (!isRecord(reservations) || !isRecord(rpm)) throw new Error("reservations and rpm must be objects");

    for (const [accountId, rows] of Object.entries(reservations)) {
      if (!accountId || !Array.isArray(rows)) throw new Error(`invalid reservations for ${accountId}`);
      for (const row of rows) {
        if (
          !isRecord(row) ||
          typeof row.id !== "string" ||
          typeof row.owner !== "string" ||
          !Number.isFinite(row.tokens) ||
          !Number.isFinite(row.expiresAt)
        ) {
          throw new Error(`invalid reservation row for ${accountId}`);
        }
      }
    }
    for (const [accountId, stamps] of Object.entries(rpm)) {
      if (!accountId || !Array.isArray(stamps) || !stamps.every((stamp) => Number.isFinite(stamp))) {
        throw new Error(`invalid RPM window for ${accountId}`);
      }
    }

    return {
      version: 1,
      reservations: reservations as GuardFile["reservations"],
      rpm: rpm as GuardFile["rpm"]
    };
  } catch (error) {
    const preserved = preserveCorruptGuardFile(target);
    throw new Error(
      `Persisted account guard state is corrupt or unreadable; refusing to treat it as empty. ` +
        `${preserved ? `Diagnostic copy: ${preserved}. ` : ""}${String(error instanceof Error ? error.message : error)}`
    );
  }
}

function writeGuardFile(data: GuardFile): void {
  const target = getGuardsFilePath();
  fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
  const tmp = `${target}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  let fd: number | undefined;
  try {
    fd = fs.openSync(tmp, "wx", 0o600);
    fs.writeFileSync(fd, JSON.stringify(data), { encoding: "utf-8" });
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;
    // Keep the last good snapshot for manual recovery. The atomic rename is
    // the actual commit; a failed backup does not authorize a partial write.
    try {
      if (fs.existsSync(target)) fs.copyFileSync(target, `${target}.bak`);
    } catch {
      // Best-effort backup only.
    }
    fs.renameSync(tmp, target);
  } catch (error) {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch { /* best effort */ }
    }
    try { fs.rmSync(tmp, { force: true }); } catch { /* best effort */ }
    throw new Error(`Unable to persist account guard state: ${String(error instanceof Error ? error.message : error)}`);
  }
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
  if (!accountId) return 0;
  try {
    const data = readGuardFile();
    const rows = data.reservations?.[accountId];
    if (!Array.isArray(rows)) return 0;
    return rows.filter((row) => row.expiresAt > now).reduce((sum, row) => sum + Math.max(0, row.tokens), 0);
  } catch {
    // A known reservation ceiling cannot be calculated from corrupt state.
    // Returning an unbounded observation makes known-limit eligibility fail
    // closed instead of admitting work as though no reservation existed.
    return Number.MAX_SAFE_INTEGER;
  }
}

/** Read-only view of persisted RPM usage inside the current 60s window. */
export function peekRpmUsedDurable(accountId: string, now = Date.now()): number {
  if (!accountId) return 0;
  try {
    const stamps = readGuardFile().rpm?.[accountId];
    if (!Array.isArray(stamps)) return 0;
    return stamps.filter((ts) => ts > now - WINDOW_MS).length;
  } catch {
    return Number.MAX_SAFE_INTEGER;
  }
}

export interface DurableReservationInput {
  accountId: string;
  estimatedTokens: number;
  dailyTokenQuota: number;
  accountType?: AccountQuotaKind;
  failClosedUnknownQuota?: boolean;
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

  if (!input.accountId) {
    return { ok: true, limit: 0, committed, reserved: 0, release: noopRelease };
  }
  if (limit === 0) {
    if (failClosedUnknownQuotaPolicy(input)) {
      return {
        ok: false,
        limit: 0,
        committed,
        reserved: 0,
        statusCode: 429,
        reasonCode: "quota_exhausted",
        error: "Daily token quota is unknown; the request was rejected rather than risking unbounded provider usage.",
        release: noopRelease
      };
    }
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
  } catch (error) {
    return {
      ok: false,
      limit,
      committed,
      reserved: 0,
      statusCode: 429,
      reasonCode: "quota_exhausted",
      error: `Quota state could not be read or written safely (${String(error instanceof Error ? error.message : error)}); the request was rejected.`,
      release: noopRelease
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
  } catch {
    // Do not replace a corrupt file or claim a successful release. The next
    // strict read will continue to fail closed until an operator reconciles it.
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
  } catch {
    // A corrupt/unwritable durable window cannot prove capacity exists.
    return { allowed: false, limit, used: limit, retryAfterMs: 1_000 };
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
