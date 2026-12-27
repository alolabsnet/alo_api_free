import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isFreeTierModel } from "../../src/core/gateway/gatewayEngine";

describe("free/paid tier classification (cost accounting)", () => {
  it("classifies known free providers and free model suffixes as free", () => {
    assert.equal(isFreeTierModel("groq", "llama-3.3-70b-versatile"), true);
    assert.equal(isFreeTierModel("ollama", "llama3"), true);
    assert.equal(isFreeTierModel("openrouter", "openrouter/free"), true);
    assert.equal(isFreeTierModel("openrouter", "meta-llama/llama-3.1-8b-instruct:free"), true);
  });

  it("never classifies a paid provider model as free (a raw model must not be reported as $0)", () => {
    assert.equal(isFreeTierModel("openai", "gpt-4o"), false);
    assert.equal(isFreeTierModel("anthropic", "claude-3-5-sonnet"), false);
    assert.equal(isFreeTierModel("openrouter", "openai/gpt-4o"), false);
    assert.equal(isFreeTierModel("mistral", "mistral-large-latest"), false);
  });
});
