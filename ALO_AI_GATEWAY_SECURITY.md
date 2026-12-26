# ALO AI Gateway — Security Architecture & Controls

## Verified Safeguards

1. **API Key Storage & Authentication**
   - Keys are generated with 24 CSPRNG bytes (`sk-alo-ai-<base64url>`).
   - Full secret returned **once** at issuance.
   - Only SHA-256 hash and masked prefix (`sk-alo-ai-xxxx...yyyy`) are stored.
   - Verification uses constant-time `crypto.timingSafeEqual`.
   - Revocation, expiration, RPM sliding-window limits, daily token caps, and per-key model allowlists enforced on every request.

2. **Upstream Credential Protection**
   - Environment secrets (`GEMINI_API_KEY`, `OPENROUTER_API_KEY`, etc.) remain strictly server-side.
   - Credentials saved via Admin > Providers are encrypted at rest with **AES-256-GCM** using `PROVIDER_CREDENTIAL_ENCRYPTION_KEY`.
   - Encrypted ciphertexts and raw keys are never returned to browser APIs.

3. **Admin Authentication & Session Hygiene**
   - `ALO_ADMIN_PASSCODE` overrides any claimed fallback hash.
   - First-run admin password setup hashes passwords with `crypto.scryptSync` and a unique 16-byte random salt, locking once claimed.
   - Admin session tokens are held strictly in browser JS memory (never `localStorage` or `sessionStorage`).

4. **Network & SSRF Protection**
   - External provider URLs must use `https:`.
   - Cloud metadata endpoints (`169.254.169.254`, `metadata.google.internal`) and private/loopback IP ranges are blocked for external hosted providers.
   - Host allowlists apply for `gemini`, `openrouter`, `anthropic`, and `openai` adapter types.

5. **Logging & Redaction**
   - Prompt contents are not persisted in request logs by default.
   - Error messages pass through regex redaction stripping `sk-alo-ai-*`, `sk-*`, `AIza*`, and `Bearer *` tokens.

6. **CORS & Transport**
   - Authenticated routes reject wildcard CORS (`*`) and echo only explicitly configured origins.
   - Production deployment must terminate TLS (HTTPS) in front of the Node process.
