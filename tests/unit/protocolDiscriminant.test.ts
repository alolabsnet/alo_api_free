import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  parseAnthropicRequest,
  parseOpenAIRequest,
  parseResponsesRequest,
  formatOpenAIResponse,
  formatResponsesOutput,
} from "../../src/server/protocols.ts";
import type { UnifiedInferenceResponse } from "../../src/server/types.ts";

/**
 * Regression guard (production finding 2026-12-28): the `protocol`
 * discriminant selects the response formatter in the unified pipeline.
 * parseOpenAIRequest must tag 'openai' (chat.completion shape) and
 * parseResponsesRequest must tag 'responses' (Responses shape). A swapped
 * tag silently breaks OpenAI SDK clients on /v1/chat/completions and
 * Responses clients on /v1/responses — observed live on alo-server-lap.
 */

const fakeResponse: UnifiedInferenceResponse = {
  id: "chatcmpl-test123",
  modelId: "ollama:qwen2.5:3b",
  providerId: "prov_ollama",
  providerModelId: "qwen2.5:3b",
  classification: "local",
  isLocal: true,
  text: "OK",
  thoughts: [],
  toolCalls: [],
  stopReason: "end_turn",
  usage: { inputTokens: 32, outputTokens: 2, totalTokens: 34, source: "provider_reported" },
  estimatedCostUsd: 0,
};

describe("protocol discriminant routing", () => {
  it("parseOpenAIRequest tags 'openai' and formats as chat.completion", () => {
    const parsed = parseOpenAIRequest({
      model: "alo-local",
      messages: [{ role: "user", content: "Reply with OK" }],
    });
    assert.equal(parsed.protocol, "openai");
    const formatted = formatOpenAIResponse(fakeResponse, "alo-local");
    assert.equal(formatted.object, "chat.completion");
    assert.ok(Array.isArray((formatted as { choices?: unknown[] }).choices));
  });

  it("parseResponsesRequest tags 'responses' and formats as a Responses object", () => {
    const parsed = parseResponsesRequest({ model: "alo-local", input: "Reply with OK" });
    assert.equal(parsed.protocol, "responses");
    const formatted = formatResponsesOutput(fakeResponse, "alo-local");
    assert.equal(formatted.object, "response");
    assert.equal(formatted.output_text, "OK");
  });

  it("parseAnthropicRequest tags 'anthropic'", () => {
    const parsed = parseAnthropicRequest({
      model: "alo-auto",
      messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }],
    });
    assert.equal(parsed.protocol, "anthropic");
  });
});
