import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { discoverModelsFromProvider } from "../../src/server/providers.ts";
import { selectRoutingCandidates } from "../../src/server/router.ts";
import type { GatewayDatabaseState, ProviderRecord } from "../../src/server/types.ts";

/**
 * Production finding (2026-12-28, alo-server-lap): Ollama discovery
 * registered every local model — including the nomic-embed-text embedding
 * model — as a chat model with no capability `kind`, streaming advertised.
 * Chat routing could therefore select an embedding model for completions.
 * Discovery must classify by name: embeddings/stt get their capability
 * kind, no chat streaming/structured-output claims, and no alo-local alias.
 */

const ollamaProvider: ProviderRecord = {
  id: "prov_ollama",
  name: "Ollama (Local)",
  type: "ollama",
  baseUrl: "http://127.0.0.1:11434",
  enabled: true,
  priority: 1,
  isLocal: true,
  requiresApiKey: false,
  hasEnvKey: false,
  hasStoredCredential: false,
  healthStatus: "unknown",
  healthMessage: "",
  lastHealthCheckAt: null,
  quotaStatus: { tier: "Local", note: "", remainingRequests: null, resetAt: null, source: "policy_note" },
  maxConcurrentRequests: 2,
  cooldownSeconds: 20,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

function fakeState(): GatewayDatabaseState {
  return {
    providers: [ollamaProvider],
    providerCredentials: [],
    credentialPool: [],
    models: [],
    circuitBreakers: [],
  } as unknown as GatewayDatabaseState;
}

describe("Ollama discovery capability classification", () => {
  it("classifies embedding models as kind=embeddings and keeps them out of chat routing", async () => {
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          models: [
            { name: "qwen2.5:3b", size: 1_929_912_432 },
            { name: "nomic-embed-text:latest", size: 274_000_000 },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )) as typeof fetch;
    try {
      const state = fakeState();
      const result = await discoverModelsFromProvider(state, ollamaProvider);
      const byName = new Map(result.discovered.map((m) => [m.providerModelId, m]));

      const chat = byName.get("qwen2.5:3b");
      assert.ok(chat, "chat model discovered");
      assert.equal(chat!.kind, "chat");
      assert.equal(chat!.capabilities.streaming, true);
      assert.deepEqual(chat!.aliases, ["alo-local"]);

      const embed = byName.get("nomic-embed-text:latest");
      assert.ok(embed, "embedding model discovered");
      assert.equal(embed!.kind, "embeddings");
      assert.equal(embed!.capabilities.streaming, false);
      assert.equal(embed!.capabilities.structuredOutput, false);
      assert.deepEqual(embed!.aliases, [], "embedding model must not carry the alo-local chat alias");

      // Router guard: even if an operator enables it, kind!=chat models are
      // never silently selected for chat completions.
      const state2 = fakeState();
      state2.models = result.discovered.map((m) => ({
        ...m,
        enabled: true,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }));
      (state2 as unknown as { routingPolicy: unknown }).routingPolicy = {
        mode: "free_first",
        defaultAlias: "alo-auto",
        allowPaidFallback: false,
        enableLocalModels: true,
        enableFreeModels: true,
        enablePaidModels: false,
        maxRetries: 0,
        requestTimeoutMs: 1000,
        defaultCooldownSeconds: 30,
        priorityOrder: ["local", "free_hosted", "free_restricted", "paid_hosted"],
        aliasBindings: { "alo-local": ["ollama:qwen2.5:3b", "ollama:nomic-embed-text:latest"] },
        updatedAt: new Date().toISOString(),
      };
      const selection = selectRoutingCandidates(state2, {
        protocol: "openai",
        requestedModel: "alo-local",
        messages: [{ role: "user", parts: [{ type: "text", text: "hi" }] }],
        stream: false,
        estimatedInputTokens: 10,
        requiredCapabilities: { toolCalling: false, vision: false, streaming: false, reasoning: false, structuredOutput: false },
      });
      const ids = selection.candidates.map((c) => c.model.id);
      assert.ok(ids.includes("ollama:qwen2.5:3b"), "chat model is eligible");
      assert.ok(!ids.includes("ollama:nomic-embed-text:latest"), "embedding model excluded from chat");
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
