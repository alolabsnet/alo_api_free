import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { withFileLock } from '../core/storage/fileLock.ts';

/**
 * Independent, server-side SMS and transactional-email adapters.
 *
 * No adapter is enabled by merely having a frontend route. Credentials are
 * read from the server environment, requests use fixed HTTPS endpoints, and
 * events contain hashes rather than message bodies or recipient addresses.
 */

export type MessagingChannel = 'sms' | 'email';
export type MessagingVerification = 'not_configured' | 'contract_test' | 'live' | 'failed';

export interface MessagingEvent {
  id: string;
  channel: MessagingChannel;
  idempotencyKey: string;
  payloadHash: string;
  status: 'sending' | 'sent' | 'failed' | 'unknown';
  provider: 'twilio' | 'resend' | null;
  providerMessageId: string | null;
  httpStatus: number | null;
  verification: MessagingVerification;
  errorCode: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SmsInput {
  to: string;
  message: string;
  consentConfirmed: boolean;
  idempotencyKey: string;
}

export interface EmailInput {
  to: string;
  subject: string;
  text?: string;
  html?: string;
  consentConfirmed: boolean;
  idempotencyKey: string;
}

export interface MessagingResult {
  ok: boolean;
  statusCode: number;
  channel: MessagingChannel;
  idempotencyKey: string;
  provider?: 'twilio' | 'resend';
  providerMessageId?: string;
  verification?: MessagingVerification;
  duplicate?: boolean;
  error?: { code: string; message: string };
  segments?: number;
  encoding?: 'GSM-7' | 'UCS-2';
}

export interface MessagingAdapterOptions {
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  filePath?: string;
  verificationMode?: 'live' | 'contract';
  now?: () => Date;
}

interface EventFile {
  version: 1;
  events: MessagingEvent[];
}

function defaultEventPath(): string {
  const directory = process.env.ALO_MESSAGING_DATA_DIR?.trim() || process.env.ALO_GATEWAY_DATA_DIR?.trim() || path.resolve(process.cwd(), 'data');
  return path.join(path.resolve(directory), 'messaging-events.json');
}

function hash(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function safeError(message: string): string {
  return message.replace(/[\r\n\t]/g, ' ').slice(0, 300);
}

function readEvents(filePath: string): MessagingEvent[] {
  if (!fs.existsSync(filePath)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as EventFile;
    return Array.isArray(parsed.events) ? parsed.events : [];
  } catch {
    throw new Error('Messaging event store is unreadable; refusing to risk a duplicate send.');
  }
}

function writeEvents(filePath: string, events: MessagingEvent[]): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const temporary = `${filePath}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(temporary, JSON.stringify({ version: 1, events: events.slice(0, 500) }, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(temporary, filePath);
  } catch (error) {
    try { fs.rmSync(temporary, { force: true }); } catch { /* best effort */ }
    throw new Error(`Unable to persist messaging events: ${error instanceof Error ? error.message : 'unknown filesystem error'}`);
  }
}

function eventPath(options: MessagingAdapterOptions): string {
  return options.filePath || defaultEventPath();
}

function findExisting(events: MessagingEvent[], channel: MessagingChannel, idempotencyKey: string, payloadHash: string): MessagingResult | null {
  const existing = events.find((event) => event.channel === channel && event.idempotencyKey === idempotencyKey);
  if (!existing) return null;
  if (existing.payloadHash !== payloadHash) {
    return {
      ok: false,
      statusCode: 409,
      channel,
      idempotencyKey,
      error: { code: 'idempotency_conflict', message: 'Idempotency key was already used for a different payload.' },
    };
  }
  if (existing.status === 'sent') {
    return {
      ok: true,
      statusCode: 200,
      channel,
      idempotencyKey,
      provider: existing.provider || undefined,
      providerMessageId: existing.providerMessageId || undefined,
      verification: existing.verification,
      duplicate: true,
    };
  }
  return {
    ok: false,
    statusCode: 409,
    channel,
    idempotencyKey,
    error: { code: existing.status === 'sending' ? 'delivery_in_progress' : 'delivery_requires_reconciliation', message: `Previous delivery is ${existing.status}; reconcile before retrying.` },
  };
}

function claimEvent(
  filePath: string,
  channel: MessagingChannel,
  input: { idempotencyKey: string; payloadHash: string },
  provider: 'twilio' | 'resend',
  now: Date,
): { event: MessagingEvent; events: MessagingEvent[]; duplicate: MessagingResult | null } {
  const events = readEvents(filePath);
  const duplicate = findExisting(events, channel, input.idempotencyKey, input.payloadHash);
  if (duplicate) return { event: null as unknown as MessagingEvent, events, duplicate };
  const timestamp = now.toISOString();
  const event: MessagingEvent = {
    id: `msg_${crypto.randomUUID().slice(0, 12)}`,
    channel,
    idempotencyKey: input.idempotencyKey,
    payloadHash: input.payloadHash,
    status: 'sending',
    provider,
    providerMessageId: null,
    httpStatus: null,
    verification: 'not_configured',
    errorCode: null,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  events.unshift(event);
  writeEvents(filePath, events);
  return { event, events, duplicate: null };
}

function finishEvent(filePath: string, event: MessagingEvent, patch: Partial<MessagingEvent>, events: MessagingEvent[]): void {
  const index = events.findIndex((candidate) => candidate.id === event.id);
  const updated = { ...event, ...patch, updatedAt: new Date().toISOString() };
  if (index >= 0) events[index] = updated;
  else events.unshift(updated);
  writeEvents(filePath, events);
}

async function post(
  url: string,
  init: RequestInit,
  fetchImpl: typeof fetch,
): Promise<Response> {
  return fetchImpl(url, {
    ...init,
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
  });
}

async function responseJson(response: Response): Promise<Record<string, unknown>> {
  const text = await response.text();
  if (!text) return {};
  try {
    const parsed = JSON.parse(text) as unknown;
    return parsed && typeof parsed === 'object' ? parsed as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

function failure(channel: MessagingChannel, idempotencyKey: string, statusCode: number, code: string, message: string): MessagingResult {
  return { ok: false, statusCode, channel, idempotencyKey, error: { code, message } };
}

export function computeSmsSegments(message: string): { encoding: 'GSM-7' | 'UCS-2'; chars: number; septets: number; segments: number } {
  const gsmBasic = /^[\n\r @£$¥èéùìòÇØøÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ!"#¤%&'()*+,\-./0-9:;<=>?¡A-ZÄÖÑÜ§¿a-zäöñüà^{}\\[~\]|€]*$/;
  const gsmExtended = /[\^{}\\[~\]|€]/g;
  const chars = message.length;
  if (gsmBasic.test(message)) {
    const extended = message.match(gsmExtended)?.length ?? 0;
    const septets = chars + extended;
    return { encoding: 'GSM-7', chars, septets, segments: septets === 0 ? 0 : septets <= 160 ? 1 : Math.ceil(septets / 153) };
  }
  return { encoding: 'UCS-2', chars, septets: chars, segments: chars === 0 ? 0 : chars <= 70 ? 1 : Math.ceil(chars / 67) };
}

async function sendSmsLocked(input: SmsInput, options: MessagingAdapterOptions = {}): Promise<MessagingResult> {
  const env = options.env || process.env;
  const filePath = eventPath(options);
  const now = options.now || (() => new Date());
  if (!input.consentConfirmed) return failure('sms', input.idempotencyKey, 403, 'consent_required', 'Recipient consent must be confirmed before sending SMS.');
  if (!/^\+?[1-9]\d{6,14}$/.test(input.to) || !input.message.trim() || input.message.length > 1600 || !input.idempotencyKey.trim()) {
    return failure('sms', input.idempotencyKey, 400, 'invalid_request', 'Invalid SMS recipient, message, or idempotency key.');
  }
  const sid = env.TWILIO_ACCOUNT_SID?.trim();
  const token = env.TWILIO_AUTH_TOKEN?.trim();
  const from = env.TWILIO_FROM_NUMBER?.trim();
  if (!sid || !token || !from) return failure('sms', input.idempotencyKey, 503, 'provider_not_configured', 'Twilio SMS credentials are not configured; no message was sent.');
  const payloadHash = hash(JSON.stringify({ to: input.to, message: input.message }));
  let claim: ReturnType<typeof claimEvent>;
  try {
    claim = claimEvent(filePath, 'sms', { idempotencyKey: input.idempotencyKey, payloadHash }, 'twilio', now());
  } catch (error) {
    return failure('sms', input.idempotencyKey, 503, 'event_store_unavailable', safeError(error instanceof Error ? error.message : 'Event store unavailable'));
  }
  if (claim.duplicate) return claim.duplicate;
  const stats = computeSmsSegments(input.message);
  const body = new URLSearchParams({ To: input.to, From: from, Body: input.message });
  let response: Response;
  try {
    response = await post(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString('base64')}`,
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: body.toString(),
    }, options.fetchImpl || fetch);
  } catch (error) {
    const message = safeError(error instanceof Error ? error.message : 'SMS request failed');
    try { finishEvent(filePath, claim.event, { status: 'unknown', verification: 'failed', errorCode: 'network_error' }, claim.events); } catch { /* surface original delivery uncertainty */ }
    return failure('sms', input.idempotencyKey, 503, 'delivery_unknown', `SMS delivery is unknown after ${message}; reconcile before retrying.`);
  }
  const payload = await responseJson(response);
  if (!response.ok) {
    const code = typeof payload.code === 'string' ? payload.code : `http_${response.status}`;
    try { finishEvent(filePath, claim.event, { status: 'failed', httpStatus: response.status, verification: 'failed', errorCode: code }, claim.events); } catch { /* best effort */ }
    return failure('sms', input.idempotencyKey, response.status === 429 ? 429 : 502, 'sms_provider_rejected', `Twilio rejected the SMS request (HTTP ${response.status}).`);
  }
  const providerMessageId = typeof payload.sid === 'string' ? payload.sid : null;
  const verification = options.verificationMode === 'contract' ? 'contract_test' : 'live';
  try {
    finishEvent(filePath, claim.event, { status: 'sent', providerMessageId, httpStatus: response.status, verification }, claim.events);
  } catch (error) {
    return failure('sms', input.idempotencyKey, 503, 'delivery_unknown', `Twilio accepted the SMS but the event could not be persisted; reconcile before retrying: ${safeError(error instanceof Error ? error.message : 'unknown error')}`);
  }
  return { ok: true, statusCode: 200, channel: 'sms', idempotencyKey: input.idempotencyKey, provider: 'twilio', providerMessageId: providerMessageId || undefined, verification, duplicate: false, segments: stats.segments, encoding: stats.encoding };
}

export async function sendSms(input: SmsInput, options: MessagingAdapterOptions = {}): Promise<MessagingResult> {
  const lockName = `messaging-sms-${hash(eventPath(options)).slice(0, 16)}`;
  try {
    return await withFileLock(lockName, () => sendSmsLocked(input, options), { timeoutMs: 20_000, ttlMs: 30_000 });
  } catch (error) {
    return failure('sms', input.idempotencyKey, 503, 'event_store_unavailable', safeError(error instanceof Error ? error.message : 'Messaging lock unavailable'));
  }
}

async function sendEmailLocked(input: EmailInput, options: MessagingAdapterOptions = {}): Promise<MessagingResult> {
  const env = options.env || process.env;
  const filePath = eventPath(options);
  const now = options.now || (() => new Date());
  if (!input.consentConfirmed) return failure('email', input.idempotencyKey, 403, 'consent_required', 'Recipient consent must be confirmed before sending email.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.to) || input.to.length > 254 || !input.subject.trim() || (!input.text?.trim() && !input.html?.trim()) || !input.idempotencyKey.trim()) {
    return failure('email', input.idempotencyKey, 400, 'invalid_request', 'Invalid email recipient, subject, content, or idempotency key.');
  }
  const apiKey = env.RESEND_API_KEY?.trim();
  const from = env.EMAIL_FROM?.trim();
  if (!apiKey || !from) return failure('email', input.idempotencyKey, 503, 'provider_not_configured', 'Resend email credentials are not configured; no message was sent.');
  const payloadHash = hash(JSON.stringify({ to: input.to, subject: input.subject, text: input.text || '', html: input.html || '' }));
  let claim: ReturnType<typeof claimEvent>;
  try {
    claim = claimEvent(filePath, 'email', { idempotencyKey: input.idempotencyKey, payloadHash }, 'resend', now());
  } catch (error) {
    return failure('email', input.idempotencyKey, 503, 'event_store_unavailable', safeError(error instanceof Error ? error.message : 'Event store unavailable'));
  }
  if (claim.duplicate) return claim.duplicate;
  let response: Response;
  try {
    response = await post('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'Idempotency-Key': input.idempotencyKey,
      },
      body: JSON.stringify({ from, to: [input.to], subject: input.subject, ...(input.text ? { text: input.text } : {}), ...(input.html ? { html: input.html } : {}) }),
    }, options.fetchImpl || fetch);
  } catch (error) {
    const message = safeError(error instanceof Error ? error.message : 'Email request failed');
    try { finishEvent(filePath, claim.event, { status: 'unknown', verification: 'failed', errorCode: 'network_error' }, claim.events); } catch { /* best effort */ }
    return failure('email', input.idempotencyKey, 503, 'delivery_unknown', `Email delivery is unknown after ${message}; reconcile before retrying.`);
  }
  const payload = await responseJson(response);
  if (!response.ok) {
    const code = typeof payload.name === 'string' ? payload.name : `http_${response.status}`;
    try { finishEvent(filePath, claim.event, { status: 'failed', httpStatus: response.status, verification: 'failed', errorCode: code }, claim.events); } catch { /* best effort */ }
    return failure('email', input.idempotencyKey, response.status === 429 ? 429 : 502, 'email_provider_rejected', `Resend rejected the email request (HTTP ${response.status}).`);
  }
  const providerMessageId = typeof payload.id === 'string' ? payload.id : null;
  const verification = options.verificationMode === 'contract' ? 'contract_test' : 'live';
  try {
    finishEvent(filePath, claim.event, { status: 'sent', providerMessageId, httpStatus: response.status, verification }, claim.events);
  } catch (error) {
    return failure('email', input.idempotencyKey, 503, 'delivery_unknown', `Resend accepted the email but the event could not be persisted; reconcile before retrying: ${safeError(error instanceof Error ? error.message : 'unknown error')}`);
  }
  return { ok: true, statusCode: 200, channel: 'email', idempotencyKey: input.idempotencyKey, provider: 'resend', providerMessageId: providerMessageId || undefined, verification, duplicate: false };
}

export async function sendEmail(input: EmailInput, options: MessagingAdapterOptions = {}): Promise<MessagingResult> {
  const lockName = `messaging-email-${hash(eventPath(options)).slice(0, 16)}`;
  try {
    return await withFileLock(lockName, () => sendEmailLocked(input, options), { timeoutMs: 20_000, ttlMs: 30_000 });
  } catch (error) {
    return failure('email', input.idempotencyKey, 503, 'event_store_unavailable', safeError(error instanceof Error ? error.message : 'Messaging lock unavailable'));
  }
}

export function messagingConfigurationStatus(env: NodeJS.ProcessEnv = process.env): {
  sms: { configured: boolean; provider: 'twilio' | null; liveVerified: boolean };
  email: { configured: boolean; provider: 'resend' | null; liveVerified: boolean };
} {
  return {
    sms: { configured: Boolean(env.TWILIO_ACCOUNT_SID?.trim() && env.TWILIO_AUTH_TOKEN?.trim() && env.TWILIO_FROM_NUMBER?.trim()), provider: env.TWILIO_ACCOUNT_SID ? 'twilio' : null, liveVerified: false },
    email: { configured: Boolean(env.RESEND_API_KEY?.trim() && env.EMAIL_FROM?.trim()), provider: env.RESEND_API_KEY ? 'resend' : null, liveVerified: false },
  };
}

export function listMessagingEvents(filePath = defaultEventPath()): MessagingEvent[] {
  return readEvents(filePath).map((event) => ({ ...event }));
}
