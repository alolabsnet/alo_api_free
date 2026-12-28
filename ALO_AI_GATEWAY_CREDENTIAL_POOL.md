# ALO AI Gateway — Universal Credential Pool

> Implementation status note (2026-12-27): the `CredentialPoolEntry` type and
> `src/server/types.ts` referenced below do not exist in this repository. The
> implemented model is `ProviderAccount` in `src/types.ts` (encrypted secret via
> `gatewayStore.encryptSecret`, AES-256-GCM with the gateway master key), exposed
> without secrets through `getPublicGatewaySnapshot()`. Account eligibility,
> cooldowns and rotation are implemented in
> [docs/engineering/AUTOMATED_FREE_ROTATION_LOOP.md](docs/engineering/AUTOMATED_FREE_ROTATION_LOOP.md).
> The OAuth refresh-lock description below is not part of this codebase.


## Data Model

Each connected credential (`CredentialPoolEntry` in `src/server/types.ts`) stores:
- Identity: `id`, `providerId`, `providerType`, `label`, `accountHint`
- Isolation: `ownerId`, `ownership` (`platform` | `user` | `organization`), `sharedAcrossAuthorizedUsers`
- Method: `authMethod` (`oauth` | `device_code` | `api_key` | `cli_import` | `no_auth_local`)
- Encrypted secrets: `encryptedAccessToken`, `encryptedRefreshToken` (AES-256-GCM `{ ciphertext, iv, authTag, fingerprint }`)
- Scheduling: `enabled`, `priority`, `weight`, `cooldownUntil`
- Lifecycle metrics: `totalRequests`, `totalErrors`, `consecutiveFailures`, `lastUsedAt`, `lastSuccessAt`, `lastFailureAt`, `lastError`

## Security Boundaries

- `sanitizeCredentialForView()` strips `encryptedAccessToken` and `encryptedRefreshToken` before any API response. Only the 12-char `tokenFingerprint` is returned.
- `isCredentialAuthorizedForUser()` enforces strict isolation: `user`-owned non-shared credentials are never selectable by another user or unauthenticated caller.
- Disconnecting (`DELETE /admin/credentials/:id`) removes the entry immediately from `state.credentialPool` and logs an audit event.

## Single-Flight OAuth Refresh Lock

`refreshCredentialWithLock()` tracks active refresh promises per credential ID in an in-memory map. Concurrent workers encountering an expiring token await the same refresh HTTP request, preventing token race invalidation and duplicate upstream calls.
