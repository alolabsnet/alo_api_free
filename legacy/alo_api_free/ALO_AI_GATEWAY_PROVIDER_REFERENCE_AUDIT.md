# ALO AI Gateway — Provider Reference Audit

This document summarizes the provider-ecosystem findings applied to ALO AI Gateway. For the full 8-repository breakdown (licenses, architecture, auth, rotation, security), see `ALO_AI_GATEWAY_OPEN_SOURCE_REFERENCE_AUDIT.md`.

## Key Design Takeaways

| Concern | Primary Reference Pattern | ALO AI Gateway Implementation |
| --- | --- | --- |
| Multi-auth catalog | OmniRoute (`MIT`), OpenCode (`MIT`) | 5-category catalog in `src/server/oauthHelpers.ts` (`oauth`, `device_code`, `api_key`, `cli_import`, `no_auth_local`) |
| OAuth + PKCE & Device Flow | OpenCode OAuth Provider (`MIT`), RFC 8628 | Authorization Code + PKCE `S256` with single-use state/nonce cookie + GitHub Device Flow respecting `interval` and `slow_down` |
| Credential pool & encryption | LiteLLM (OSS core) | Independent per-account AES-256-GCM encrypted blobs with explicit `ownership` (`platform`, `user`, `organization`) |
| Quota-aware rotation | OmniRoute (`MIT`), OpenHinge / X-Router / SwayRouter patterns | 7 algorithms with single-flight token refresh lock, cooldown separation (429 vs 401/403), and full `SELECTED`/`SKIPPED` trace |
| Licensing boundary | QuantumNous `new-api` (`AGPL-3.0`) | Zero code copied from `AGPL-3.0` repositories; all ALO gateway logic authored independently |
