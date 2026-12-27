import { SearchProvider } from "../SearchManager";
import { SearchResult, SearchOptions } from "../types";

/**
 * Firecrawl search backend (https://www.firecrawl.dev, github.com/firecrawl/firecrawl).
 * Uses the hosted API at https://api.firecrawl.dev/v1/search with a
 * FIRECRAWL_API_KEY. Mirrors TavilyProvider: keyed providers cascade after
 * the always-available DuckDuckGo fallback in SearchManager. All HTTP goes
 * through SearchProvider.fetchWithTimeout (pinned outbound transport).
 */
export class FirecrawlProvider extends SearchProvider {
  name = "Firecrawl";

  isConfigured(): boolean {
    const key = process.env.FIRECRAWL_API_KEY;
    return !!(key && key.trim() && !key.includes("..."));
  }

  async search(query: string, options?: SearchOptions): Promise<SearchResult[]> {
    const res = await this.fetchWithTimeout("https://api.firecrawl.dev/v1/search", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${process.env.FIRECRAWL_API_KEY}`
      },
      body: JSON.stringify({
        query,
        limit: options?.limit || 6
      })
    });

    if (!res.ok) throw new Error(`Firecrawl HTTP ${res.status}`);
    const json = await res.json();
    const rows = Array.isArray(json.data) ? json.data : [];
    return rows.map((r: any) => ({
      title: r.title || r.url || "Untitled",
      url: r.url,
      snippet: r.description || r.markdown || "",
      score: typeof r.score === "number" ? r.score : undefined
    }));
  }
}
