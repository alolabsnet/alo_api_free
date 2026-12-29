import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { redactSecrets } from './auth.ts';

export const ALLOWED_ROOMS = [
  'room:quota-ops',
  'room:alolabs-code',
  'room:alolabs-design',
] as const;

export type AllowedRoom = (typeof ALLOWED_ROOMS)[number];

export const ALLOWED_COMBOS = [
  'auto',
  'alolabs-free',
  'alo-free-coding',
  'free_first',
  'local_first',
  'round_robin',
  'least_used',
  'priority',
] as const;

export type AllowedCombo = (typeof ALLOWED_COMBOS)[number];

export interface ServiceConfig {
  gatewayUrl: string;
  gatewayApiKey: string;
  utekeUrl: string;
  ollamaUrl?: string;
  redisHost: string;
  redisPort: number;
  defaultModel: string;
  internalAuthToken: string;
  quotaLedgerPath?: string;
  telegramBotToken?: string;
  telegramChatId?: string;
}

export function loadServiceConfig(env: NodeJS.ProcessEnv = process.env): ServiceConfig {
  return {
    gatewayUrl: (env.GATEWAY_URL || 'http://127.0.0.1:3090').replace(/\/+$/, ''),
    gatewayApiKey: (env.GATEWAY_API_KEY || '').trim(),
    utekeUrl: (env.UTEKE_URL || 'http://127.0.0.1:8767').replace(/\/+$/, ''),
    ollamaUrl: (env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434').replace(/\/+$/, ''),
    redisHost: (env.REDIS_HOST || '127.0.0.1').trim(),
    redisPort: Number(env.REDIS_PORT || '6379') || 6379,
    defaultModel: (env.DEFAULT_MODEL || 'alo-free-coding').trim(),
    internalAuthToken: (env.INTERNAL_AUTH_TOKEN || '').trim(),
    quotaLedgerPath: env.QUOTA_LEDGER_PATH?.trim() || undefined,
    telegramBotToken: env.TELEGRAM_BOT_TOKEN?.trim() || undefined,
    telegramChatId: env.TELEGRAM_CHAT_ID?.trim() || undefined,
  };
}

export function assertAllowedCombo(combo: string): AllowedCombo {
  if ((ALLOWED_COMBOS as readonly string[]).includes(combo)) {
    return combo as AllowedCombo;
  }
  throw new Error(`Invalid combo "${combo}". Allowed: ${ALLOWED_COMBOS.join(', ')}`);
}

export function assertAllowedRoom(room: string): AllowedRoom {
  if ((ALLOWED_ROOMS as readonly string[]).includes(room)) {
    return room as AllowedRoom;
  }
  throw new Error(`Invalid room "${room}". Allowed: ${ALLOWED_ROOMS.join(', ')}`);
}

export function validateHttpBase(rawUrl: string): string {
  const u = new URL(rawUrl);
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new Error(`Disallowed URL scheme: ${u.protocol}`);
  }
  return u.toString().replace(/\/+$/, '');
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = 10000,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function pingRedis(host: string, port: number, timeoutMs = 2000): Promise<{
  ok: boolean;
  latencyMs: number;
  message: string;
}> {
  const started = Date.now();
  return await new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;
    const finish = (ok: boolean, message: string) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve({ ok, latencyMs: Date.now() - started, message });
    };

    socket.setTimeout(timeoutMs);
    socket.on('timeout', () => finish(false, 'Redis PING timed out'));
    socket.on('error', (err) => finish(false, redactSecrets(err.message)));
    socket.connect(port, host, () => {
      socket.write('*1\r\n$4\r\nPING\r\n');
    });
    socket.on('data', (chunk) => {
      const reply = chunk.toString('utf8').trim();
      finish(reply.startsWith('+PONG'), reply || 'Empty reply');
    });
  });
}

function encodeResp(args: string[]): string {
  let out = `*${args.length}\r\n`;
  for (const arg of args) {
    out += `$${Buffer.byteLength(arg, 'utf8')}\r\n${arg}\r\n`;
  }
  return out;
}

function sendRedisRaw(
  host: string,
  port: number,
  args: string[],
  timeoutMs = 1500,
): Promise<{ ok: boolean; raw: string; error?: string }> {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;
    let raw = '';
    const finish = (ok: boolean, out: string, error?: string) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve({ ok, raw: out, error });
    };
    socket.setTimeout(timeoutMs);
    socket.on('timeout', () => finish(false, '', 'Redis timeout'));
    socket.on('error', (err) => finish(false, '', redactSecrets(err.message)));
    socket.connect(port, host, () => {
      socket.write(encodeResp(args));
    });
    socket.on('data', (chunk) => {
      raw += chunk.toString('utf8');
      if (raw.includes('\r\n')) {
        // Wait briefly for multi-packet SCAN arrays if trailing CRLF missing
        if (!raw.endsWith('\r\n')) return;
        finish(!raw.startsWith('-'), raw);
      }
    });
  });
}

async function scanRedisCooldownKeys(host: string, port: number): Promise<{
  reachable: boolean;
  keys: string[];
}> {
  const res = await sendRedisRaw(host, port, ['SCAN', '0', 'MATCH', 'alo:gw:cooldown:*', 'COUNT', '50']);
  if (!res.ok) return { reachable: false, keys: [] };
  const matches = res.raw.match(/alo:gw:cooldown:[^\r\n]+/g) || [];
  return { reachable: true, keys: Array.from(new Set(matches)) };
}

async function probeHttpService(url: string, timeoutMs = 2500): Promise<{
  ok: boolean;
  status: number | null;
  latencyMs: number;
  detail: string;
}> {
  const started = Date.now();
  try {
    const safeUrl = validateHttpBase(url);
    const res = await fetchWithTimeout(safeUrl, { method: 'GET' }, timeoutMs);
    return {
      ok: res.ok,
      status: res.status,
      latencyMs: Date.now() - started,
      detail: `HTTP ${res.status}`,
    };
  } catch (err) {
    return {
      ok: false,
      status: null,
      latencyMs: Date.now() - started,
      detail: redactSecrets(err instanceof Error ? err.message : String(err)),
    };
  }
}

export async function checkGatewayHealth(cfg: ServiceConfig) {
  const base = validateHttpBase(cfg.gatewayUrl);
  const started = Date.now();
  let gatewayOk = false;
  let gatewayStatus: number | null = null;
  let gatewayDetail = '';

  for (const pathCandidate of ['/api/health', '/healthz', '/health']) {
    try {
      const res = await fetchWithTimeout(`${base}${pathCandidate}`, { method: 'GET' }, 5000);
      gatewayStatus = res.status;
      if (res.ok) {
        gatewayOk = true;
        gatewayDetail = `${pathCandidate} returned HTTP ${res.status}`;
        break;
      }
      gatewayDetail = `${pathCandidate} returned HTTP ${res.status}`;
    } catch (err) {
      gatewayDetail = redactSecrets(err instanceof Error ? err.message : String(err));
    }
  }

  const ollamaBase = (cfg.ollamaUrl || 'http://127.0.0.1:11434').replace(/\/+$/, '');
  const [redis, ollama, uteke] = await Promise.all([
    pingRedis(cfg.redisHost, cfg.redisPort),
    probeHttpService(`${ollamaBase}/api/tags`, 2000),
    probeHttpService(`${cfg.utekeUrl.replace(/\/+$/, '')}/health`, 2000),
  ]);

  return {
    checkedAt: new Date().toISOString(),
    gateway: {
      ok: gatewayOk,
      status: gatewayStatus,
      latencyMs: Date.now() - started,
      detail: gatewayDetail,
    },
    redis,
    ollama,
    uteke,
  };
}

export async function listGatewayModels(cfg: ServiceConfig) {
  const base = validateHttpBase(cfg.gatewayUrl);
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (cfg.gatewayApiKey) headers.Authorization = `Bearer ${cfg.gatewayApiKey}`;

  const res = await fetchWithTimeout(`${base}/v1/models`, { method: 'GET', headers }, 8000);
  if (!res.ok) {
    throw new Error(`Gateway /v1/models failed with HTTP ${res.status}`);
  }
  const body = (await res.json()) as { data?: Array<{ id?: string }> };
  const models = Array.isArray(body.data) ? body.data : [];
  return {
    count: models.length,
    models: models.slice(0, 100),
    routingHeader:
      res.headers.get('x-omniroute-decision') ||
      res.headers.get('x-alo-request-id') ||
      null,
  };
}

export async function testGatewayCompletion(
  cfg: ServiceConfig,
  prompt = 'Reply with exactly: ALO_OK',
  model?: string,
) {
  const base = validateHttpBase(cfg.gatewayUrl);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (cfg.gatewayApiKey) headers.Authorization = `Bearer ${cfg.gatewayApiKey}`;

  const targetModel = (model || cfg.defaultModel || 'alolabs-free').trim();
  const started = Date.now();
  const res = await fetchWithTimeout(
    `${base}/v1/chat/completions`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: targetModel,
        messages: [{ role: 'user', content: prompt }],
        max_tokens: 64,
        temperature: 0,
        stream: false,
      }),
    },
    20000,
  );
  const latencyMs = Date.now() - started;
  const routingDecision =
    res.headers.get('x-omniroute-decision') ||
    res.headers.get('x-alo-routing-decision') ||
    null;
  const requestId = res.headers.get('x-alo-request-id') || res.headers.get('x-request-id') || null;

  if (!res.ok) {
    const errText = redactSecrets(await res.text().catch(() => '')).slice(0, 300);
    throw new Error(`Completion failed (HTTP ${res.status}): ${errText}`);
  }

  const data = (await res.json()) as {
    model?: string;
    choices?: Array<{ message?: { content?: string } }>;
    usage?: Record<string, unknown>;
  };

  return {
    ok: true,
    requestedModel: targetModel,
    resolvedModel: data.model || targetModel,
    content: data.choices?.[0]?.message?.content ?? '',
    routingDecision,
    requestId,
    usage: data.usage || null,
    latencyMs,
  };
}

export async function memoryRemember(
  cfg: ServiceConfig,
  room: string,
  text: string,
  tags: string[] = [],
) {
  const safeRoom = assertAllowedRoom(room);
  const base = validateHttpBase(cfg.utekeUrl);
  const res = await fetchWithTimeout(
    `${base}/api/memory/remember`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ room: safeRoom, text: redactSecrets(text), tags }),
    },
    8000,
  );
  if (!res.ok) {
    throw new Error(`Uteke remember failed (HTTP ${res.status})`);
  }
  return await res.json();
}

export async function memoryRecall(
  cfg: ServiceConfig,
  room: string,
  query: string,
  limit = 10,
) {
  const safeRoom = assertAllowedRoom(room);
  const base = validateHttpBase(cfg.utekeUrl);
  const res = await fetchWithTimeout(
    `${base}/api/memory/recall`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        room: safeRoom,
        query: redactSecrets(query),
        limit: Math.min(Math.max(1, limit), 50),
      }),
    },
    8000,
  );
  if (!res.ok) {
    throw new Error(`Uteke recall failed (HTTP ${res.status})`);
  }
  return await res.json();
}

export async function sendTelegramAlert(cfg: ServiceConfig, text: string): Promise<boolean> {
  if (!cfg.telegramBotToken || !cfg.telegramChatId) return false;
  const endpoint = `https://api.telegram.org/bot${cfg.telegramBotToken}/sendMessage`;
  const res = await fetchWithTimeout(
    endpoint,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: cfg.telegramChatId,
        text: redactSecrets(text).slice(0, 3500),
      }),
    },
    8000,
  );
  return res.ok;
}

export async function getQuotaStatus(cfg: ServiceConfig) {
  const ledgerPath = path.resolve(
    cfg.quotaLedgerPath || path.join(process.cwd(), 'data', 'quota-ledger.json'),
  );
  const cooldowns = await scanRedisCooldownKeys(cfg.redisHost, cfg.redisPort);

  if (!fs.existsSync(ledgerPath)) {
    return {
      ok: false,
      ledgerFound: false,
      ledgerPath: path.basename(ledgerPath),
      redisCooldowns: cooldowns,
      checkedAt: new Date().toISOString(),
      message: 'Quota ledger file not found on this host.',
    };
  }
  const raw = JSON.parse(fs.readFileSync(ledgerPath, 'utf8')) as {
    accounts?: Array<{
      id?: string;
      providerId?: string;
      accountType?: string;
      status?: string;
      cooldownUntil?: string | null;
    }>;
    buckets?: Array<{
      id?: string;
      providerAccountId?: string;
      resourceType?: string;
      limit?: number | null;
      used?: number;
      remaining?: number | null;
      windowType?: string;
      confidence?: string;
    }>;
    usageEvents?: Array<unknown>;
  };

  const accounts = Array.isArray(raw.accounts) ? raw.accounts : [];
  const buckets = Array.isArray(raw.buckets) ? raw.buckets : [];
  const byStatus: Record<string, number> = {};
  for (const acc of accounts) {
    const st = String(acc.status || 'UNKNOWN');
    byStatus[st] = (byStatus[st] || 0) + 1;
  }

  return {
    ok: true,
    ledgerFound: true,
    checkedAt: new Date().toISOString(),
    accountsTotal: accounts.length,
    accountsByStatus: byStatus,
    bucketsTotal: buckets.length,
    usageEventsCount: Array.isArray(raw.usageEvents) ? raw.usageEvents.length : 0,
    redisCooldowns: cooldowns,
    buckets: buckets.slice(0, 40).map((b) => ({
      id: b.id,
      providerAccountId: b.providerAccountId,
      resourceType: b.resourceType,
      limit: b.limit ?? null,
      used: b.used ?? 0,
      remaining: b.remaining ?? null,
      windowType: b.windowType,
      confidence: b.confidence,
    })),
  };
}

export async function switchGatewayCombo(cfg: ServiceConfig, combo: string) {
  const safeCombo = assertAllowedCombo(combo);
  const res = await sendRedisRaw(cfg.redisHost, cfg.redisPort, ['SET', 'alo:gw:combo:active', safeCombo]);
  return {
    ok: res.ok,
    activeCombo: safeCombo,
    redisKey: 'alo:gw:combo:active',
    backend: res.ok ? 'redis' : 'unavailable',
    detail: res.ok
      ? `Active combo persisted to Redis (${cfg.redisHost}:${cfg.redisPort}).`
      : `Redis unreachable (${res.error || 'offline'}). Start Redis or configure REDIS_HOST/REDIS_PORT.`,
    switchedAt: new Date().toISOString(),
  };
}

export async function ragIngest(
  cfg: ServiceConfig,
  room: string,
  title: string,
  content: string,
  tags: string[] = [],
) {
  const safeRoom = assertAllowedRoom(room);
  const safeTitle = redactSecrets(title).trim();
  const safeContent = redactSecrets(content);
  if (!safeTitle || !safeContent.trim()) {
    throw new Error('title and content cannot be empty');
  }
  const base = validateHttpBase(cfg.gatewayUrl);
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (cfg.gatewayApiKey) headers.Authorization = `Bearer ${cfg.gatewayApiKey}`;

  const res = await fetchWithTimeout(
    `${base}/v1/rag/ingest`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({ room: safeRoom, title: safeTitle, content: safeContent, tags }),
    },
    15000,
  );
  if (!res.ok) {
    const detail = redactSecrets(await res.text().catch(() => '')).slice(0, 240);
    throw new Error(`RAG ingest failed (HTTP ${res.status}): ${detail}`);
  }
  return await res.json();
}

export async function ragQuery(
  cfg: ServiceConfig,
  query: string,
  room?: string,
  topK = 5,
) {
  const q = redactSecrets(query).trim();
  if (!q) throw new Error('query cannot be empty');
  const safeRoom = room ? assertAllowedRoom(room) : undefined;
  const base = validateHttpBase(cfg.gatewayUrl);
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (cfg.gatewayApiKey) headers.Authorization = `Bearer ${cfg.gatewayApiKey}`;

  const res = await fetchWithTimeout(
    `${base}/v1/rag/query`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({
        query: q,
        ...(safeRoom ? { room: safeRoom } : {}),
        topK: Math.min(Math.max(1, topK), 20),
      }),
    },
    12000,
  );
  if (!res.ok) {
    const detail = redactSecrets(await res.text().catch(() => '')).slice(0, 240);
    throw new Error(`RAG query failed (HTTP ${res.status}): ${detail}`);
  }
  return await res.json();
}

function getPm2GatewaySummary(): {
  available: boolean;
  gateway: {
    name: string;
    status: string;
    restarts: number;
    memoryBytes: number;
    cpuPercent: number;
    uptimeMs: number | null;
  } | null;
  detail: string;
} {
  try {
    const raw = execFileSync('pm2', ['jlist'], {
      encoding: 'utf8',
      timeout: 3000,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const list = JSON.parse(raw) as Array<{
      name?: string;
      pm2_env?: { status?: string; restart_time?: number; pm_uptime?: number };
      monit?: { memory?: number; cpu?: number };
    }>;
    const target = Array.isArray(list) ? list.find((p) => p.name === 'alo-api-gateway') : undefined;
    if (!target) {
      return { available: true, gateway: null, detail: 'alo-api-gateway not found in pm2 jlist' };
    }
    const startedAt = typeof target.pm2_env?.pm_uptime === 'number' ? target.pm2_env.pm_uptime : null;
    return {
      available: true,
      gateway: {
        name: 'alo-api-gateway',
        status: String(target.pm2_env?.status || 'unknown'),
        restarts: Number(target.pm2_env?.restart_time || 0),
        memoryBytes: Number(target.monit?.memory || 0),
        cpuPercent: Number(target.monit?.cpu || 0),
        uptimeMs: startedAt ? Math.max(0, Date.now() - startedAt) : null,
      },
      detail: 'ok',
    };
  } catch {
    return { available: false, gateway: null, detail: 'pm2 unavailable on this host' };
  }
}

/**
 * Strictly read-only status snapshot using fixed command arrays (no shell interpolation).
 */
export function getWorkspaceStatus() {
  let gitStatus: string;
  try {
    gitStatus = execFileSync('git', ['status', '--short'], {
      encoding: 'utf8',
      timeout: 3000,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim() || 'clean';
  } catch {
    gitStatus = 'git repository unavailable';
  }

  let containers: string;
  try {
    containers = execFileSync(
      'docker',
      ['ps', '--format', '{{.Names}}\t{{.Status}}'],
      { encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'] },
    ).trim() || 'none running';
  } catch {
    containers = 'docker daemon unavailable on this host';
  }

  const pm2 = getPm2GatewaySummary();

  return {
    nodeVersion: process.version,
    uptimeSec: Math.round(process.uptime()),
    gitStatus,
    containers,
    pm2,
    checkedAt: new Date().toISOString(),
  };
}
