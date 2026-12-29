/**
 * Zero-dependency Redis RESP TCP client strictly namespaced under `alo:gw:`.
 * Designed to share an existing host Redis (e.g. 127.0.0.1:6379) without
 * colliding with other PM2 applications. Gracefully falls back to an
 * in-memory TTL store when Redis is unreachable (e.g. standalone preview).
 */
import net from 'node:net';

export const REDIS_PREFIX = 'alo:gw:';

export interface RedisConfig {
  host: string;
  port: number;
  password?: string;
  timeoutMs?: number;
}

export function parseRedisConfig(env: NodeJS.ProcessEnv = process.env): RedisConfig {
  const urlRaw = (env.REDIS_URL || '').trim();
  if (urlRaw) {
    try {
      const parsed = new URL(urlRaw);
      if (parsed.protocol === 'redis:' || parsed.protocol === 'rediss:') {
        return {
          host: parsed.hostname || '127.0.0.1',
          port: Number(parsed.port || '6379') || 6379,
          password: parsed.password ? decodeURIComponent(parsed.password) : undefined,
          timeoutMs: 1500,
        };
      }
    } catch {
      // fall through to host/port env vars
    }
  }
  return {
    host: (env.REDIS_HOST || '127.0.0.1').trim(),
    port: Number(env.REDIS_PORT || '6379') || 6379,
    password: env.REDIS_PASSWORD?.trim() || undefined,
    timeoutMs: 1500,
  };
}

export function namespaceKey(key: string): string {
  const cleaned = key.trim().replace(/^alo:gw:/, '');
  return `${REDIS_PREFIX}${cleaned}`;
}

function encodeResp(args: string[]): string {
  let out = `*${args.length}\r\n`;
  for (const arg of args) {
    out += `$${Buffer.byteLength(arg, 'utf8')}\r\n${arg}\r\n`;
  }
  return out;
}

function parseRespReply(buf: Buffer): { ok: boolean; value: string | null } {
  if (buf.length === 0) return { ok: false, value: null };
  const first = String.fromCharCode(buf[0]);
  const lineEnd = buf.indexOf('\r\n');
  if (lineEnd < 0) return { ok: false, value: null };
  if (first === '+') return { ok: true, value: buf.subarray(1, lineEnd).toString('utf8') };
  if (first === ':') return { ok: true, value: buf.subarray(1, lineEnd).toString('utf8') };
  if (buf.subarray(0, 3).toString('utf8') === '$-1') return { ok: true, value: null };
  if (first === '$') {
    const len = Number(buf.subarray(1, lineEnd).toString('utf8'));
    if (!Number.isFinite(len) || len < 0) return { ok: true, value: null };
    return { ok: true, value: buf.subarray(lineEnd + 2, lineEnd + 2 + len).toString('utf8') };
  }
  return { ok: false, value: buf.subarray(0, lineEnd).toString('utf8') };
}

function isCompleteRespReply(buf: Buffer): boolean {
  if (buf.length === 0) return false;
  const lineEnd = buf.indexOf('\r\n');
  if (lineEnd < 0) return false;
  if (buf[0] === 36 /* '$' */ && buf.subarray(0, 3).toString('utf8') !== '$-1') {
    const len = Number(buf.subarray(1, lineEnd).toString('utf8'));
    if (!Number.isFinite(len) || len < 0) return true;
    return buf.length >= lineEnd + 2 + len + 2;
  }
  return true;
}

export async function execRedisCommand(
  args: string[],
  cfg: RedisConfig = parseRedisConfig(),
): Promise<{ ok: boolean; value: string | null; error?: string }> {
  const timeoutMs = cfg.timeoutMs ?? 1500;
  return await new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;
    let buf = Buffer.alloc(0);
    const finish = (res: { ok: boolean; value: string | null; error?: string }) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(res);
    };

    socket.setTimeout(timeoutMs);
    socket.on('timeout', () => finish({ ok: false, value: null, error: 'Redis timeout' }));
    socket.on('error', (err) => finish({ ok: false, value: null, error: err.message }));
    socket.connect(cfg.port, cfg.host, () => {
      const pipeline = cfg.password
        ? `${encodeResp(['AUTH', cfg.password])}${encodeResp(args)}`
        : encodeResp(args);
      socket.write(pipeline);
    });
    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      if (cfg.password) {
        const firstEnd = buf.indexOf('\r\n');
        if (firstEnd < 0) return;
        const authLine = buf.subarray(0, firstEnd).toString('utf8');
        if (!authLine.startsWith('+OK')) {
          finish({ ok: false, value: null, error: 'Redis AUTH rejected' });
          return;
        }
        const rest = buf.subarray(firstEnd + 2);
        if (!isCompleteRespReply(rest)) return;
        finish(parseRespReply(rest));
        return;
      }
      if (isCompleteRespReply(buf)) {
        finish(parseRespReply(buf));
      }
    });
  });
}

interface MemoryEntry {
  value: string;
  expiresAt: number;
}

export class AloRedisStore {
  private readonly cfg: RedisConfig;
  private readonly fallback = new Map<string, MemoryEntry>();

  constructor(cfg: RedisConfig = parseRedisConfig()) {
    this.cfg = cfg;
  }

  async ping(): Promise<{ backend: 'redis' | 'memory_fallback'; ok: boolean; latencyMs: number }> {
    const started = Date.now();
    const res = await execRedisCommand(['PING'], this.cfg);
    if (res.ok && res.value === 'PONG') {
      return { backend: 'redis', ok: true, latencyMs: Date.now() - started };
    }
    return { backend: 'memory_fallback', ok: false, latencyMs: Date.now() - started };
  }

  async setCooldown(scopeKey: string, ttlSeconds: number, reason: string): Promise<'redis' | 'memory_fallback'> {
    const fullKey = namespaceKey(`cooldown:${scopeKey}`);
    const ttl = Math.max(1, Math.min(86_400, Math.round(ttlSeconds)));
    const payload = JSON.stringify({
      reason: reason.slice(0, 240),
      until: new Date(Date.now() + ttl * 1000).toISOString(),
    });
    const res = await execRedisCommand(['SETEX', fullKey, String(ttl), payload], this.cfg);
    if (res.ok) return 'redis';
    this.fallback.set(fullKey, { value: payload, expiresAt: Date.now() + ttl * 1000 });
    return 'memory_fallback';
  }

  async getCooldown(scopeKey: string): Promise<{ active: boolean; backend: 'redis' | 'memory_fallback'; detail: string | null }> {
    const fullKey = namespaceKey(`cooldown:${scopeKey}`);
    const res = await execRedisCommand(['GET', fullKey], this.cfg);
    if (res.ok) {
      return { active: res.value !== null, backend: 'redis', detail: res.value };
    }
    const local = this.fallback.get(fullKey);
    if (!local || local.expiresAt <= Date.now()) {
      if (local) this.fallback.delete(fullKey);
      return { active: false, backend: 'memory_fallback', detail: null };
    }
    return { active: true, backend: 'memory_fallback', detail: local.value };
  }

  async setCached(cacheKey: string, value: string, ttlSeconds: number): Promise<'redis' | 'memory_fallback'> {
    const fullKey = namespaceKey(`cache:${cacheKey}`);
    const ttl = Math.max(1, Math.min(3600, Math.round(ttlSeconds)));
    const res = await execRedisCommand(['SETEX', fullKey, String(ttl), value], this.cfg);
    if (res.ok) return 'redis';
    this.fallback.set(fullKey, { value, expiresAt: Date.now() + ttl * 1000 });
    return 'memory_fallback';
  }

  async getCached(cacheKey: string): Promise<string | null> {
    const fullKey = namespaceKey(`cache:${cacheKey}`);
    const res = await execRedisCommand(['GET', fullKey], this.cfg);
    if (res.ok) return res.value;
    const local = this.fallback.get(fullKey);
    if (!local || local.expiresAt <= Date.now()) {
      if (local) this.fallback.delete(fullKey);
      return null;
    }
    return local.value;
  }

  async incrementRateLimit(bucketKey: string, windowSeconds: number): Promise<{ count: number; backend: 'redis' | 'memory_fallback' }> {
    const fullKey = namespaceKey(`ratelimit:${bucketKey}`);
    const ttl = Math.max(1, Math.round(windowSeconds));
    const res = await execRedisCommand(['INCR', fullKey], this.cfg);
    if (res.ok && res.value !== null) {
      const count = Number(res.value);
      if (count === 1) {
        await execRedisCommand(['EXPIRE', fullKey, String(ttl)], this.cfg);
      }
      return { count, backend: 'redis' };
    }
    const now = Date.now();
    const cur = this.fallback.get(fullKey);
    if (!cur || cur.expiresAt <= now) {
      this.fallback.set(fullKey, { value: '1', expiresAt: now + ttl * 1000 });
      return { count: 1, backend: 'memory_fallback' };
    }
    const next = Number(cur.value) + 1;
    this.fallback.set(fullKey, { value: String(next), expiresAt: cur.expiresAt });
    return { count: next, backend: 'memory_fallback' };
  }

  async setActiveCombo(combo: string): Promise<'redis' | 'memory_fallback'> {
    const fullKey = namespaceKey('combo:active');
    const cleaned = combo.trim().slice(0, 80);
    const res = await execRedisCommand(['SET', fullKey, cleaned], this.cfg);
    if (res.ok) return 'redis';
    this.fallback.set(fullKey, { value: cleaned, expiresAt: Date.now() + 86_400_000 });
    return 'memory_fallback';
  }

  async getActiveCombo(): Promise<{ combo: string | null; backend: 'redis' | 'memory_fallback' }> {
    const fullKey = namespaceKey('combo:active');
    const res = await execRedisCommand(['GET', fullKey], this.cfg);
    if (res.ok) return { combo: res.value, backend: 'redis' };
    const local = this.fallback.get(fullKey);
    if (!local || local.expiresAt <= Date.now()) {
      if (local) this.fallback.delete(fullKey);
      return { combo: null, backend: 'memory_fallback' };
    }
    return { combo: local.value, backend: 'memory_fallback' };
  }

  listFallbackCooldowns(): Array<{ key: string; detail: string }> {
    const now = Date.now();
    const out: Array<{ key: string; detail: string }> = [];
    const prefix = `${REDIS_PREFIX}cooldown:`;
    for (const [key, entry] of this.fallback.entries()) {
      if (!key.startsWith(prefix)) continue;
      if (entry.expiresAt <= now) {
        this.fallback.delete(key);
        continue;
      }
      out.push({ key, detail: entry.value });
    }
    return out;
  }
}

export const sharedRedisStore = new AloRedisStore();
