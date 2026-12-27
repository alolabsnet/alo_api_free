import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { findProviderSpec } from "../../src/core/gateway/providerRegistry";
import { providerAllowsPrivate } from "../../src/core/security/securityPolicy";
import { FirecrawlProvider } from "../../src/core/search/providers/FirecrawlProvider";

/**
 * Gateway integrations added from the 2026-12-27 resource review:
 * OmniRoute sidecar spec, FreeModel spec, Firecrawl spec + search provider,
 * and the config-gated Suno music tool. Policy assertions here pin the
 * security invariants: loopback sidecars keep their private allowance only
 * at their registered default; cloud providers never gain it.
 */

describe("registry specs (omniroute / freemodel / firecrawl)", () => {
  it("registers omniroute as a loopback coding-router sidecar", () => {
    const spec = findProviderSpec("omniroute");
    assert.ok(spec, "omniroute spec must exist");
    assert.equal(spec.category, "coding_router");
    assert.equal(spec.adapterType, "openai_compatible");
    assert.match(spec.defaultBaseUrl, /^http:\/\/127\.0\.0\.1:20128\/v1$/);
    // Sidecar allowance at the built-in default, none with an explicit baseUrl.
    assert.equal(providerAllowsPrivate("omniroute"), true);
    assert.equal(providerAllowsPrivate("omniroute", { explicitBaseUrl: "https://api.example.com/v1" }), false);
  });

  it("registers freemodel as a public OpenAI-compatible free-tier provider", () => {
    const spec = findProviderSpec("freemodel");
    assert.ok(spec, "freemodel spec must exist");
    assert.equal(spec.category, "free_tier");
    assert.equal(spec.adapterType, "openai_compatible");
    assert.equal(spec.defaultBaseUrl, "https://freemodel.in/v1");
    assert.equal(providerAllowsPrivate("freemodel"), false);
    // The engine computes builtinDefaultIsPrivate from the spec's default URL;
    // freemodel's is public https, so the allowance can never turn on.
    assert.equal(providerAllowsPrivate("freemodel", { explicitBaseUrl: "http://127.0.0.1:9999/v1" }), false);
  });

  it("registers firecrawl as a custom-plugin search provider (public only)", () => {
    const spec = findProviderSpec("firecrawl");
    assert.ok(spec, "firecrawl spec must exist");
    assert.equal(spec.category, "search_translation");
    assert.equal(spec.adapterType, "custom_plugin");
    assert.deepEqual([...spec.capabilities].sort(), ["web_fetch", "web_search"]);
    assert.equal(providerAllowsPrivate("firecrawl"), false);
  });

  it("keeps the 9router spec distinct from omniroute", () => {
    const nine = findProviderSpec("9router");
    assert.ok(nine);
    assert.equal(nine.name, "9Router Local Sidecar");
  });
});

describe("FirecrawlProvider", () => {
  const savedKey = process.env.FIRECRAWL_API_KEY;

  after(() => {
    if (savedKey === undefined) delete process.env.FIRECRAWL_API_KEY;
    else process.env.FIRECRAWL_API_KEY = savedKey;
  });

  it("is unconfigured without a real key", () => {
    delete process.env.FIRECRAWL_API_KEY;
    assert.equal(new FirecrawlProvider().isConfigured(), false);
    process.env.FIRECRAWL_API_KEY = "fc-...placeholder";
    assert.equal(new FirecrawlProvider().isConfigured(), false);
    process.env.FIRECRAWL_API_KEY = "fc-real-key";
    assert.equal(new FirecrawlProvider().isConfigured(), true);
  });

  it("maps Firecrawl /v1/search results to SearchResult", async () => {
    process.env.FIRECRAWL_API_KEY = "fc-real-key";
    const provider = new FirecrawlProvider();
    let seenUrl = "";
    let seenBody: any = null;
    (provider as any).fetchWithTimeout = async (url: string, options: any) => {
      seenUrl = url;
      seenBody = JSON.parse(options.body);
      return {
        ok: true,
        json: async () => ({
          success: true,
          data: [
            { title: "Docs", url: "https://firecrawl.dev/docs", description: "Firecrawl docs" },
            { title: "Pricing", url: "https://firecrawl.dev/pricing", description: "Plans" }
          ]
        })
      };
    };
    const results = await provider.search("firecrawl pricing", { limit: 2 });
    assert.equal(seenUrl, "https://api.firecrawl.dev/v1/search");
    assert.deepEqual(seenBody, { query: "firecrawl pricing", limit: 2 });
    assert.equal(results.length, 2);
    assert.equal(results[0].title, "Docs");
    assert.equal(results[0].url, "https://firecrawl.dev/docs");
    assert.equal(results[0].snippet, "Firecrawl docs");
  });

  it("throws on a non-ok Firecrawl response", async () => {
    const provider = new FirecrawlProvider();
    (provider as any).fetchWithTimeout = async () => ({ ok: false, status: 429, json: async () => ({}) });
    await assert.rejects(() => provider.search("x"), /Firecrawl HTTP 429/);
  });
});

describe("music_generate_tool (Suno sidecar)", () => {
  let server: http.Server;
  let baseUrl = "";
  let mode: "happy" | "genFail" | "neverReady" = "happy";
  const savedBase = process.env.ALO_SUNO_API_BASE_URL;

  before(async () => {
    server = http.createServer((req, res) => {
      const url = req.url || "";
      if (req.method === "POST" && url.startsWith("/api/generate")) {
        if (mode === "genFail") {
          res.writeHead(500, { "content-type": "application/json" }).end(JSON.stringify({ error: "boom" }));
          return;
        }
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify([{ id: "t1" }, { id: "t2" }]));
        return;
      }
      if (req.method === "GET" && url.startsWith("/api/get")) {
        res.writeHead(200, { "content-type": "application/json" });
        if (mode === "neverReady") {
          res.end(JSON.stringify([{ id: "t1", status: "streaming" }, { id: "t2", status: "streaming" }]));
        } else {
          res.end(JSON.stringify([
            { id: "t1", status: "complete", title: "One", audio_url: "https://cdn.example/one.mp3" },
            { id: "t2", status: "complete", title: "Two", audio_url: "https://cdn.example/two.mp3" }
          ]));
        }
        return;
      }
      res.writeHead(404).end("{}");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (savedBase === undefined) delete process.env.ALO_SUNO_API_BASE_URL;
    else process.env.ALO_SUNO_API_BASE_URL = savedBase;
  });

  async function getMusicTool() {
    const { getToolRegistry } = await import("../../src/core/tools/toolRegistry");
    const tools = await getToolRegistry();
    const tool = tools.music_generate_tool;
    assert.ok(tool, "music_generate_tool must be registered");
    return tool;
  }

  it("fails closed with a config error when ALO_SUNO_API_BASE_URL is unset", async () => {
    delete process.env.ALO_SUNO_API_BASE_URL;
    const tool = await getMusicTool();
    await assert.rejects(() => tool.run({ prompt: "happy ukulele" }), /not configured/);
  });

  it("requires a prompt", async () => {
    process.env.ALO_SUNO_API_BASE_URL = baseUrl;
    const tool = await getMusicTool();
    await assert.rejects(() => tool.run({ prompt: "  " }), /prompt is required/);
  });

  it("generates and polls until audio urls are ready", async () => {
    mode = "happy";
    process.env.ALO_SUNO_API_BASE_URL = baseUrl;
    const tool = await getMusicTool();
    const out = await tool.run({ prompt: "upbeat lo-fi", timeoutMs: 30_000 });
    assert.equal(out.status, "ready");
    assert.equal(out.tracks.length, 2);
    assert.equal(out.tracks[0].audioUrl, "https://cdn.example/one.mp3");
    assert.equal(out.tracks[1].title, "Two");
  });

  it("surfaces sidecar HTTP failures", async () => {
    mode = "genFail";
    process.env.ALO_SUNO_API_BASE_URL = baseUrl;
    const tool = await getMusicTool();
    await assert.rejects(() => tool.run({ prompt: "x" }), /HTTP 500/);
  });

  it("times out (bounded) when audio never becomes ready", async () => {
    mode = "neverReady";
    process.env.ALO_SUNO_API_BASE_URL = baseUrl;
    const tool = await getMusicTool();
    const started = Date.now();
    const out = await tool.run({ prompt: "x", timeoutMs: 5_000 });
    assert.equal(out.status, "timeout");
    assert.ok(Date.now() - started < 20_000, "poll must respect the deadline");
    assert.match(out.note, /t1/);
  });
});
