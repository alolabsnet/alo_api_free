import crypto from 'node:crypto';
import net from 'node:net';
import { lookup } from 'node:dns/promises';
import type { ProviderType } from './types.ts';

// Encryption key derived from environment or ephemeral CSPRNG per server boot
let ephemeralEncryptionKey: Buffer | null = null;
let ephemeralKeyWarningLogged = false;

export function isProduction(): boolean {
  return process.env.NODE_ENV === 'production';
}

/** True when a usable PROVIDER_CREDENTIAL_ENCRYPTION_KEY is configured. */
/**
 * Canonical secret: PROVIDER_CREDENTIAL_ENCRYPTION_KEY. The operator CLI
 * (./alo-gateway setup, ./alo-api setup) historically writes
 * ALO_GATEWAY_SECRET into .env; accepting it as a fallback alias prevents a
 * freshly set-up production host from refusing to boot. The canonical name
 * wins when both are set.
 */
export function configuredEncryptionSecret(): string {
  const primary = process.env.PROVIDER_CREDENTIAL_ENCRYPTION_KEY?.trim();
  if (primary && primary.length >= 16) return primary;
  const alias = process.env.ALO_GATEWAY_SECRET?.trim();
  if (alias && alias.length >= 16) return alias;
  return '';
}

export function hasConfiguredEncryptionKey(): boolean {
  return configuredEncryptionSecret().length >= 16;
}

/**
 * Fail-fast startup guard for production: without a stable encryption key,
 * every stored provider/OAuth credential becomes undecryptable after the
 * first restart. Refuse to boot rather than silently degrading.
 */
export function assertEncryptionKeyConfiguredForProduction(): void {
  if (!isProduction()) return;
  if (!hasConfiguredEncryptionKey()) {
    throw new Error(
      'PROVIDER_CREDENTIAL_ENCRYPTION_KEY is required in production (NODE_ENV=production). ' +
        'Set a long random secret (>=16 chars, 64-char hex recommended) so encrypted credentials survive restarts.'
    );
  }
}

export function parseEncryptionKey(value: string): Buffer {
  const v = value.trim();
  if (/^[0-9a-fA-F]{64}$/.test(v)) return Buffer.from(v, 'hex');
  return crypto.createHash('sha256').update(v).digest();
}

function getEncryptionKey(): Buffer {
  const configured = configuredEncryptionSecret();
  if (configured) {
    // Support 64-char hex or arbitrary passphrase via SHA-256
    return parseEncryptionKey(configured);
  }
  if (isProduction()) {
    // Never fall back to an ephemeral key in production: credentials
    // encrypted now would be unreadable after the next restart.
    throw new Error(
      'PROVIDER_CREDENTIAL_ENCRYPTION_KEY is not set or too short. Refusing to encrypt/decrypt credentials with an ephemeral key in production.'
    );
  }
  if (!ephemeralEncryptionKey) {
    ephemeralEncryptionKey = crypto.randomBytes(32);
    if (!ephemeralKeyWarningLogged) {
      ephemeralKeyWarningLogged = true;
      console.warn(
        '[ALO Security] PROVIDER_CREDENTIAL_ENCRYPTION_KEY is not set. Using ephemeral in-memory AES-256-GCM key for this process lifetime. ' +
          'Stored credentials will NOT survive a restart. Set the key before storing any credential.'
      );
    }
  }
  return ephemeralEncryptionKey;
}

export function encryptCredential(plaintext: string, key?: Buffer): {
  ciphertext: string;
  iv: string;
  authTag: string;
  keyFingerprint: string;
} {
  const encryptionKey = key ?? getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  const keyFingerprint = crypto.createHash('sha256').update(plaintext).digest('hex').slice(0, 12);
  return {
    ciphertext: encrypted.toString('base64'),
    iv: iv.toString('base64'),
    authTag: authTag.toString('base64'),
    keyFingerprint,
  };
}

export function decryptCredential(record: {
  ciphertext: string;
  iv: string;
  authTag: string;
}, key?: Buffer): string | null {
  try {
    const decryptionKey = key ?? getEncryptionKey();
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      decryptionKey,
      Buffer.from(record.iv, 'base64')
    );
    decipher.setAuthTag(Buffer.from(record.authTag, 'base64'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(record.ciphertext, 'base64')),
      decipher.final(),
    ]);
    return decrypted.toString('utf8');
  } catch {
    return null;
  }
}

export function generateAloApiKey(): {
  rawKey: string;
  prefix: string;
  keyHash: string;
} {
  const secret = crypto.randomBytes(24).toString('base64url');
  const rawKey = `sk-alo-ai-${secret}`;
  const prefix = `${rawKey.slice(0, 14)}...${rawKey.slice(-4)}`;
  const keyHash = hashApiKey(rawKey);
  return { rawKey, prefix, keyHash };
}

export function hashApiKey(rawKey: string): string {
  return crypto.createHash('sha256').update(rawKey).digest('hex');
}

export function timingSafeEqualHex(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
  } catch {
    return false;
  }
}

export function hashPassword(password: string, existingSalt?: string): { hash: string; salt: string } {
  const salt = existingSalt || crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { hash, salt };
}

export function verifyPassword(password: string, storedHash: string, salt: string): boolean {
  try {
    const derived = crypto.scryptSync(password, salt, 64).toString('hex');
    return timingSafeEqualHex(derived, storedHash);
  } catch {
    return false;
  }
}

// Fixed dummy salt/hash so login endpoints can burn the same scrypt time
// whether or not the account exists (removes the user-enumeration timing oracle).
const DUMMY_SALT = '00000000000000000000000000000000';
const DUMMY_HASH = crypto.scryptSync('dummy-password-for-timing-parity', DUMMY_SALT, 64).toString('hex');

export function performDummyPasswordVerify(password: string): void {
  try {
    const derived = crypto.scryptSync(password || 'x', DUMMY_SALT, 64).toString('hex');
    timingSafeEqualHex(derived, DUMMY_HASH);
  } catch {
    // timing parity only; result intentionally discarded
  }
}

// In-memory admin session store (Bearer tokens only; never stored in localStorage)
interface AdminSession {
  tokenHash: string;
  actor: string;
  createdAt: number;
  expiresAt: number;
}

const adminSessions = new Map<string, AdminSession>();
const SESSION_TTL_MS = 1000 * 60 * 60 * 12; // 12 hours

export function createAdminSession(actor: string): { token: string; expiresAt: string } {
  const token = `alo_sess_${crypto.randomBytes(32).toString('base64url')}`;
  const tokenHash = hashApiKey(token);
  const now = Date.now();
  const expiresAt = now + SESSION_TTL_MS;
  adminSessions.set(tokenHash, { tokenHash, actor, createdAt: now, expiresAt });
  // Opportunistic cleanup
  for (const [k, s] of adminSessions.entries()) {
    if (s.expiresAt < now) adminSessions.delete(k);
  }
  return { token, expiresAt: new Date(expiresAt).toISOString() };
}

export function verifyAdminSession(token: string | null | undefined): AdminSession | null {
  if (!token) return null;
  const tokenHash = hashApiKey(token);
  const session = adminSessions.get(tokenHash);
  if (!session) return null;
  if (session.expiresAt < Date.now()) {
    adminSessions.delete(tokenHash);
    return null;
  }
  return session;
}

export function revokeAdminSession(token: string | null | undefined): void {
  if (!token) return;
  adminSessions.delete(hashApiKey(token));
}

// Isolated in-memory member session store for Ecosystem Hub free accounts
// Member tokens use a distinct prefix and separate Map so they can never access /admin/* routes.
interface UserSession {
  tokenHash: string;
  accountId: string;
  email: string;
  createdAt: number;
  expiresAt: number;
}

const userSessions = new Map<string, UserSession>();
const USER_SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days

export function createUserSession(accountId: string, email: string): { token: string; expiresAt: string } {
  const token = `alo_user_${crypto.randomBytes(32).toString('base64url')}`;
  const tokenHash = hashApiKey(token);
  const now = Date.now();
  const expiresAt = now + USER_SESSION_TTL_MS;
  userSessions.set(tokenHash, { tokenHash, accountId, email, createdAt: now, expiresAt });
  for (const [k, s] of userSessions.entries()) {
    if (s.expiresAt < now) userSessions.delete(k);
  }
  return { token, expiresAt: new Date(expiresAt).toISOString() };
}

export function verifyUserSession(token: string | null | undefined): UserSession | null {
  if (!token || !token.startsWith('alo_user_')) return null;
  const tokenHash = hashApiKey(token);
  const session = userSessions.get(tokenHash);
  if (!session) return null;
  if (session.expiresAt < Date.now()) {
    userSessions.delete(tokenHash);
    return null;
  }
  return session;
}

export function revokeUserSession(token: string | null | undefined): void {
  if (!token) return;
  userSessions.delete(hashApiKey(token));
}

// Redact any API-key-like substrings from logs or error messages
export function sanitizeLogMessage(message: string): string {
  return message
    .replace(/sk-alo-ai-[A-Za-z0-9_-]{8,}/g, 'sk-alo-ai-[REDACTED]')
    .replace(/sk-[A-Za-z0-9_-]{16,}/g, 'sk-[REDACTED]')
    .replace(/AIza[A-Za-z0-9_-]{20,}/g, 'AIza[REDACTED]')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .replace(/((?:x-api-key|api[_-]?key|access[_-]?token|refresh[_-]?token|password)\s*[:=]\s*)[^\s"',}]+/gi, '$1[REDACTED]');
}

// SSRF Protection for provider base URLs
const BLOCKED_METADATA_HOSTS = new Set([
  '169.254.169.254',
  'metadata.google.internal',
  'metadata.goog',
]);

export function isPrivateOrLoopbackIp(host: string): boolean {
  const lower = host.toLowerCase().replace(/^\[|\]$/g, '');
  if (lower === 'localhost' || lower.endsWith('.localhost') || lower === '::1' || lower === '::' || lower === '0.0.0.0') return true;
  // IPv4-mapped IPv6, e.g. ::ffff:127.0.0.1
  const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  const ipv4 = mapped ? mapped[1] : lower;
  if (net.isIPv4(ipv4)) {
    const parts = ipv4.split('.').map(Number);
    if (parts[0] === 127) return true; // loopback 127.0.0.0/8
    if (parts[0] === 10) return true; // private 10.0.0.0/8
    if (parts[0] === 169 && parts[1] === 254) return true; // link-local + cloud metadata
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true; // private 172.16.0.0/12
    if (parts[0] === 192 && parts[1] === 168) return true; // private 192.168.0.0/16
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true; // CGNAT 100.64.0.0/10
    if (parts[0] === 198 && (parts[1] === 18 || parts[1] === 19)) return true; // benchmarking 198.18.0.0/15
    if (parts[0] === 0) return true; // "this network" 0.0.0.0/8
    return false;
  }
  if (net.isIPv6(lower)) {
    if (
      lower.startsWith('fc') ||
      lower.startsWith('fd') ||
      lower.startsWith('fe8') ||
      lower.startsWith('fe9') ||
      lower.startsWith('fea') ||
      lower.startsWith('feb')
    ) {
      return true; // unique-local fc00::/7 and link-local fe80::/10
    }
  }
  return false;
}

const ALLOWED_EXTERNAL_PROVIDER_HOSTS: Record<string, string[]> = {
  elevenlabs: ['api.elevenlabs.io'],
  tavily: ['api.tavily.com'],
  gemini: ['generativelanguage.googleapis.com'],
  openrouter: ['openrouter.ai'],
  anthropic: ['api.anthropic.com'],
  openai: [
    'api.openai.com',
    'api.groq.com',
    'api.cerebras.ai',
    'models.inference.ai.azure.com',
    'api.mistral.ai',
    'api.cohere.ai',
    'integrate.api.nvidia.com',
    'router.huggingface.co',
    'api.sambanova.ai',
    'api.siliconflow.cn',
    'llm.chutes.ai',
    'api.cloudflare.com',
    'router.requesty.ai',
    'glama.ai',
    'api.together.xyz',
    'api.fireworks.ai',
    'api.deepinfra.com',
    'api.deepseek.com',
    'api.x.ai',
    'api.perplexity.ai',
    'open.bigmodel.cn',
    'api.moonshot.ai',
    'api.minimax.io',
    'dashscope-intl.aliyuncs.com',
    'gen.pollinations.ai',
    'api.llm7.io',
    'api-inference.modelscope.cn',
    'api.kilo.ai',
    'api.scaleway.ai',
    'api.unorouter.com',
    'api.novita.ai',
    'api.tokenfactory.nebius.com',
    'api.electronhub.ai',
    'api.inferbase.ai',
    'oai.aihorde.net',
    'api.jamaibase.com',
    'api.aclide.com',
    'api.waterfall.ai',
    'api.tokenreply.com',
    'api.agnes.ai',
    'api.moondream.ai',
    'api.opentyphoon.ai',
    'api.plugsky.com',
    'api.hyperbolic.xyz',
    'api.kluster.ai',
    'api.publicai.co',
    'api.aimlapi.com',
    'opencode.ai',
  ],
};

export function validateProviderBaseUrl(
  rawUrl: string,
  providerType: ProviderType,
  options?: { isLocal?: boolean; allowCustomHost?: boolean }
): { valid: boolean; normalizedUrl?: string; reason?: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { valid: false, reason: 'Invalid URL format.' };
  }

  if (parsed.username || parsed.password) {
    return { valid: false, reason: 'URLs with embedded credentials are not allowed.' };
  }

  if (BLOCKED_METADATA_HOSTS.has(parsed.hostname.toLowerCase())) {
    return { valid: false, reason: 'Cloud metadata addresses are blocked for security.' };
  }

  const isLocalEngine = providerType === 'ollama' || providerType === 'vllm' || Boolean(options?.isLocal);
  if (isLocalEngine) {
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { valid: false, reason: 'Local inference engines must use http or https.' };
    }
    return { valid: true, normalizedUrl: parsed.toString().replace(/\/+$/, '') };
  }

  // External hosted providers must strictly use HTTPS and cannot target loopback/private networks
  if (parsed.protocol !== 'https:') {
    return { valid: false, reason: 'External hosted providers must use HTTPS.' };
  }

  if (isPrivateOrLoopbackIp(parsed.hostname)) {
    return { valid: false, reason: 'Private or loopback addresses are blocked for external providers.' };
  }

  if (!options?.allowCustomHost) {
    const allowlist = ALLOWED_EXTERNAL_PROVIDER_HOSTS[providerType];
    if (allowlist && allowlist.length > 0) {
      const host = parsed.hostname.toLowerCase();
      const matches = allowlist.some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
      if (!matches) {
        return {
          valid: false,
          reason: `Host "${host}" is not on the allowlist for provider type "${providerType}" (${allowlist.join(', ')}).`,
        };
      }
    }
  }

  return { valid: true, normalizedUrl: parsed.toString().replace(/\/+$/, '') };
}

export type DnsLookupFn = (hostname: string) => Promise<string[]>;

const defaultDnsLookup: DnsLookupFn = async (hostname) => {
  const records = await lookup(hostname, { all: true, verbatim: true });
  return records.map((r) => r.address);
};

/**
 * Async companion to validateProviderBaseUrl that also resolves DNS and
 * rejects hostnames pointing at private/loopback/link-local addresses
 * (DNS-rebinding / rebinding-via-custom-host defense). Local engines and
 * literal-IP hosts are exempt from the resolution step. A DNS lookup
 * failure is treated as "connection will fail later", not as SSRF-safe:
 * callers that treat `valid:false` as fatal should surface the reason.
 */
export async function validateProviderBaseUrlResolved(
  rawUrl: string,
  providerType: ProviderType,
  options?: { isLocal?: boolean; allowCustomHost?: boolean; dnsLookup?: DnsLookupFn }
): Promise<{ valid: boolean; normalizedUrl?: string; reason?: string }> {
  const base = validateProviderBaseUrl(rawUrl, providerType, options);
  if (!base.valid || !base.normalizedUrl) return base;

  const isLocalEngine = providerType === 'ollama' || providerType === 'vllm' || Boolean(options?.isLocal);
  if (isLocalEngine) return base;

  let parsed: URL;
  try {
    parsed = new URL(base.normalizedUrl);
  } catch {
    return base;
  }
  const host = parsed.hostname.toLowerCase();
  if (net.isIP(host)) return base; // literal IPs were already range-checked synchronously

  const resolve = options?.dnsLookup ?? defaultDnsLookup;
  try {
    const addresses = await resolve(host);
    for (const addr of addresses) {
      if (isPrivateOrLoopbackIp(addr)) {
        return {
          valid: false,
          reason: `Host "${host}" resolves to a private or loopback address (${addr}).`,
        };
      }
    }
  } catch {
    // DNS errors are not security decisions; the subsequent connection
    // attempt will fail with a network error. Keep the sync verdict.
  }
  return base;
}

export function extractAuthKeyFromHeaders(headers: Record<string, string | string[] | undefined>): {
  rawKey: string | null;
  scheme: 'bearer' | 'x-api-key' | 'none';
} {
  const authHeader = headers['authorization'];
  const authVal = Array.isArray(authHeader) ? authHeader[0] : authHeader;
  if (authVal && /^Bearer\s+/i.test(authVal)) {
    const token = authVal.replace(/^Bearer\s+/i, '').trim();
    if (token) return { rawKey: token, scheme: 'bearer' };
  }

  const xApiKey = headers['x-api-key'];
  const xVal = Array.isArray(xApiKey) ? xApiKey[0] : xApiKey;
  if (xVal && xVal.trim()) {
    return { rawKey: xVal.trim(), scheme: 'x-api-key' };
  }

  return { rawKey: null, scheme: 'none' };
}

export function estimateTokenCount(text: string): number {
  if (!text) return 0;
  return Math.max(1, Math.ceil(text.length / 4));
}

// Per-key sliding window RPM limiter (in-memory operational limiter)
const rpmBuckets = new Map<string, number[]>();
const RPM_BUCKET_CAP = 10_000;

function sweepExpiredRateBuckets(now: number): void {
  for (const [key, stamps] of rpmBuckets.entries()) {
    if (stamps.length === 0 || stamps[stamps.length - 1] <= now - 60_000) {
      rpmBuckets.delete(key);
    }
  }
}

export function checkRateLimit(keyId: string, limitRpm: number): {
  allowed: boolean;
  remaining: number;
  resetSeconds: number;
} {
  const now = Date.now();
  const windowStart = now - 60_000;
  // Bound memory under IP-churn abuse: sweep fully-expired buckets at the cap.
  if (rpmBuckets.size >= RPM_BUCKET_CAP) sweepExpiredRateBuckets(now);
  const timestamps = (rpmBuckets.get(keyId) || []).filter((ts) => ts > windowStart);
  const effectiveLimit = Math.max(1, Math.floor(limitRpm) || 1);
  if (timestamps.length >= effectiveLimit) {
    const oldest = timestamps[0] || now;
    const resetSeconds = Math.max(1, Math.ceil((oldest + 60_000 - now) / 1000));
    rpmBuckets.set(keyId, timestamps);
    return { allowed: false, remaining: 0, resetSeconds };
  }
  timestamps.push(now);
  rpmBuckets.set(keyId, timestamps);
  return { allowed: true, remaining: Math.max(0, effectiveLimit - timestamps.length), resetSeconds: 60 };
}

/** Test/ops helper: number of live rate-limit buckets. */
export function rateLimitBucketCount(): number {
  return rpmBuckets.size;
}
