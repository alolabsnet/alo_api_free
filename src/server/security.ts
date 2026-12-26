import crypto from 'node:crypto';
import net from 'node:net';
import type { ProviderType } from './types.ts';

// Encryption key derived from environment or ephemeral CSPRNG per server boot
let ephemeralEncryptionKey: Buffer | null = null;
let ephemeralKeyWarningLogged = false;

function getEncryptionKey(): Buffer {
  const configured = process.env.PROVIDER_CREDENTIAL_ENCRYPTION_KEY?.trim();
  if (configured && configured.length >= 16) {
    // Support 64-char hex or arbitrary passphrase via SHA-256
    if (/^[0-9a-fA-F]{64}$/.test(configured)) {
      return Buffer.from(configured, 'hex');
    }
    return crypto.createHash('sha256').update(configured).digest();
  }
  if (!ephemeralEncryptionKey) {
    ephemeralEncryptionKey = crypto.randomBytes(32);
    if (!ephemeralKeyWarningLogged) {
      ephemeralKeyWarningLogged = true;
      console.warn(
        '[ALO Security] PROVIDER_CREDENTIAL_ENCRYPTION_KEY is not set. Using ephemeral in-memory AES-256-GCM key for this process lifetime.'
      );
    }
  }
  return ephemeralEncryptionKey;
}

export function encryptCredential(plaintext: string): {
  ciphertext: string;
  iv: string;
  authTag: string;
  keyFingerprint: string;
} {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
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
}): string | null {
  try {
    const key = getEncryptionKey();
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      key,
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
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return timingSafeEqualHex(derived, storedHash);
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
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]');
}

// SSRF Protection for provider base URLs
const BLOCKED_METADATA_HOSTS = new Set([
  '169.254.169.254',
  'metadata.google.internal',
  'metadata.goog',
]);

function isPrivateOrLoopbackIp(host: string): boolean {
  const lower = host.toLowerCase();
  if (lower === 'localhost' || lower === '::1' || lower === '0.0.0.0') return true;
  if (net.isIPv4(lower)) {
    const parts = lower.split('.').map(Number);
    if (parts[0] === 127) return true;
    if (parts[0] === 10) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 0) return true;
  }
  if (net.isIPv6(lower)) {
    if (lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80')) return true;
  }
  return false;
}

const ALLOWED_EXTERNAL_PROVIDER_HOSTS: Record<string, string[]> = {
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

export function checkRateLimit(keyId: string, limitRpm: number): {
  allowed: boolean;
  remaining: number;
  resetSeconds: number;
} {
  const now = Date.now();
  const windowStart = now - 60_000;
  const timestamps = (rpmBuckets.get(keyId) || []).filter((ts) => ts > windowStart);
  if (timestamps.length >= limitRpm) {
    const oldest = timestamps[0] || now;
    const resetSeconds = Math.max(1, Math.ceil((oldest + 60_000 - now) / 1000));
    rpmBuckets.set(keyId, timestamps);
    return { allowed: false, remaining: 0, resetSeconds };
  }
  timestamps.push(now);
  rpmBuckets.set(keyId, timestamps);
  return { allowed: true, remaining: Math.max(0, limitRpm - timestamps.length), resetSeconds: 60 };
}
