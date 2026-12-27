# ALO AI Gateway — Universal OAuth & Device Flow Architecture

## Supported Authentication Categories

1. **Official OAuth 2.0 Authorization Code + PKCE (`S256`)** — GitHub and Google.
2. **Official Device Authorization (RFC 8628)** — GitHub Device Flow (`POST /api/oauth/device/start`, `/poll`, `/cancel`).
3. **API-Key Connection** — Manual key creation on official provider consoles, AES-256-GCM encrypted on ingestion.
4. **Explicit Official CLI Credential Import** — Admin-pasted JSON exports from `gemini_cli` or `opencode`; zero cookie or keychain scraping.
5. **No-Auth / Local Inference Engines** — Ollama, vLLM, and LM Studio validated via SSRF allowlist rules.

## Iframe-Safe Popup OAuth Sequence

1. Admin clicks **Connect Google** or **Connect GitHub** in `AuthCenterView`.
2. Client calls `GET /api/oauth/url?providerKey=...` with Bearer admin session.
3. Server generates a cryptographic `state`, `nonce`, and PKCE `S256` pair (`code_verifier` / `code_challenge`), stores the SHA-256 hash of `nonce` in a `globalThis`-anchored single-use state map (10-minute TTL, capped at 1000 entries), and sets cookie `oauth_state_nonce` with `HttpOnly; Secure; SameSite=None; Path=/auth/callback; Max-Age=600`.
4. Popup opens the provider's official authorize URL directly (no container login redirect).
5. Provider redirects back to `APP_URL`-derived `/auth/callback` (both `/auth/callback` and `/auth/callback/` are registered).
6. Server clears cookie, validates and deletes `state` atomically using `crypto.timingSafeEqual` on the nonce hash, exchanges `code` + `code_verifier`, encrypts tokens via AES-256-GCM, persists `CredentialPoolEntry`, and responds with minimal HTML calling `window.opener.postMessage({ type: 'OAUTH_AUTH_SUCCESS' | 'OAUTH_AUTH_ERROR' }, window.location.origin)`.
7. No access or refresh tokens are ever included in `postMessage`, cookies, logs, or URLs.

## Required Secrets (Environment Variables)

- `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`
- `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`
- `PROVIDER_CREDENTIAL_ENCRYPTION_KEY` (recommended persistent 32-byte key in production)
