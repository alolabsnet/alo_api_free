# Security

- **One ALO key per client.** Clients authenticate with ALO API keys (SHA-256 hashed at rest); upstream provider credentials never leave the gateway.
- **Credential encryption:** AES-256-GCM (`PROVIDER_CREDENTIAL_ENCRYPTION_KEY`). Rotate via Admin → Security → Rotate encryption key (all-or-nothing re-encryption; persist the new key in `.env` immediately).
- **AuthZ:** `/admin/*` requires admin session; `/api/decisions/classify`, `/api/thinking/analyze`, `/api/playground/run` are admin-only. Public catalogs (`/v1/models`, `/v1/providers`) expose no secrets or config status (regression-tested).
- **SSRF:** outbound fetch validates DNS (rebinding), blocks cloud-metadata endpoints, revalidates redirects, strips sensitive headers cross-origin. Local engines are an explicit opt-in (`isLocal`).
- **Headers/CORS:** CSP + nosniff (+HSTS on HTTPS), exact-origin CORS from `ALO_CORS_ORIGINS`/`APP_URL`.
- **Credential isolation:** pool entries are owner-scoped; user credentials are never silently shared or rotated to evade quotas you don't own.
- **No password collection:** OAuth uses standard authorization-code/PKCE and device flows via official endpoints; the gateway never asks for provider passwords or cookies.
- **Verify anytime:** `./alo-gateway security audit` probes unauthenticated exposure live.
- Responsible disclosure: report to the ALO Labs maintainers privately; do not open public issues with exploit details.
