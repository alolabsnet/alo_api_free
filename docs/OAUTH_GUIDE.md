# OAuth Guide

The gateway supports OAuth2 authorization-code with PKCE and device-code flows for
providers that offer them through official endpoints (e.g. Google, GitHub token
endpoints are recognized for refresh). Tokens are stored AES-256-GCM encrypted in
the credential pool with expiry tracking; refresh is single-flight
(`refreshCredentialWithLock`) so concurrent requests trigger one refresh.

## What the gateway will never do

- Ask for or store your provider **password**.
- Scrape cookies/session data from provider web UIs.
- Reverse-engineer consumer chat web interfaces as "free APIs".

## Operator prerequisites (cannot be automated)

Some providers require you to register an OAuth app (client id/secret) in *their*
developer console and set `GOOGLE_OAUTH_CLIENT_ID` / `GOOGLE_OAUTH_CLIENT_SECRET`
or `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` in `.env`. Until then, those
providers' OAuth connect buttons will explain the missing configuration instead
of failing silently.

## Lifecycle

Connect → (tokens stored encrypted) → expiry detection → background/on-use
refresh with rotation → revocation detection (`invalid_grant` → `AUTH_REVOKED`,
reauthorization required flag in UI). **Reauthorize** from the credential row;
**Disconnect** deletes stored tokens.

Note: an OAuth connection proves identity only. Whether that account receives
free inference quota is the provider's decision — check the provider catalog
entry and health results, never assume.
