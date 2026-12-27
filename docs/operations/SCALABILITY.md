# Scaling the ALO AI gateway

Status: documented deployment contract, verified for the scope stated below.
Last verified: 2026-12-27 (branch `arena/4a75b131-alo-api-free`).

Evidence: `tests/integration/multiProcess.test.ts` (independent OS processes),
`docs/reports/ROTATION_ACCEPTANCE_REPORT.md` §11.

## 1. What is safe today

### One host, one data directory, multiple gateway processes

The quota/rotation side of the gateway is correct across processes that share a
data directory:

| Concern | Mechanism | Verified by |
| --- | --- | --- |
| Account token reservations | file-backed reservations via `accountGuardShared` / `durableGuards` | 7-of-15 admissions against a 700-token quota across 3 processes |
| RPM windows | durable per-account windows, read through the shared backend | concurrent limits test |
| Store transactions | advisory `gateway-store` lock (`src/core/storage/fileLock.ts`) | transaction completes after a dead owner's lease expires |
| Rotation scheduler | `rotation-loop-tick` lease, one sweep per interval | exactly 1 of 2 processes wins |
| Crash recovery | TTL takeover (lock) / reservation TTL reclaim | crashed holder reclaimed after TTL |

Reservations are also released after the database commit, so a crash between
commit and release can never double-spend the quota window.

### Multiple hosts / replicas

Not supported without a shared store. The JSON gateway store still assumes a
single writer per data directory, and advisory lock files are only trustworthy
on local filesystems (not NFS/SMB/object storage). Run **one replica per data
directory** unless you move the store to PostgreSQL/Redis — that decision is
tracked as `DB-PG` in `docs/audit/FEATURE_COMPLETION_MATRIX.md`.

## 2. Operator guidance

- Default deployment: one gateway process per data directory, plus a reverse
  proxy/TLS terminator. Horizontal scale-out requires the DB migration first.
- Do not point two deployments at the same data directory on a network
  filesystem. Locks are advisory and rely on local filesystem semantics.
- `ALO_FILE_LOCK_DISABLED=1` is an **emergency** bypass for investigations only;
  it logs a warning and removes cross-process guarantees.
- Lock TTL: 30 s for store transactions (20 s acquisition timeout);
  reservations 180 s; scheduler lease `max(15 s, intervalMs)`.
  `ALO_FILE_LOCK_DIR` and `ALO_ACCOUNT_GUARD_STORE=durable|process` are the
  operational knobs.

## 3. Known limits / not claimed

- No cross-host election, no distributed store, no leader quorum.
- HTTP request throughput scaling is CPU/provider-bound, not coordinated across
  hosts.
- Monthly and per-route quota caps are still open (daily account quota + RPM are
  enforced).
- Multi-process behaviour was proven on one host with independent OS processes;
  no multi-host or network-filesystem test exists.
