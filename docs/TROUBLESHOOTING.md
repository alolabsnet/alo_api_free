# Troubleshooting

| Symptom | Check |
|---|---|
| `./alo-gateway status` says not running | `./alo-gateway logs --tail 100`; confirm `dist/server.js` built (`./alo-gateway setup`) |
| Port already in use | `PORT` in `.env`; stop the other process or change the port, then restart |
| Cannot log in as admin | `ALO_ADMIN_PASSCODE` in `.env` (setup generates it; value only on host). Wrong-passcode logins are throttled |
| Stored credentials "could not be decrypted" | Encryption key changed. Restore the original `PROVIDER_CREDENTIAL_ENCRYPTION_KEY`, or rotate via Admin → Security (needs current key working first), then reauthorize affected credentials |
| Provider health `unconfigured` | No credential stored/env for that provider. Add key/OAuth in Admin → Providers, then Finish connect |
| Model discovery returns 0 | Provider base URL wrong (check `/v1` suffix rules per type), or credential invalid. Finish-connect message + provider health detail explain |
| `503 No compatible available model` | Read `details[]` in the response: missing credentials / capability mismatch / paid-gated / alias has no bound models. For `alo-vision`, a vision-capable model must be bound |
| 401 from upstream + rotation not happening | Credential marked `AUTH_REVOKED` — reauthorize it; ensure a second enabled pool credential exists for same-provider rotation |
| Requests hang with no upstream hit | Check `./alo-gateway logs`; client-disconnect handling aborts upstream work when the client leaves (by design) |
| `production-check` blockers | Each blocker line states the fix (encryption key, HTTPS APP_URL under NODE_ENV=production, paid fallback OFF) |

Still stuck: `./alo-gateway doctor` prints PASS/WARN/FAIL per subsystem without secrets.
