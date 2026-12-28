# Backup & Restore

**Date:** 2026-12-28 · Code: `scripts/backup-gateway-data.mjs`,
`scripts/restore-gateway-data.mjs`, `/admin/backup/*` routes,
`./alo-api backup|restore` (delegates to `alo-gateway`).

## What is backed up

- The gateway state directory (`ALO_GATEWAY_DATA_DIR`, default `./tmp` locally,
  `/app/data` in Docker): `gateway-state.json` (+ `.bak`), containing
  providers, models, keys **hashes**, encrypted credentials, routing policy,
  logs, jobs, platform collections.
- A manifest with SHA-256 checksums is written alongside each snapshot.

## What is NOT in the backup (by design)

- `.env` secrets — including `PROVIDER_CREDENTIAL_ENCRYPTION_KEY` /
  `ALO_GATEWAY_SECRET` and `ALO_ADMIN_PASSCODE`. Without the encryption key,
  backed-up provider credentials are undecryptable. Store the key in the
  deployment secret manager, separately from backups, and protect it like a
  root password. (This is exactly why the server refuses to boot in
  production without it.)
- TLS certificates/keys (host concern), Docker volumes other than the data dir.

## Procedures

```bash
./alo-api backup                 # snapshot + manifest + sha256
./alo-api restore <backup-dir>   # verifies manifest/checksums before touching state
# or via admin API: POST /admin/backup/snapshot | /verify | /restore (admin session)
```

Restore verifies integrity first and refuses corrupt/tampered snapshots.
State writes themselves are atomic (temp-write + fsync + rename) with a
previous-good `.bak`, so a crash mid-write does not corrupt the live store.

## Honest status

- Backup/restore code paths exist and have unit coverage
  (`tests/unit/backupRestore.test.ts`).
- A full **restore drill on a clean host/container was NOT executed in this
  engagement** → Gate 5 still requires: backup → wipe → restore → boot →
  verify keys/providers decrypt → record evidence here.
- Encryption-key rotation: `POST /admin/security/rotate-encryption-key`
  exists; after rotating, persist the new key in the environment
  immediately (the endpoint warns about this). Rotation procedure and
  rollback (old key) must be rehearsed before production use.

## Retention (recommended)

Keep ≥7 daily + ≥4 weekly snapshots, at least one copy off-host, encrypted
at rest by the storage layer. Test-restore monthly. Record drills in
`docs/TEST_REPORT.md`.
