import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { resolveOfficialModelId } from "../../src/core/models/modelResolution";

/**
 * Phase 6 — model-id aliases must keep resolving (stable ALO contract).
 */

describe("model id aliases", () => {
  it("resolves the built-in aliases", () => {
    assert.equal(resolveOfficialModelId("llama-3.1-70b", "groq"), "llama-3.1-70b-versatile");
    assert.equal(resolveOfficialModelId("mistral-large", "mistral"), "mistral-large-latest");
    // Alias map applies to non-Gemini provider paths too.
    assert.equal(resolveOfficialModelId("gemini-flash", "openai"), "gemini-2.0-flash");
    assert.equal(resolveOfficialModelId("gemini-pro", "openai"), "gemini-1.5-pro");
    // Identity alias still works
    assert.equal(resolveOfficialModelId("gpt-4o", "openai"), "gpt-4o");
    // On the google path the bare alias resolves to the known id (never forwarded blindly).
    assert.equal(resolveOfficialModelId("gemini-flash", "google"), "gemini-2.0-flash");
    assert.equal(resolveOfficialModelId("gemini-2.5-flash", "google"), "gemini-2.5-flash");
  });

  it("never fabricates a Gemini id it cannot confirm", () => {
    // Unknown non-gemini-prefixed id passes through untouched (non-Google path).
    assert.equal(resolveOfficialModelId("totally-unknown-model", "openai"), "totally-unknown-model");
    // Known gemini ids are trusted as-is.
    assert.equal(resolveOfficialModelId("gemini-2.5-flash", "google"), "gemini-2.5-flash");
  });

  it("uses a discovered model when the requested alias cannot be confirmed", () => {
    const resolved = resolveOfficialModelId("some-legacy-name", "google", {
      discovered: ["gemini-2.0-flash-lite"]
    });
    assert.equal(resolved, "gemini-2.0-flash-lite");
  });
});

describe("safe Gemini resolution (no blind gemini-* forwarding)", () => {
  it("does not forward unknown gemini-* ids without discovery data", () => {
    assert.equal(resolveOfficialModelId("gemini-4-hydrogen", "google"), "gemini-2.0-flash");
    assert.equal(resolveOfficialModelId("gemini-9-ultra", "google"), "gemini-2.0-flash");
  });

  it("honours exact discovered ids (legitimate current models outside the known set)", () => {
    assert.equal(
      resolveOfficialModelId("gemini-9-ultra", "google", { discovered: ["gemini-9-ultra"] }),
      "gemini-9-ultra"
    );
    assert.equal(
      resolveOfficialModelId("GEMINI-9-ULTRA", "google", { discovered: ["models/gemini-9-ultra"] }),
      "gemini-9-ultra"
    );
  });

  it("repairs typographical errors via unique fuzzy match against discovered models", () => {
    assert.equal(
      resolveOfficialModelId("gemini-2.5-flsh", "google", { discovered: ["gemini-2.5-flash", "gemini-2.5-pro"] }),
      "gemini-2.5-flash"
    );
    assert.equal(
      resolveOfficialModelId("gemini-9", "google", { discovered: ["gemini-9-ultra"] }),
      "gemini-9-ultra"
    );
  });

  it("does not guess when fuzzy matching is ambiguous", () => {
    const resolved = resolveOfficialModelId("gemini-x", "google", { discovered: ["gemini-a", "gemini-b"] });
    assert.notEqual(resolved, "gemini-x");
    assert.equal(resolved, "gemini-a"); // discovery-order fallback, not the typo
  });

  it("maps deprecated/retired ids to discovery or the safe default instead of forwarding them", () => {
    assert.equal(resolveOfficialModelId("gemini-1.0-pro", "google"), "gemini-2.0-flash");
    assert.equal(
      resolveOfficialModelId("gemini-1.0-pro", "google", { discovered: ["gemini-2.5-pro"] }),
      "gemini-2.5-pro"
    );
  });

  it("handles empty requested ids via discovery/default", () => {
    assert.equal(resolveOfficialModelId("", "google"), "gemini-2.0-flash");
    assert.equal(resolveOfficialModelId("   ", "google", { discovered: ["gemini-2.0-flash-lite"] }), "gemini-2.0-flash-lite");
    assert.equal(resolveOfficialModelId("", "google", { discovered: [] }), "gemini-2.0-flash");
  });

  it("provider mismatch: a non-Gemini id asked of google resolves through discovery", () => {
    assert.equal(
      resolveOfficialModelId("gpt-4o", "google", { discovered: ["gemini-2.0-flash"] }),
      "gemini-2.0-flash"
    );
  });
});
