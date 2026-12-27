# ALO AI Gateway — Provider Authentication Compliance

## Hard Prohibitions Enforced in Code

- **No password collection**: The gateway never renders provider username/password forms or proxies credentials through login screens.
- **No simulated logins**: OAuth flows redirect directly to official provider authorize URLs (`github.com`, `accounts.google.com`).
- **No browser/keychain scraping**: Official CLI imports require explicit administrator JSON paste (`gemini_cli` or `opencode` format).
- **No fabricated availability/quota**: Unconfigured OAuth apps display `Missing client credentials`; unknown quota renders as `—`.
- **No AGPL-3.0 code copying**: `QuantumNous/new-api` was audited as a reference only; no source code was copied.
- **No silent token exposure**: `postMessage` sends only status flags to `window.location.origin`; API responses strip encrypted token blobs.
