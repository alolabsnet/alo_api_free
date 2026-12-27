# ALO AI Gateway — Provider & Reference Verification (Directive Parts 3–4)

Date: 2026-12-27. Method: GitHub REST API (`api.github.com/repos/<repo>`) fetched
2026-12-27 for URL/existence/license/maintenance. No external code was incorporated
into this repository; references informed patterns only, licenses preserved.

## Reference repositories (verified)

| Repo | URL | License (API) | Stars | Last push (API) | Use |
|---|---|---|---|---|---|
| OpenCode (`anomalyco/opencode`) | https://github.com/anomalyco/opencode | MIT | 236,652 | 2026-12-27 | Client-side patterns only (it is a coding *client*, not a gateway to embed) |
| LiteLLM (`BerriAI/litellm`) | https://github.com/BerriAI/litellm | NOASSERTION (manual LICENSE read required before any reuse) | 66,197 | 2026-12-27 | Pattern reference: provider abstraction, cost tracking |
| New API (`QuantumNous/new-api`) | https://github.com/QuantumNous/new-api | AGPL-3.0 (copyleft) | 54,262 | 2026-12-26 | **Clean-room patterns only** — no code incorporation without AGPL compliance review |
| Ollama (`ollama/ollama`) | https://github.com/ollama/ollama | MIT | 191,540 | 2026-12-27 | Local engine target (OpenAI-compatible surface) |
| vLLM (`vllm-project/vllm`) | https://github.com/vllm-project/vllm | Apache-2.0 | 99,671 | 2026-12-27 | Local engine target |
| Pollinations (`pollinations/pollinations`) | https://github.com/pollinations/pollinations | MIT | 5,412 | 2026-12-27 | `FREE_NO_AUTH` upstream (preset `pollinations`) |

Not verified this round (no use made of them): OmniRoute and other proposed
OAuth/multi-account references; OpenRouter/Gemini vendor docs
(`https://openrouter.ai/docs`, `https://ai.google.dev/gemini-api/docs`) are linked
from presets as documentation only.

## Live provider verification status

**NOT TESTED for every upstream.** The audit environment held no authorized
provider credentials, and none were solicited. Instead, the gateway's behavior is
proven against deterministic mocked upstreams over real HTTP:

- Credential rotation A→B on 401 within one request (`tests/rotationAndVision.test.ts`)
- `alo-vision` capability gating with the same harness
- Finish-connect health + discovery registration against a mock `/models`
- P0 auth/leak regression suite (`tests/p0Security.test.ts`)

To turn a provider from NOT TESTED to verified in *your* deployment: add it in
Admin → Providers (preset or custom), supply a key/OAuth connection you are
authorized to use, click **Finish connect**, then run `./alo-gateway providers verify`.
Record date + result here when done. Local engines: install Ollama/vLLM/LM Studio,
point a LOCAL preset at it, Finish connect — no external account needed.
