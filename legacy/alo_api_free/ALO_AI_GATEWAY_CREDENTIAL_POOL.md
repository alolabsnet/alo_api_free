# ALO AI Gateway — Universal Credential Pool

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
