/**
 * ALO AI Permanent Client SDK
 * Official unified integration module for external & internal apps.
 *
 * Never embed upstream provider API keys (OpenAI, Anthropic, Google, etc.) in client code.
 * Authenticate exclusively with your ALO API key and stable model aliases:
 *   "alo-auto" | "alo-free" | "alo-coding" | "alo-reasoning" | "alo-fast"
 *   "alo-image" | "alo-video" | "alo-audio" | "alo-local"
 */

export type AloModelAlias =
  | "alo-auto"
  | "alo-free"
  | "alo-coding"
  | "alo-reasoning"
  | "alo-fast"
  | "alo-image"
  | "alo-video"
  | "alo-audio"
  | "alo-local"
  | (string & {});

export interface AloClientOptions {
  apiKey: string;
  baseUrl?: string; // Defaults to canonical https://api.alolabs.net/v1
  defaultModel?: AloModelAlias;
  timeoutMs?: number;
}

export interface AloChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface AloChatRequest {
  model?: AloModelAlias;
  messages: AloChatMessage[];
  temperature?: number;
  max_tokens?: number;
  compression?: "off" | "rtk" | "caveman_lite" | "caveman_full" | "stacked";
  idempotencyKey?: string;
  allowPaidFallback?: boolean;
}

export interface AloStreamChunk {
  type: "delta" | "reasoning" | "done";
  text?: string;
  usage?: { prompt_tokens: number; completion_tokens: number; total_tokens: number };
  meta?: Record<string, any>;
}

export class AloClientError extends Error {
  status: number;
  payload: unknown;
  constructor(message: string, status: number, payload?: unknown) {
    super(message);
    this.name = "AloClientError";
    this.status = status;
    this.payload = payload;
  }
}

export class AloClient {
  readonly baseUrl: string;
  readonly defaultModel: AloModelAlias;
  readonly timeoutMs: number;
  private readonly apiKey: string;

  constructor(options: AloClientOptions) {
    if (!options?.apiKey?.trim()) {
      throw new Error("AloClient requires an ALO API key.");
    }
    this.apiKey = options.apiKey.trim();
    this.baseUrl = (options.baseUrl || "https://api.alolabs.net/v1").replace(/\/+$/, "");
    this.defaultModel = options.defaultModel || "alo-auto";
    this.timeoutMs = options.timeoutMs || 60000;
  }

  private async requestJson<T = any>(path: string, init?: RequestInit): Promise<T> {
    const res = await fetch(`${this.baseUrl}${path}`, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.apiKey}`,
        ...(init?.headers || {})
      },
      signal: AbortSignal.timeout(this.timeoutMs)
    });

    const text = await res.text();
    let data: any;
    try {
      data = JSON.parse(text);
    } catch {
      data = { raw: text };
    }

    if (!res.ok) {
      throw new AloClientError(
        data?.error?.message || `ALO Gateway HTTP ${res.status}`,
        res.status,
        data
      );
    }
    return data as T;
  }

  async listModels() {
    return this.requestJson<{ object: "list"; data: Array<{ id: string; owned_by: string; alo_meta?: any }> }>(
      "/models",
      { method: "GET" }
    );
  }

  async getCapabilities() {
    return this.requestJson<{ success: boolean; capabilities: Array<Record<string, any>> }>(
      "/capabilities",
      { method: "GET" }
    );
  }

  async getOpenApiSpec() {
    const res = await fetch(`${this.baseUrl}/openapi.json`, { signal: AbortSignal.timeout(this.timeoutMs) });
    if (!res.ok) throw new AloClientError(`Failed to fetch OpenAPI spec (${res.status})`, res.status);
    return res.json();
  }

  async chat(req: AloChatRequest) {
    const headers: Record<string, string> = {};
    if (req.idempotencyKey) headers["Idempotency-Key"] = req.idempotencyKey;
    return this.requestJson("/chat/completions", {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: req.model || this.defaultModel,
        messages: req.messages,
        temperature: req.temperature,
        max_tokens: req.max_tokens,
        compression: req.compression,
        allow_paid_fallback: req.allowPaidFallback
      })
    });
  }

  async *chatStream(req: AloChatRequest): AsyncGenerator<AloStreamChunk> {
    const res = await fetch(`${this.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.apiKey}`,
        ...(req.idempotencyKey ? { "Idempotency-Key": req.idempotencyKey } : {})
      },
      body: JSON.stringify({
        model: req.model || this.defaultModel,
        messages: req.messages,
        temperature: req.temperature,
        max_tokens: req.max_tokens,
        compression: req.compression,
        allow_paid_fallback: req.allowPaidFallback,
        stream: true
      }),
      signal: AbortSignal.timeout(this.timeoutMs)
    });

    if (!res.ok || !res.body) {
      const errText = await res.text().catch(() => "");
      throw new AloClientError(`Stream request failed (${res.status}): ${errText}`, res.status);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line.startsWith("data:")) continue;
        const payload = line.slice(5).trim();
        if (!payload || payload === "[DONE]") continue;
        try {
          const parsed = JSON.parse(payload);
          if (parsed?.error) {
            throw new AloClientError(parsed.error.message || "Stream error", 502, parsed);
          }
          const delta = parsed?.choices?.[0]?.delta;
          if (delta?.content) yield { type: "delta", text: delta.content };
          if (delta?.reasoning_content) yield { type: "reasoning", text: delta.reasoning_content };
          if (parsed?.choices?.[0]?.finish_reason === "stop") {
            yield { type: "done", usage: parsed.usage, meta: parsed.alo_gateway };
          }
        } catch (err) {
          if (err instanceof AloClientError) throw err;
        }
      }
    }
  }

  async embeddings(input: string | string[], model = "text-embedding-3-small") {
    return this.requestJson("/embeddings", {
      method: "POST",
      body: JSON.stringify({ input, model })
    });
  }

  async generateImage(prompt: string, model: AloModelAlias = "alo-image") {
    return this.requestJson("/images/generations", {
      method: "POST",
      body: JSON.stringify({ prompt, model })
    });
  }

  async generateVideo(prompt: string, model: AloModelAlias = "alo-video") {
    return this.requestJson("/videos/generations", {
      method: "POST",
      body: JSON.stringify({ prompt, model })
    });
  }

  async getVideoJob(jobId: string) {
    return this.requestJson(`/videos/generations/${encodeURIComponent(jobId)}`, {
      method: "GET"
    });
  }

  async speech(input: string, voice = "alloy", model = "tts-1"): Promise<ArrayBuffer> {
    const res = await fetch(`${this.baseUrl}/audio/speech`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.apiKey}`
      },
      body: JSON.stringify({ input, voice, model }),
      signal: AbortSignal.timeout(this.timeoutMs)
    });
    if (!res.ok) {
      const errText = await res.text();
      throw new AloClientError(`Speech synthesis failed (${res.status}): ${errText}`, res.status);
    }
    return res.arrayBuffer();
  }

  async transcribe(params: { audioBase64: string; mimeType?: string; model?: string; language?: string }) {
    return this.requestJson("/audio/transcriptions", {
      method: "POST",
      body: JSON.stringify({
        audio_base64: params.audioBase64,
        mime_type: params.mimeType || "audio/mp3",
        model: params.model || "whisper-large-v3-turbo",
        language: params.language
      })
    });
  }
}
