# Provider Guide

Universal Authentication Center: **Admin → Providers** (`/admin/ai/providers`).

## Connect flow (per provider)

1. Pick a preset (49 verified presets) or a custom OpenAI-compatible endpoint.
2. Supply auth you are authorized to use: API key, OAuth (Google/GitHub where supported), official CLI credential import, or none for local/no-auth engines.
3. **Finish connect** — health-checks the endpoint, discovers models, registers them (pending review), records health. (Separate Test / Discover buttons also exist.)
4. Enable models, assign aliases, set priority/quotas-per-policy in Admin → Models/Routing.

Access classes (`FREE_NO_AUTH`, `FREE_OAUTH`, `FREE_API_KEY`, `PAID_API`, `LOCAL`, `TRIAL_OR_LIMITED`, `UNVERIFIED`, `UNAVAILABLE`) are shown per provider; the catalog in `ALO_AI_GATEWAY_FREE_PROVIDER_CATALOG.md` is the reference. **OAuth connection does not imply free inference** — eligibility is per upstream account.

## Credential pool & rotation

Multiple authorized accounts per provider can be pooled (Admin → Credentials).
Selection is quota-aware by default; failures mark cooldowns/revocation and the
gateway rotates to the next eligible credential for the same provider, then to
other providers — clients keep using the same ALO key and model alias. Paid
fallback is OFF unless an admin enables it in Routing.

## Local engines

Ollama (`127.0.0.1:11434`), vLLM (`8000/v1`), LM Studio (`1234/v1`), llama.cpp,
KoboldCpp, Jan, LocalAI — add via presets with your local URL. The gateway works
fully local-only; `./alo-gateway setup` probes the defaults.

CLI equivalents: `./alo-gateway providers verify|discover`, `./alo-gateway models refresh`.
