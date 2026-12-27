/**
 * Dedicated adapters for providers whose APIs are NOT OpenAI-compatible:
 *
 * - ElevenLabs (provider type `elevenlabs`): text-to-speech via
 *   POST {base}/v1/text-to-speech/{voice_id}, auth header `xi-api-key`,
 *   model discovery via GET {base}/v1/models (`can_do_text_to_speech`).
 * - Tavily (provider type `tavily`): web search via POST {base}/search,
 *   Bearer auth.
 *
 * Security properties enforced here (not left to callers):
 * - voice_id is validated against a strict charset before it is placed in a
 *   URL path (no path traversal / query injection into the upstream URL).
 * - Tavily request bodies are rebuilt from a field whitelist with type and
 *   range checks; a client-supplied `api_key` is never forwarded, so the
 *   gateway-managed credential cannot be overridden from the request body.
 * - Every outbound call goes through fetchWithTimeout (SSRF/DNS checks, timeout)
 *   and accepts an AbortSignal so client disconnects cancel the upstream call.
 * - Upstream response bodies are size-capped.
 */
import type { ModelRecord, ProviderRecord } from './types.ts';
import { fetchWithTimeout } from './httpClient.ts';
import { sanitizeLogMessage } from './security.ts';

export const SPECIALTY_PROVIDER_TYPES = ['elevenlabs', 'tavily'] as const;
export type SpecialtyProviderType = (typeof SPECIALTY_PROVIDER_TYPES)[number];

export const MAX_SPECIALTY_AUDIO_BYTES = 25_000_000;
export const MAX_SPECIALTY_JSON_CHARS = 2_000_000;

export class SpecialtyValidationError extends Error {
  readonly status = 400;
}

export class SpecialtyUpstreamError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

/** Strip trailing slashes and a trailing /v1 so adapters can append their own path. */
export function specialtyBase(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, '').replace(/\/v1$/i, '');
}

// ---------------------------------------------------------------------------
// ElevenLabs
// ---------------------------------------------------------------------------

const ELEVEN_VOICE_ID = /^[A-Za-z0-9]{1,64}$/;
const ELEVEN_OUTPUT_FORMAT = /^[a-z0-9_]{3,32}$/;
const ELEVEN_TEXT_MAX_CHARS = 5000;

export interface ElevenLabsSpeechInput {
  text: string;
  voiceId: string;
  modelId: string;
  outputFormat?: string;
}

export function validateElevenLabsSpeechInput(input: {
  text: unknown;
  voiceId: unknown;
  modelId?: unknown;
  outputFormat?: unknown;
}): ElevenLabsSpeechInput {
  if (typeof input.text !== 'string' || input.text.trim().length === 0) {
    throw new SpecialtyValidationError('`input` must be a non-empty string for ElevenLabs speech.');
  }
  if (input.text.length > ELEVEN_TEXT_MAX_CHARS) {
    throw new SpecialtyValidationError(`ElevenLabs input exceeds ${ELEVEN_TEXT_MAX_CHARS} characters.`);
  }
  if (typeof input.voiceId !== 'string' || !ELEVEN_VOICE_ID.test(input.voiceId)) {
    throw new SpecialtyValidationError('`voice` must be an ElevenLabs voice id (alphanumeric, max 64 characters).');
  }
  const modelId = typeof input.modelId === 'string' && input.modelId.trim() ? input.modelId.trim() : '';
  if (!modelId) {
    throw new SpecialtyValidationError('ElevenLabs speech requires a registered model id.');
  }
  let outputFormat: string | undefined;
  if (input.outputFormat !== undefined) {
    if (typeof input.outputFormat !== 'string' || !ELEVEN_OUTPUT_FORMAT.test(input.outputFormat)) {
      throw new SpecialtyValidationError('`response_format` is not a valid ElevenLabs output format.');
    }
    outputFormat = input.outputFormat;
  }
  return { text: input.text, voiceId: input.voiceId, modelId, outputFormat };
}

export async function elevenLabsSynthesize(
  provider: ProviderRecord,
  apiKey: string,
  input: ElevenLabsSpeechInput,
  options: { timeoutMs?: number; signal?: AbortSignal } = {}
): Promise<{ audio: Buffer; contentType: string }> {
  const url = new URL(`${specialtyBase(provider.baseUrl)}/v1/text-to-speech/${encodeURIComponent(input.voiceId)}`);
  url.searchParams.set('output_format', input.outputFormat ?? 'mp3_44100_128');
  const resp = await fetchWithTimeout(url, {
    method: 'POST',
    headers: {
      'xi-api-key': apiKey,
      'Content-Type': 'application/json',
      Accept: 'audio/mpeg',
    },
    body: JSON.stringify({ text: input.text, model_id: input.modelId }),
    timeoutMs: options.timeoutMs ?? 60_000,
    allowPrivateHosts: provider.isLocal,
    signal: options.signal,
  });
  if (!resp.ok) {
    throw new SpecialtyUpstreamError(
      `ElevenLabs returned HTTP ${resp.status}.`,
      resp.status,
    );
  }
  const audio = Buffer.from(await readCappedArrayBuffer(resp, MAX_SPECIALTY_AUDIO_BYTES));
  // Only pass through audio media types; anything else is normalized to mp3 so the
  // gateway never relays an unexpected upstream content type to clients.
  const upstreamType = (resp.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  const contentType = upstreamType.startsWith('audio/') ? upstreamType : 'audio/mpeg';
  return { audio, contentType };
}

interface ElevenLabsModelListItem {
  model_id?: unknown;
  name?: unknown;
  can_do_text_to_speech?: unknown;
  maximum_text_length_per_request?: unknown;
}

/**
 * Discover TTS models. Only models with `can_do_text_to_speech === true` are
 * returned, so non-speech models are never registered as `tts`.
 */
export async function elevenLabsDiscoverTtsModels(
  provider: ProviderRecord,
  apiKey: string
): Promise<{ providerModelId: string; displayName: string; maxInputChars: number | null }[]> {
  const resp = await fetchWithTimeout(`${specialtyBase(provider.baseUrl)}/v1/models`, {
    method: 'GET',
    headers: { 'xi-api-key': apiKey },
    timeoutMs: 12_000,
    allowPrivateHosts: provider.isLocal,
  });
  if (!resp.ok) throw new SpecialtyUpstreamError(`ElevenLabs model list returned HTTP ${resp.status}.`, resp.status);
  const parsed = (await resp.json()) as unknown;
  const list: unknown[] = Array.isArray(parsed)
    ? parsed
    : Array.isArray((parsed as { models?: unknown })?.models)
      ? ((parsed as { models: unknown[] }).models)
      : [];
  const out: { providerModelId: string; displayName: string; maxInputChars: number | null }[] = [];
  for (const raw of list as ElevenLabsModelListItem[]) {
    if (raw?.can_do_text_to_speech !== true) continue;
    if (typeof raw.model_id !== 'string' || !raw.model_id) continue;
    out.push({
      providerModelId: raw.model_id,
      displayName: typeof raw.name === 'string' && raw.name ? raw.name : raw.model_id,
      maxInputChars: typeof raw.maximum_text_length_per_request === 'number' ? raw.maximum_text_length_per_request : null,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Tavily
// ---------------------------------------------------------------------------

const TAVILY_SEARCH_DEPTH = ['basic', 'advanced', 'fast', 'ultra-fast'] as const;
const TAVILY_TOPIC = ['general', 'news', 'finance'] as const;
const TAVILY_TIME_RANGE = ['day', 'week', 'month', 'year', 'd', 'w', 'm', 'y'] as const;
const TAVILY_INCLUDE_ANSWER = [true, false, 'basic', 'advanced'] as const;
const TAVILY_DOMAIN = /^[a-z0-9.-]{1,253}$/i;

export interface TavilySearchBody {
  query: string;
  search_depth?: (typeof TAVILY_SEARCH_DEPTH)[number];
  topic?: (typeof TAVILY_TOPIC)[number];
  time_range?: (typeof TAVILY_TIME_RANGE)[number];
  max_results?: number;
  chunks_per_source?: number;
  include_answer?: (typeof TAVILY_INCLUDE_ANSWER)[number];
  include_domains?: string[];
  exclude_domains?: string[];
}

function pickEnum<T extends readonly unknown[]>(value: unknown, allowed: T, field: string): T[number] | undefined {
  if (value === undefined) return undefined;
  if (!(allowed as readonly unknown[]).includes(value)) {
    throw new SpecialtyValidationError(`\`${field}\` must be one of: ${allowed.join(', ')}.`);
  }
  return value as T[number];
}

function pickIntRange(value: unknown, min: number, max: number, field: string): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new SpecialtyValidationError(`\`${field}\` must be an integer between ${min} and ${max}.`);
  }
  return value;
}

function pickDomains(value: unknown, field: string): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > 20) {
    throw new SpecialtyValidationError(`\`${field}\` must be an array of at most 20 domains.`);
  }
  for (const d of value) {
    if (typeof d !== 'string' || !TAVILY_DOMAIN.test(d)) {
      throw new SpecialtyValidationError(`\`${field}\` contains an invalid domain.`);
    }
  }
  return value as string[];
}

/** Build the upstream body from a whitelist. Unknown fields (including api_key) are dropped. */
export function buildTavilySearchBody(raw: Record<string, unknown>): TavilySearchBody {
  if (typeof raw.query !== 'string' || raw.query.trim().length === 0 || raw.query.length > 400) {
    throw new SpecialtyValidationError('`query` must be a non-empty string of at most 400 characters.');
  }
  const body: TavilySearchBody = { query: raw.query.trim() };
  const depth = pickEnum(raw.search_depth, TAVILY_SEARCH_DEPTH, 'search_depth');
  if (depth) body.search_depth = depth;
  const topic = pickEnum(raw.topic, TAVILY_TOPIC, 'topic');
  if (topic) body.topic = topic;
  const range = pickEnum(raw.time_range, TAVILY_TIME_RANGE, 'time_range');
  if (range) body.time_range = range;
  const maxResults = pickIntRange(raw.max_results, 0, 20, 'max_results');
  if (maxResults !== undefined) body.max_results = maxResults;
  const chunks = pickIntRange(raw.chunks_per_source, 1, 3, 'chunks_per_source');
  if (chunks !== undefined) body.chunks_per_source = chunks;
  const answer = pickEnum(raw.include_answer, TAVILY_INCLUDE_ANSWER, 'include_answer');
  if (answer !== undefined) body.include_answer = answer;
  const include = pickDomains(raw.include_domains, 'include_domains');
  if (include) body.include_domains = include;
  const exclude = pickDomains(raw.exclude_domains, 'exclude_domains');
  if (exclude) body.exclude_domains = exclude;
  return body;
}

export async function tavilySearch(
  provider: ProviderRecord,
  apiKey: string,
  body: TavilySearchBody,
  options: { timeoutMs?: number; signal?: AbortSignal } = {}
): Promise<unknown> {
  const resp = await fetchWithTimeout(`${specialtyBase(provider.baseUrl)}/search`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
    timeoutMs: options.timeoutMs ?? 30_000,
    allowPrivateHosts: provider.isLocal,
    signal: options.signal,
  });
  const text = await resp.text();
  if (text.length > MAX_SPECIALTY_JSON_CHARS) {
    throw new SpecialtyUpstreamError('Upstream search response exceeded the gateway size limit.', 502);
  }
  if (!resp.ok) {
    let message: string | undefined;
    try { message = (JSON.parse(text) as { detail?: { error?: string }; error?: string })?.detail?.error
      ?? (JSON.parse(text) as { error?: string })?.error; } catch { /* non-JSON */ }
    throw new SpecialtyUpstreamError(
      message ? `Tavily: ${sanitizeLogMessage(String(message)).slice(0, 200)}` : `Tavily returned HTTP ${resp.status}.`,
      resp.status,
    );
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new SpecialtyUpstreamError('Tavily returned a non-JSON response.', 502);
  }
}

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

/** Whether a model may be served by a specialty adapter for the given kind. */
export function specialtyKindsFor(provider: ProviderRecord): string[] | null {
  if (provider.type === 'elevenlabs') return ['tts'];
  if (provider.type === 'tavily') return ['search'];
  return null;
}

export function isSpecialtyProvider(provider: ProviderRecord): boolean {
  return (SPECIALTY_PROVIDER_TYPES as readonly string[]).includes(provider.type);
}

async function readCappedArrayBuffer(resp: Response, maxBytes: number): Promise<ArrayBuffer> {
  const declared = Number(resp.headers.get('content-length') || 0);
  if (declared > maxBytes) {
    throw new SpecialtyUpstreamError('Upstream audio response exceeded the gateway size limit.', 502);
  }
  const buf = await resp.arrayBuffer();
  if (buf.byteLength > maxBytes) {
    throw new SpecialtyUpstreamError('Upstream audio response exceeded the gateway size limit.', 502);
  }
  return buf;
}

export type { ModelRecord };
