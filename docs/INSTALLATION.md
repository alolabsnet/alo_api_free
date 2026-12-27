# Installation — ALO AI Gateway (Ubuntu)

One command (idempotent, safe to re-run; never erases users/keys/credentials/data):

```bash
git clone https://github.com/alolabsnet/alo_api_free.git
cd alo_api_free
./alo-gateway setup
```

Requirements: Node.js ≥ 18, npm, git. Docker is optional (local process mode is the primary supported path for a single host).

`setup` runs 9 phases: environment inspection → deps/typecheck/tests/build →
secure `.env` generation (256-bit encryption key + admin passcode, values never
printed) → data dir/compose sanity → start + health wait → provider preset/local
engine report → security audit probes → routing verification → final report.

After setup:

```bash
./alo-gateway status            # pid + health
./alo-gateway logs -f           # follow logs
./alo-gateway production-check  # readiness gates (exit != 0 = blockers)
```

Admin UI: `http://<host>:3000/admin` — log in with `ALO_ADMIN_PASSCODE` from `.env`
(read it on the host: `grep ALO_ADMIN_PASSCODE .env`). Change it after first login
rotation policy applies, and store a copy offline.

Manual equivalent (if you prefer): `npm ci && npm run build`, create `.env` from
`.env.example`, then `node dist/server.js`.
