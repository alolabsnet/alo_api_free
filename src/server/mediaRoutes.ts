/**
 * Capability endpoints (OpenAI-compatible surface beyond chat):
 * - POST /v1/embeddings            (models with kind 'embeddings')
 * - POST /v1/images/generations    (kinds 'image-generation' | 'image-editing')
 * - POST /v1/video/generations     (kinds 'video-generation' | 'video-understanding')
 * - POST /v1/audio/speech          (kinds 'tts' | 'stt' | 'dictation')
 * - POST /v1/audio/transcriptions  (multipart upload forwarded to an enabled
 *   'stt' model; 503 if none is registered, 413 above 25 MB)
 *
 * A capability is advertised only when an enabled, policy-eligible model of
 * the matching kind is registered; otherwise the endpoint returns a 503
 * OpenAI-style error naming the missing kind. Model selection respects the
 * API key's model allowlist and the free/paid routing policy exactly like
 * chat routing. Requests are recorded in the request log (token counts are
 * 'unavailable' for non-text capabilities — never fabricated).
 *
 * The `model` field accepts an explicit model id/providerModelId, a
 * capability alias (`alo-audio`, `alo-image`, `alo-video`), or null (first
 * eligible model by provider priority).
 */
import crypto from 'node:crypto';
import type { Express, NextFunction, Request, Response } from 'express';
import type {
  ApiKeyRecord,
  GatewayDatabaseState,
  ModelRecord,
  ProviderCapabilityKind,
  ProviderRecord,
  RequestLogRecord,
} from './types.ts';
import { appendRequestLog, loadState, saveState } from './store.ts';
import { fetchWithTimeout } from './httpClient.ts';
import { resolveProviderApiKey } from './providers.ts';
import { buildMultipart, parseMultipart, readRawBodyCapped, type MultipartPart } from './multipart.ts';
import {
  SpecialtyUpstreamError,
  SpecialtyValidationError,
  buildTavilySearchBody,
  elevenLabsSynthesize,
  tavilySearch,
  validateElevenLabsSpeechInput,
} from './specialtyAdapters.ts';

const MAX_TRANSCRIPTION_UPLOAD_BYTES = 25_000_000;

type AuthenticateApiKey = (req: Request, res: Response) => ApiKeyRecord | null;
type RouteHandler = (req: Request, res: Response) => Promise<void> | void;

function asyncHandler(fn: RouteHandler) {
  return (req: Request, res: Response, next: NextFunction): void => {
    Promise.resolve(fn(req, res)).catch(next);
  };
}

export const MEDIA_ALIAS_KINDS: Record<string, ProviderCapabilityKind[]> = {
  'alo-image': ['image-generation', 'image-editing'],
  'alo-video': ['video-generation', 'video-understanding'],
  'alo-audio': ['tts', 'stt', 'dictation'],
  'alo-embedding': ['embeddings'],
};

interface ResolvedCapabilityModel {
  model: ModelRecord;
  provider: ProviderRecord;
}

function resolveCapabilityModel(
  state: GatewayDatabaseState,
  kinds: ProviderCapabilityKind[],
  requestedModel: string | null,
  apiKey: ApiKeyRecord,
): ResolvedCapabilityModel | null {
  const policy = state.routingPolicy;
  let pool = state.models.filter((m) => m.enabled && m.kind !== undefined && kinds.includes(m.kind));
  if (requestedModel) {
    pool = pool.filter((m) => m.id === requestedModel || m.providerModelId === requestedModel);
  }
  const providerRank = (model: ModelRecord): number => {
    const provider = state.providers.find((p) => p.id === model.providerId);
    return provider ? provider.priority : Number.MAX_SAFE_INTEGER;
  };
  pool.sort((a, b) => providerRank(a) - providerRank(b) || a.id.localeCompare(b.id));

  for (const model of pool) {
    const provider = state.providers.find((p) => p.id === model.providerId);
    if (!provider || !provider.enabled) continue;
    // Gemini/Anthropic SDK adapters speak chat-shaped APIs; the generic
    // OpenAI-compatible pass-through below only applies to compatible provider types.
    if (provider.type === 'gemini' || provider.type === 'anthropic') continue;
    // Specialty adapters (ElevenLabs, Tavily) are reachable only through their
    // dedicated paths; a generic pass-through must never send them a request.
    if (provider.type === 'elevenlabs' && model.kind !== 'tts') continue;
    if (provider.type === 'tavily' && model.kind !== 'search') continue;
    if (model.kind === 'search' && provider.type !== 'tavily') continue;
    if (apiKey.allowedModels.length > 0
      && !apiKey.allowedModels.includes(model.id)
      && !apiKey.allowedModels.includes(model.providerModelId)) {
      continue;
    }
    if (model.classification === 'paid_hosted'
      && !(policy.enablePaidModels && apiKey.allowPaidModels)) {
      continue;
    }
    return { model, provider };
  }
  return null;
}

function joinUrl(baseUrl: string, upstreamPath: string): string {
  return `${baseUrl.replace(/\/+$/, '')}${upstreamPath.startsWith('/') ? upstreamPath : `/${upstreamPath}`}`;
}

function sendOpenAiError(res: Response, status: number, message: string, type: string): void {
  res.status(status).json({
    error: { message, type, param: null, code: status },
  });
}

interface CapabilityLogContext {
  apiKey: ApiKeyRecord;
  requestedModel: string | null;
  resolvedAlias: string | null;
  resolved: ResolvedCapabilityModel | null;
  httpStatus: number;
  latencyMs: number;
}

function logCapabilityRequest(state: GatewayDatabaseState, ctx: CapabilityLogContext): void {
  const requestId = `req_${crypto.randomUUID().slice(0, 10)}`;
  appendRequestLog(state, {
    id: requestId,
    requestId,
    timestamp: new Date().toISOString(),
    protocol: 'openai',
    keyId: ctx.apiKey.id,
    keyPrefix: ctx.apiKey.prefix,
    requestedModel: ctx.requestedModel || 'capability-default',
    resolvedAlias: ctx.resolvedAlias,
    selectedProviderId: ctx.resolved?.provider.id ?? null,
    selectedModelId: ctx.resolved?.model.id ?? null,
    routingDecision: 'capability_endpoint',
    fallbackAttempts: [],
    fallbackReason: null,
    classification: ctx.resolved?.model.classification ?? 'system',
    isLocal: ctx.resolved?.provider.isLocal ?? false,
    streamed: false,
    httpStatus: ctx.httpStatus,
    latencyMs: ctx.latencyMs,
    inputTokens: 0,
    outputTokens: 0,
    tokenAccounting: 'unavailable',
    estimatedCostUsd: 0,
    stopReason: ctx.httpStatus >= 400 ? 'capability_error' : 'stop',
  } as never as RequestLogRecord);
  saveState(state);
}

type BodyTransform = (body: Record<string, unknown>, providerModelId: string) => Record<string, unknown>;

function pickDefined(body: Record<string, unknown>, keys: string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of keys) {
    if (body[key] !== undefined) out[key] = body[key];
  }
  return out;
}

interface CapabilitySpec {
  kinds: ProviderCapabilityKind[];
  upstreamPath: string;
  mode: 'json' | 'audio';
  transform: BodyTransform;
  label: string;
}

const MAX_JSON_RESPONSE_CHARS = 5_000_000;
const MAX_AUDIO_RESPONSE_BYTES = 25_000_000;


interface SpecialtyServeContext {
  res: Response;
  keyRecord: ApiKeyRecord;
  state: GatewayDatabaseState;
  resolved: ResolvedCapabilityModel;
  body: Record<string, unknown>;
  started: number;
  requestedRaw: string | null;
  isMediaAlias: boolean;
}

/** Cancel the upstream call when the client disconnects before the response finishes. */
function cancelOnClientClose(res: Response): AbortController {
  const controller = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) controller.abort();
  });
  return controller;
}

function specialtyStatus(err: unknown): { status: number; message: string } {
  if (err instanceof SpecialtyValidationError) return { status: 400, message: err.message };
  if (err instanceof SpecialtyUpstreamError) {
    const upstream = err.status >= 400 && err.status < 500 ? err.status : 502;
    return { status: upstream, message: err.message.slice(0, 300) };
  }
  if (err instanceof Error && err.name === 'AbortError') return { status: 499, message: 'Client disconnected.' };
  return { status: 502, message: `Upstream request failed: ${(err instanceof Error ? err.message : 'unknown').slice(0, 200)}` };
}

async function serveElevenLabsSpeech(ctx: SpecialtyServeContext): Promise<void> {
  const { res, keyRecord, state, resolved, body, started, requestedRaw, isMediaAlias } = ctx;
  const log = (httpStatus: number) => logCapabilityRequest(state, {
    apiKey: keyRecord, requestedModel: requestedRaw,
    resolvedAlias: isMediaAlias ? requestedRaw : null,
    resolved, httpStatus, latencyMs: Date.now() - started,
  });
  const apiKey = resolveProviderApiKey(state, resolved.provider);
  if (!apiKey) {
    log(503);
    sendOpenAiError(res, 503, `No credential configured for ${resolved.provider.name}.`, 'service_unavailable');
    return;
  }
  try {
    const input = validateElevenLabsSpeechInput({
      text: body.input,
      voiceId: body.voice,
      modelId: resolved.model.providerModelId,
      outputFormat: body.response_format === 'mp3' ? 'mp3_44100_128' : body.response_format,
    });
    const controller = cancelOnClientClose(res);
    const result = await elevenLabsSynthesize(resolved.provider, apiKey, input, { signal: controller.signal, timeoutMs: 60_000 });
    log(200);
    res.setHeader('Content-Type', result.contentType);
    res.status(200).send(result.audio);
  } catch (err) {
    const mapped = specialtyStatus(err);
    log(mapped.status);
    if (!res.headersSent) sendOpenAiError(res, mapped.status, mapped.message, 'upstream_error');
  }
}

export function registerSearchRoute(app: Express, authenticateApiKey: AuthenticateApiKey): void {
  // POST /v1/search — Tavily-backed web search. Capability kind 'search'.
  // Request fields are whitelisted by buildTavilySearchBody; the gateway
  // credential is never taken from the request body.
  app.post('/v1/search', asyncHandler(async (req, res) => {
    const keyRecord = authenticateApiKey(req, res);
    if (!keyRecord) return;
    const started = Date.now();
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const requestedRaw = typeof body.model === 'string' && body.model.trim() ? body.model.trim() : null;
    const state = loadState();
    const resolved = resolveCapabilityModel(state, ['search'], requestedRaw, keyRecord);
    if (!resolved) {
      logCapabilityRequest(state, {
        apiKey: keyRecord, requestedModel: requestedRaw, resolvedAlias: null,
        resolved: null, httpStatus: 503, latencyMs: Date.now() - started,
      });
      sendOpenAiError(
        res, 503,
        'No search model is currently registered and eligible. Register an enabled model with capability kind search on a Tavily provider (allowed for this API key and routing policy).',
        'service_unavailable',
      );
      return;
    }
    const log = (httpStatus: number) => logCapabilityRequest(state, {
      apiKey: keyRecord, requestedModel: requestedRaw, resolvedAlias: null,
      resolved, httpStatus, latencyMs: Date.now() - started,
    });
    const apiKey = resolveProviderApiKey(state, resolved.provider);
    if (!apiKey) {
      log(503);
      sendOpenAiError(res, 503, `No credential configured for ${resolved.provider.name}.`, 'service_unavailable');
      return;
    }
    try {
      const searchBody = buildTavilySearchBody(body);
      const controller = cancelOnClientClose(res);
      const result = await tavilySearch(resolved.provider, apiKey, searchBody, { signal: controller.signal, timeoutMs: 30_000 });
      log(200);
      res.status(200).json(result);
    } catch (err) {
      const mapped = specialtyStatus(err);
      log(mapped.status);
      if (!res.headersSent) sendOpenAiError(res, mapped.status, mapped.message, 'upstream_error');
    }
  }));
}

export function registerMediaRoutes(app: Express, authenticateApiKey: AuthenticateApiKey): void {
  const makeHandler = (spec: CapabilitySpec) => asyncHandler(async (req, res) => {
    const keyRecord = authenticateApiKey(req, res);
    if (!keyRecord) return;
    const started = Date.now();
    const state = loadState();
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const requestedRaw = typeof body.model === 'string' && body.model.trim() ? body.model.trim() : null;
    const isMediaAlias = requestedRaw !== null && requestedRaw in MEDIA_ALIAS_KINDS;
    const kinds = isMediaAlias ? MEDIA_ALIAS_KINDS[requestedRaw as string] : spec.kinds;
    const exactModel = requestedRaw && !isMediaAlias ? requestedRaw : null;

    const resolved = resolveCapabilityModel(state, kinds, exactModel, keyRecord);
    if (!resolved) {
      logCapabilityRequest(state, {
        apiKey: keyRecord, requestedModel: requestedRaw,
        resolvedAlias: isMediaAlias ? requestedRaw : null,
        resolved: null, httpStatus: 503, latencyMs: Date.now() - started,
      });
      sendOpenAiError(
        res, 503,
        `No ${spec.label} model is currently registered and eligible. ` +
        `Register an enabled model with capability kind ${kinds.join(' or ')} ` +
        `(allowed for this API key and routing policy) to use this endpoint.`,
        'service_unavailable',
      );
      return;
    }

    if (resolved.provider.type === 'elevenlabs') {
      await serveElevenLabsSpeech({
        res, keyRecord, state, resolved, body, started, requestedRaw, isMediaAlias,
      });
      return;
    }

    const upstreamBody = spec.transform(body, resolved.model.providerModelId);
    const upstreamKey = resolveProviderApiKey(state, resolved.provider);
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (upstreamKey) headers.Authorization = `Bearer ${upstreamKey}`;

    let upstreamResponse: Awaited<ReturnType<typeof fetchWithTimeout>>;
    try {
      upstreamResponse = await fetchWithTimeout(joinUrl(resolved.provider.baseUrl, spec.upstreamPath), {
        method: 'POST',
        headers,
        body: JSON.stringify(upstreamBody),
        timeoutMs: 60_000,
        allowPrivateHosts: resolved.provider.isLocal,
      });
    } catch (err) {
      logCapabilityRequest(state, {
        apiKey: keyRecord, requestedModel: requestedRaw,
        resolvedAlias: isMediaAlias ? requestedRaw : null,
        resolved, httpStatus: 502, latencyMs: Date.now() - started,
      });
      const message = err instanceof Error ? err.message : 'Upstream request failed.';
      sendOpenAiError(res, 502, `Upstream ${spec.label} request failed: ${message.slice(0, 200)}`, 'upstream_error');
      return;
    }

    if (spec.mode === 'audio') {
      const buffer = Buffer.from(await upstreamResponse.arrayBuffer());
      if (!upstreamResponse.ok || buffer.byteLength > MAX_AUDIO_RESPONSE_BYTES) {
        logCapabilityRequest(state, {
          apiKey: keyRecord, requestedModel: requestedRaw,
          resolvedAlias: isMediaAlias ? requestedRaw : null,
          resolved, httpStatus: upstreamResponse.ok ? 502 : upstreamResponse.status, latencyMs: Date.now() - started,
        });
        sendOpenAiError(
          res, upstreamResponse.ok ? 502 : upstreamResponse.status,
          upstreamResponse.ok
            ? 'Upstream audio response exceeded the gateway size limit.'
            : `Upstream ${spec.label} provider returned HTTP ${upstreamResponse.status}.`,
          'upstream_error',
        );
        return;
      }
      logCapabilityRequest(state, {
        apiKey: keyRecord, requestedModel: requestedRaw,
        resolvedAlias: isMediaAlias ? requestedRaw : null,
        resolved, httpStatus: upstreamResponse.status, latencyMs: Date.now() - started,
      });
      res.setHeader('Content-Type', upstreamResponse.headers.get('content-type') || 'audio/mpeg');
      res.status(upstreamResponse.status).send(buffer);
      return;
    }

    const text = await upstreamResponse.text();
    if (text.length > MAX_JSON_RESPONSE_CHARS) {
      logCapabilityRequest(state, {
        apiKey: keyRecord, requestedModel: requestedRaw,
        resolvedAlias: isMediaAlias ? requestedRaw : null,
        resolved, httpStatus: 502, latencyMs: Date.now() - started,
      });
      sendOpenAiError(res, 502, 'Upstream response exceeded the gateway size limit.', 'upstream_error');
      return;
    }
    let parsed: unknown = null;
    try { parsed = JSON.parse(text); } catch { parsed = null; }
    logCapabilityRequest(state, {
      apiKey: keyRecord, requestedModel: requestedRaw,
      resolvedAlias: isMediaAlias ? requestedRaw : null,
      resolved, httpStatus: upstreamResponse.status, latencyMs: Date.now() - started,
    });
    if (!upstreamResponse.ok) {
      const upstreamMessage = (parsed as { error?: { message?: string } } | null)?.error?.message;
      sendOpenAiError(
        res, upstreamResponse.status,
        upstreamMessage ? String(upstreamMessage).slice(0, 300) : `Upstream ${spec.label} provider returned HTTP ${upstreamResponse.status}.`,
        'upstream_error',
      );
      return;
    }
    if (parsed === null) {
      sendOpenAiError(res, 502, 'Upstream provider returned a non-JSON response.', 'upstream_error');
      return;
    }
    res.status(upstreamResponse.status).json(parsed);
  });

  registerSearchRoute(app, authenticateApiKey);

  app.post('/v1/embeddings', makeHandler({
    label: 'embeddings',
    kinds: ['embeddings'],
    upstreamPath: '/embeddings',
    mode: 'json',
    transform: (body, providerModelId) => ({
      model: providerModelId,
      input: body.input,
      ...pickDefined(body, ['encoding_format', 'dimensions', 'user']),
    }),
  }));

  app.post('/v1/images/generations', makeHandler({
    label: 'image generation',
    kinds: ['image-generation', 'image-editing'],
    upstreamPath: '/images/generations',
    mode: 'json',
    transform: (body, providerModelId) => ({
      model: providerModelId,
      prompt: body.prompt,
      ...pickDefined(body, ['n', 'size', 'response_format', 'quality', 'style', 'seed', 'user']),
    }),
  }));

  app.post('/v1/video/generations', makeHandler({
    label: 'video generation',
    kinds: ['video-generation', 'video-understanding'],
    upstreamPath: '/video/generations',
    mode: 'json',
    transform: (body, providerModelId) => ({
      model: providerModelId,
      prompt: body.prompt,
      ...pickDefined(body, ['duration', 'aspect_ratio', 'negative_prompt', 'seed', 'user']),
    }),
  }));

  // POST /v1/videos — OpenAI Videos API spelling of the same synchronous
  // capability pass-through as /v1/video/generations. There is no stored
  // job record: creation returns the upstream response directly, so
  // GET /v1/videos/:id below is an honest 501 rather than a fabricated job.
  app.post('/v1/videos', makeHandler({
    label: 'video generation',
    kinds: ['video-generation', 'video-understanding'],
    upstreamPath: '/video/generations',
    mode: 'json',
    transform: (body, providerModelId) => ({
      model: providerModelId,
      prompt: body.prompt,
      ...pickDefined(body, ['duration', 'aspect_ratio', 'negative_prompt', 'seed', 'user']),
    }),
  }));

  // Honest-unsupported capability endpoints. Authentication runs first (via
  // the injected authenticateApiKey) so unauthenticated callers cannot probe
  // capability state; authenticated callers get a truthful 501 instead of a
  // fake success. See docs/API_REFERENCE.md for the support matrix.
  const unsupported = (feature: string, guidance: string) => asyncHandler(async (req, res) => {
    const keyRecord = authenticateApiKey(req, res);
    if (!keyRecord) return;
    sendOpenAiError(res, 501, `${feature} is not supported by this gateway deployment yet. ${guidance}`, 'not_implemented');
  });

  app.get('/v1/videos/:id', unsupported(
    'Asynchronous video job retrieval',
    'Video creation via POST /v1/videos or POST /v1/video/generations is a synchronous pass-through to a registered video-generation model; register such a model and call the creation endpoint instead.'))
  ;
  app.post('/v1/images/edits', unsupported(
    'Image editing (multipart edits)',
    'Register an enabled model with capability kind image-editing and use POST /v1/images/generations, or extend this endpoint with a multipart-forwarding adapter.'));
  app.post('/v1/audio/translations', unsupported(
    'Audio translation',
    'Use POST /v1/audio/transcriptions with an enabled stt model for transcription; translation (speech-to-text plus language translation) is not currently forwarded.'));
  app.post('/v1/batches', unsupported(
    'Batch inference jobs',
    'Submit requests individually via POST /v1/chat/completions or POST /v1/messages; batch scheduling is not currently implemented.'));
  app.get('/v1/batches/:id', unsupported(
    'Batch job retrieval',
    'Batch jobs are not currently implemented, so there is no stored batch to retrieve.'));
  app.delete('/v1/batches/:id', unsupported(
    'Batch job cancellation',
    'Batch jobs are not currently implemented, so there is no stored batch to cancel.'));

  app.post('/v1/audio/speech', makeHandler({
    label: 'speech synthesis',
    kinds: ['tts', 'stt', 'dictation'],
    upstreamPath: '/audio/speech',
    mode: 'audio',
    transform: (body, providerModelId) => ({
      model: providerModelId,
      input: body.input,
      voice: typeof body.voice === 'string' ? body.voice : 'alloy',
      ...pickDefined(body, ['response_format', 'speed', 'user']),
    }),
  }));

  // POST /v1/audio/transcriptions — OpenAI-compatible multipart upload
  // (fields: file, model, optional language/prompt/response_format/temperature).
  // Routed to an enabled model of kind 'stt'. Without a registered STT model
  // it returns an honest 503 instead of fabricating a transcript.
  app.post('/v1/audio/transcriptions', asyncHandler(async (req, res) => {
    const keyRecord = authenticateApiKey(req, res);
    if (!keyRecord) return;
    const started = Date.now();
    const contentType = req.headers['content-type'];
    if (typeof contentType !== 'string' || !/^multipart\/form-data/i.test(contentType)) {
      sendOpenAiError(res, 400, 'Content-Type must be multipart/form-data with a "file" part.', 'invalid_request_error');
      return;
    }
    let raw: Buffer;
    try {
      raw = await readRawBodyCapped(req, MAX_TRANSCRIPTION_UPLOAD_BYTES);
    } catch {
      res.setHeader('Connection', 'close');
      sendOpenAiError(res, 413, `Audio upload exceeds the ${MAX_TRANSCRIPTION_UPLOAD_BYTES} byte limit.`, 'invalid_request_error');
      return;
    }
    const parts = parseMultipart(raw, contentType);
    const filePart = parts.find((p) => p.name === 'file' && p.filename !== undefined);
    if (!filePart || filePart.data.byteLength === 0) {
      sendOpenAiError(res, 400, 'Missing required multipart "file" part containing audio.', 'invalid_request_error');
      return;
    }
    const modelPart = parts.find((p) => p.name === 'model');
    const requestedRaw = modelPart ? modelPart.data.toString('utf8').trim() || null : null;
    const isMediaAlias = requestedRaw !== null && requestedRaw in MEDIA_ALIAS_KINDS;
    const kinds: ProviderCapabilityKind[] = isMediaAlias ? MEDIA_ALIAS_KINDS[requestedRaw as string] : ['stt'];
    const exactModel = requestedRaw && !isMediaAlias ? requestedRaw : null;

    const state = loadState();
    const resolved = resolveCapabilityModel(state, kinds, exactModel, keyRecord);
    if (!resolved) {
      logCapabilityRequest(state, {
        apiKey: keyRecord, requestedModel: requestedRaw,
        resolvedAlias: isMediaAlias ? requestedRaw : null,
        resolved: null, httpStatus: 503, latencyMs: Date.now() - started,
      });
      sendOpenAiError(
        res, 503,
        `No transcription model is currently registered and eligible. Register an enabled model with capability kind ${kinds.join(' or ')} (allowed for this API key and routing policy) to use this endpoint.`,
        'service_unavailable',
      );
      return;
    }

    // Forward every field unchanged except `model`, which is replaced with the
    // provider-specific model id resolved by the gateway.
    const forwardParts: MultipartPart[] = parts.filter((p) => p.name !== 'model');
    forwardParts.push({ name: 'model', data: Buffer.from(resolved.model.providerModelId, 'utf8') });
    const boundary = `alo${crypto.randomUUID().replace(/-/g, '')}`;
    const multipart = buildMultipart(forwardParts, boundary);

    const upstreamKey = resolveProviderApiKey(state, resolved.provider);
    const headers: Record<string, string> = { 'Content-Type': multipart.contentType };
    if (upstreamKey) headers.Authorization = `Bearer ${upstreamKey}`;

    let upstreamResponse: Awaited<ReturnType<typeof fetchWithTimeout>>;
    try {
      upstreamResponse = await fetchWithTimeout(joinUrl(resolved.provider.baseUrl, '/audio/transcriptions'), {
        method: 'POST',
        headers,
        body: new Blob([new Uint8Array(multipart.body)], { type: multipart.contentType }),
        timeoutMs: 120_000,
        allowPrivateHosts: resolved.provider.isLocal,
      });
    } catch (err) {
      logCapabilityRequest(state, {
        apiKey: keyRecord, requestedModel: requestedRaw,
        resolvedAlias: isMediaAlias ? requestedRaw : null,
        resolved, httpStatus: 502, latencyMs: Date.now() - started,
      });
      const message = err instanceof Error ? err.message : 'Upstream request failed.';
      sendOpenAiError(res, 502, `Upstream transcription request failed: ${message.slice(0, 200)}`, 'upstream_error');
      return;
    }

    const text = await upstreamResponse.text();
    if (text.length > MAX_JSON_RESPONSE_CHARS) {
      logCapabilityRequest(state, {
        apiKey: keyRecord, requestedModel: requestedRaw,
        resolvedAlias: isMediaAlias ? requestedRaw : null,
        resolved, httpStatus: 502, latencyMs: Date.now() - started,
      });
      sendOpenAiError(res, 502, 'Upstream response exceeded the gateway size limit.', 'upstream_error');
      return;
    }
    logCapabilityRequest(state, {
      apiKey: keyRecord, requestedModel: requestedRaw,
      resolvedAlias: isMediaAlias ? requestedRaw : null,
      resolved, httpStatus: upstreamResponse.status, latencyMs: Date.now() - started,
    });
    if (!upstreamResponse.ok) {
      let upstreamMessage: string | undefined;
      try { upstreamMessage = (JSON.parse(text) as { error?: { message?: string } })?.error?.message; } catch { /* non-JSON */ }
      sendOpenAiError(
        res, upstreamResponse.status,
        upstreamMessage ? String(upstreamMessage).slice(0, 300) : `Upstream transcription provider returned HTTP ${upstreamResponse.status}.`,
        'upstream_error',
      );
      return;
    }
    // Transcription responses may be JSON or plain text; pass the upstream body through.
    res.status(upstreamResponse.status);
    res.setHeader('Content-Type', upstreamResponse.headers.get('content-type') || 'application/json');
    res.send(text);
  }));
}
