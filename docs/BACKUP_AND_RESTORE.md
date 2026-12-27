# Backup and Restore

```bash
./alo-gateway backup            # → backups/<timestamp>/ (data files + manifest.json with sha256 per file)
./alo-gateway restore backups/<timestamp>
```

- Restore **verifies every checksum first** and aborts on any mismatch.
- Before swapping, the current data dir is preserved as `data.pre-restore-<ts>` next to it.
- `.env` is deliberately **not** in backups: store it separately (password manager / sealed secrets store). A backup without the matching `PROVIDER_CREDENTIAL_ENCRYPTION_KEY` cannot decrypt stored credentials — keep them together operationally, apart in storage.
- In-app equivalents: Admin → Backup (`/admin/backup/list`, `/admin/backup/export`).
- Schedule: cron/systemd timer running `./alo-gateway backup` daily; test a restore into a scratch `ALO_GATEWAY_DATA_DIR` quarterly.
- Store topology note: single-instance JSON store today. PostgreSQL/Redis migration triggers and path: `ALO_AI_GATEWAY_IMPLEMENTATION_PLAN.md` §DB.
