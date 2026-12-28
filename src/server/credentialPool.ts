import crypto from 'node:crypto';
import type {
  CredentialPoolEntry,
  EncryptedBlob,
  GatewayDatabaseState,
  QuotaState,
  RotationDecisionTrace,
  RotationEventRecord,
  RotationStrategy,
} from './types.ts';
import { encryptCredential, decryptCredential, sanitizeLogMessage } from './security.ts';
import { fetchWithTimeout } from './httpClient.ts';

// Single-flight refresh lock preventing concurrent workers from refreshing the same credential
const refreshLocks = new Map<string, Promise<{ refreshed: boolean; state: QuotaState; message: string }>>();

// Round-robin cursor per provider/pool
const roundRobinCursors = new Map<string, number>();

export function encryptToBlob(plaintext: string, key?: Buffer): EncryptedBlob {
  const enc = encryptCredential(plaintext, key);
  return {
    ciphertext: enc.ciphertext,
    iv: enc.iv,
    authTag: enc.authTag,
    fingerprint: enc.keyFingerprint,
  };
}

export function decryptFromBlob(blob: EncryptedBlob | null, key?: Buffer): string | null {
  if (!blob) return null;
  return decryptCredential({
    ciphertext: blob.ciphertext,
    iv: blob.iv,
    authTag: blob.authTag,
  }, key);
}

export function sanitizeCredentialForView(c: CredentialPoolEntry) {
  return {
    id: c.id,
    providerId: c.providerId,
    providerType: c.providerType,
    label: c.label,
    accountHint: c.accountHint,
    ownerId: c.ownerId,
    ownership: c.ownership,
    sharedAcrossAuthorizedUsers: c.sharedAcrossAuthorizedUsers,
    authMethod: c.authMethod,
    hasAccessToken: Boolean(c.encryptedAccessToken),
    tokenFingerprint: c.encryptedAccessToken?.fingerprint || null,
    hasRefreshToken: c.hasRefreshToken,
    scopes: c.scopes,
    accessTokenExpiresAt: c.accessTokenExpiresAt,
    enabled: c.enabled,
    priority: c.priority,
    weight: c.weight,
    quota: c.quota,
    cooldownUntil: c.cooldownUntil,
    lastUsedAt: c.lastUsedAt,
    lastSuccessAt: c.lastSuccessAt,
    lastFailureAt: c.lastFailureAt,
    lastError: c.lastError,
    totalRequests: c.totalRequests,
    totalErrors: c.totalErrors,
    consecutiveFailures: c.consecutiveFailures,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
  };
}

export function isCredentialAuthorizedForUser(
  cred: CredentialPoolEntry,
  requestingOwnerId: string | null
): boolean {
  if (cred.ownership === 'platform') return true;
  if (cred.sharedAcrossAuthorizedUsers) return true;
  if (!requestingOwnerId) return false;
  return cred.ownerId === requestingOwnerId;
}

export function isTokenExpiringSoon(cred: CredentialPoolEntry, bufferSec = 120): boolean {
  if (!cred.accessTokenExpiresAt) return false;
  return new Date(cred.accessTokenExpiresAt).getTime() <= Date.now() + bufferSec * 1000;
}

export async function refreshCredentialWithLock(
  state: GatewayDatabaseState,
  cred: CredentialPoolEntry,
  saveFn: (s: GatewayDatabaseState) => void
): Promise<{ refreshed: boolean; state: QuotaState; message: string }> {
  const existing = refreshLocks.get(cred.id);
  if (existing) return existing;

  const promise = (async (): Promise<{ refreshed: boolean; state: QuotaState; message: string }> => {
    try {
      if (!cred.hasRefreshToken || !cred.encryptedRefreshToken || !cred.tokenEndpoint) {
        cred.quota.state = 'TOKEN_EXPIRED';
        cred.lastError = 'Access token expired and no refresh token is available. Reauthorization required.';
        cred.updatedAt = new Date().toISOString();
        saveFn(state);
        return { refreshed: false, state: 'TOKEN_EXPIRED', message: cred.lastError };
      }

      const refreshToken = decryptFromBlob(cred.encryptedRefreshToken);
      if (!refreshToken) {
        cred.quota.state = 'AUTH_REVOKED';
        cred.lastError = 'Unable to decrypt stored refresh token (encryption key changed?). Reauthorize account.';
        saveFn(state);
        return { refreshed: false, state: 'AUTH_REVOKED', message: cred.lastError };
      }

      let clientId = '';
      let clientSecret = '';
      if (cred.tokenEndpoint.includes('googleapis.com')) {
        clientId = process.env['GOOGLE_OAUTH_CLIENT_ID']?.trim() || '';
        clientSecret = process.env['GOOGLE_OAUTH_CLIENT_SECRET']?.trim() || '';
      } else if (cred.tokenEndpoint.includes('github.com')) {
        clientId = process.env['GITHUB_CLIENT_ID']?.trim() || '';
        clientSecret = process.env['GITHUB_CLIENT_SECRET']?.trim() || '';
      }

      const resp = await fetchWithTimeout(cred.tokenEndpoint, {
        timeoutMs: 15_000,
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
          grant_type: 'refresh_token',
          refresh_token: refreshToken,
          ...(clientId ? { client_id: clientId } : {}),
          ...(clientSecret ? { client_secret: clientSecret } : {}),
        }),
      });

      const data = (await resp.json().catch(() => ({}))) as {
        access_token?: string;
        refresh_token?: string;
        expires_in?: number;
        error?: string;
        error_description?: string;
      };

      if (!resp.ok || !data.access_token) {
        const errCode = String(data.error || '');
        const revoked = /invalid_grant|revoked|unauthorized/i.test(errCode) || resp.status === 401;
        cred.quota.state = revoked ? 'AUTH_REVOKED' : 'TOKEN_EXPIRED';
        cred.lastError = sanitizeLogMessage(
          data.error_description || data.error || `Token refresh failed (HTTP ${resp.status}).`
        );
        cred.lastFailureAt = new Date().toISOString();
        cred.updatedAt = cred.lastFailureAt;
        saveFn(state);
        return { refreshed: false, state: cred.quota.state, message: cred.lastError };
      }

      const now = new Date();
      cred.encryptedAccessToken = encryptToBlob(data.access_token);
      if (data.refresh_token) {
        cred.encryptedRefreshToken = encryptToBlob(data.refresh_token);
        cred.hasRefreshToken = true;
      }
      cred.accessTokenExpiresAt =
        typeof data.expires_in === 'number'
          ? new Date(now.getTime() + data.expires_in * 1000).toISOString()
          : null;
      cred.quota.state = 'AVAILABLE';
      cred.lastError = null;
      cred.updatedAt = now.toISOString();
      saveFn(state);
      return { refreshed: true, state: 'AVAILABLE', message: 'OAuth access token refreshed and encrypted.' };
    } catch (err) {
      const msg = sanitizeLogMessage((err as Error).message || 'Network error during token refresh.');
      return { refreshed: false, state: 'TOKEN_EXPIRED', message: msg };
    } finally {
      refreshLocks.delete(cred.id);
    }
  })();

  refreshLocks.set(cred.id, promise);
  return promise;
}

// Quota Reservation Guard (prevents concurrent bursts from overspending known quota)
export function reserveCredentialQuota(cred: CredentialPoolEntry, estimatedTokens: number): boolean {
  if (cred.quota.remainingTokens != null) {
    const available = cred.quota.remainingTokens - cred.quota.reservedTokens;
    if (available < estimatedTokens) return false;
  }
  cred.quota.reservedTokens += estimatedTokens;
  return true;
}

export function releaseCredentialQuota(
  cred: CredentialPoolEntry,
  estimatedTokens: number,
  actualTokens?: number
): void {
  cred.quota.reservedTokens = Math.max(0, cred.quota.reservedTokens - estimatedTokens);
  if (typeof actualTokens === 'number' && cred.quota.remainingTokens != null) {
    cred.quota.remainingTokens = Math.max(0, cred.quota.remainingTokens - actualTokens);
    if (cred.quota.remainingTokens === 0) {
      cred.quota.state = 'QUOTA_EXHAUSTED';
    } else if (cred.quota.dailyLimit && cred.quota.remainingTokens / cred.quota.dailyLimit < 0.15) {
      cred.quota.state = 'LOW_QUOTA';
    }
  }
}

export function markCredentialOutcome(
  cred: CredentialPoolEntry,
  status: number,
  errorMessage: string | null,
  defaultCooldownSec: number
): void {
  const now = new Date();
  if (status >= 200 && status < 400) {
    cred.totalRequests += 1;
    cred.consecutiveFailures = 0;
    cred.lastUsedAt = now.toISOString();
    cred.lastSuccessAt = now.toISOString();
    cred.lastError = null;
    cred.cooldownUntil = null;
    if (cred.quota.state === 'RATE_LIMITED' || cred.quota.state === 'PROVIDER_OFFLINE' || cred.quota.state === 'UNKNOWN') {
      cred.quota.state = 'AVAILABLE';
    }
    cred.quota.lastVerifiedAt = now.toISOString();
    cred.updatedAt = now.toISOString();
    return;
  }

  cred.totalRequests += 1;
  cred.totalErrors += 1;
  cred.consecutiveFailures += 1;
  cred.lastFailureAt = now.toISOString();
  cred.lastError = errorMessage ? sanitizeLogMessage(errorMessage) : `HTTP ${status}`;
  cred.updatedAt = now.toISOString();

  // Distinguish permanent auth failure from temporary 429 rate limits!
  if (status === 401 || status === 403 || /invalid_grant|revoked|API_KEY_INVALID/i.test(cred.lastError)) {
    cred.quota.state = 'AUTH_REVOKED';
    cred.cooldownUntil = null;
  } else if (/RESOURCE_EXHAUSTED|quota exceeded|daily limit/i.test(cred.lastError)) {
    cred.quota.state = 'QUOTA_EXHAUSTED';
    cred.cooldownUntil = new Date(now.getTime() + Math.max(300, defaultCooldownSec * 4) * 1000).toISOString();
  } else if (status === 429) {
    cred.quota.state = 'RATE_LIMITED';
    cred.cooldownUntil = new Date(now.getTime() + defaultCooldownSec * 1000).toISOString();
  } else if (status >= 500 || /ECONNREFUSED|ENOTFOUND|ETIMEDOUT/i.test(cred.lastError)) {
    cred.quota.state = 'PROVIDER_OFFLINE';
    cred.cooldownUntil = new Date(now.getTime() + defaultCooldownSec * 1000).toISOString();
  }
}

export function selectCredentialFromPool(options: {
  state: GatewayDatabaseState;
  providerId: string;
  requestingOwnerId: string | null;
  requestedModel: string;
  strategy?: RotationStrategy;
  preferredProviderId?: string | null;
  requestId?: string;
}): {
  selected: CredentialPoolEntry | null;
  orderedEligible: CredentialPoolEntry[];
  trace: RotationDecisionTrace[];
} {
  const { state, providerId, requestingOwnerId, requestedModel } = options;
  const strategy = options.strategy || state.rotationSettings.strategy;
  const now = Date.now();
  const trace: RotationDecisionTrace[] = [];
  const eligible: CredentialPoolEntry[] = [];

  for (const cred of state.credentialPool) {
    if (cred.providerId !== providerId) continue;

    if (!cred.enabled) {
      trace.push({ credentialId: cred.id, label: cred.label, providerId, outcome: 'SKIPPED', reason: 'Disabled by admin', quotaState: cred.quota.state });
      continue;
    }
    if (!isCredentialAuthorizedForUser(cred, requestingOwnerId)) {
      trace.push({ credentialId: cred.id, label: cred.label, providerId, outcome: 'SKIPPED', reason: 'Not authorized for requesting user/owner', quotaState: cred.quota.state });
      continue;
    }
    if (cred.quota.state === 'AUTH_REVOKED') {
      trace.push({ credentialId: cred.id, label: cred.label, providerId, outcome: 'SKIPPED', reason: 'OAuth authorization revoked — reauthorization required', quotaState: cred.quota.state });
      continue;
    }
    if (cred.quota.state === 'TOKEN_EXPIRED' && !cred.hasRefreshToken) {
      trace.push({ credentialId: cred.id, label: cred.label, providerId, outcome: 'SKIPPED', reason: 'Access token expired with no refresh token', quotaState: cred.quota.state });
      continue;
    }
    if (cred.cooldownUntil && new Date(cred.cooldownUntil).getTime() > now) {
      const remainSec = Math.ceil((new Date(cred.cooldownUntil).getTime() - now) / 1000);
      trace.push({
        credentialId: cred.id,
        label: cred.label,
        providerId,
        outcome: 'SKIPPED',
        reason: `${cred.quota.state} cooldown active (${remainSec}s left)`,
        quotaState: cred.quota.state,
      });
      continue;
    }
    if (cred.quota.state === 'QUOTA_EXHAUSTED' && (!cred.cooldownUntil || new Date(cred.cooldownUntil).getTime() <= now)) {
      // Allow re-test after cooldown expires
      cred.quota.state = 'UNKNOWN';
    }
    if (cred.quota.state === 'RATE_LIMITED' && (!cred.cooldownUntil || new Date(cred.cooldownUntil).getTime() <= now)) {
      cred.quota.state = 'AVAILABLE';
      cred.cooldownUntil = null;
    }

    eligible.push(cred);
  }

  // Apply configured rotation algorithm
  const ordered = [...eligible].sort((a, b) => {
    switch (strategy) {
      case 'least_recently_used': {
        const ta = a.lastUsedAt ? new Date(a.lastUsedAt).getTime() : 0;
        const tb = b.lastUsedAt ? new Date(b.lastUsedAt).getTime() : 0;
        return ta - tb;
      }
      case 'lowest_utilization': {
        const ua = a.quota.dailyLimit ? (a.quota.dailyLimit - (a.quota.remainingTokens ?? a.quota.dailyLimit)) / a.quota.dailyLimit : a.totalRequests;
        const ub = b.quota.dailyLimit ? (b.quota.dailyLimit - (b.quota.remainingTokens ?? b.quota.dailyLimit)) / b.quota.dailyLimit : b.totalRequests;
        return ua - ub;
      }
      case 'health_based': {
        return a.consecutiveFailures - b.consecutiveFailures || a.totalErrors - b.totalErrors;
      }
      case 'provider_affinity': {
        const affA = options.preferredProviderId === a.providerId ? 0 : 1;
        const affB = options.preferredProviderId === b.providerId ? 0 : 1;
        return affA - affB || a.priority - b.priority;
      }
      case 'cost_aware':
      case 'quota_aware_priority': {
        const rank = (s: QuotaState) => (s === 'AVAILABLE' ? 0 : s === 'UNKNOWN' ? 1 : s === 'LOW_QUOTA' ? 2 : 3);
        return rank(a.quota.state) - rank(b.quota.state) || a.priority - b.priority;
      }
      case 'weighted_round_robin':
      default:
        return a.priority - b.priority;
    }
  });

  if (strategy === 'weighted_round_robin' && ordered.length > 1) {
    const cursorKey = `${providerId}:${requestedModel}`;
    const expanded: CredentialPoolEntry[] = [];
    for (const c of ordered) {
      const w = Math.max(1, Math.min(10, c.weight || 1));
      for (let i = 0; i < w; i++) expanded.push(c);
    }
    const idx = (roundRobinCursors.get(cursorKey) || 0) % expanded.length;
    roundRobinCursors.set(cursorKey, idx + 1);
    const picked = expanded[idx];
    const reordered = [picked, ...ordered.filter((x) => x.id !== picked.id)];
    ordered.splice(0, ordered.length, ...reordered);
  }

  const selected = ordered[0] || null;
  if (selected) {
    trace.push({
      credentialId: selected.id,
      label: selected.label,
      providerId,
      outcome: 'SELECTED',
      reason: `Selected by ${strategy} (${selected.quota.state}, P${selected.priority})`,
      quotaState: selected.quota.state,
    });
    for (const other of ordered.slice(1)) {
      trace.push({
        credentialId: other.id,
        label: other.label,
        providerId,
        outcome: 'SKIPPED',
        reason: `Standby behind ${selected.label}`,
        quotaState: other.quota.state,
      });
    }
  }

  // Record rotation trace for admin diagnostics
  const event: RotationEventRecord = {
    id: `rot_${crypto.randomUUID().slice(0, 8)}`,
    timestamp: new Date().toISOString(),
    requestId: options.requestId || `req_${crypto.randomUUID().slice(0, 8)}`,
    requestedModel,
    strategy,
    selectedCredentialId: selected?.id || null,
    selectedProviderId: selected ? providerId : null,
    trace,
  };
  state.rotationEvents.unshift(event);
  if (state.rotationEvents.length > 200) state.rotationEvents.length = 200;

  return { selected, orderedEligible: ordered, trace };
}

// Explicit authorized CLI credential JSON parser (never scrapes browser/keychains)
export function parseOfficialCliCredentialImport(
  format: 'gemini_cli' | 'opencode',
  rawJson: string
): {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: string | null;
  accountHint: string;
  scopes: string[];
  tokenEndpoint: string | null;
} {
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(rawJson) as Record<string, unknown>;
  } catch {
    throw new Error('CLI credential import must be valid JSON exported from an official CLI.');
  }

  if (format === 'gemini_cli') {
    const token =
      typeof parsed['access_token'] === 'string'
        ? parsed['access_token']
        : typeof parsed['api_key'] === 'string'
          ? parsed['api_key']
          : '';
    if (!token) {
      throw new Error('Gemini CLI JSON must contain "access_token" or "api_key".');
    }
    const refresh = typeof parsed['refresh_token'] === 'string' ? parsed['refresh_token'] : null;
    const expiryMs = typeof parsed['expiry_date'] === 'number' ? parsed['expiry_date'] : null;
    return {
      accessToken: token,
      refreshToken: refresh,
      expiresAt: expiryMs ? new Date(expiryMs).toISOString() : null,
      accountHint: typeof parsed['account'] === 'string' ? parsed['account'] : 'gemini-cli-imported',
      scopes: typeof parsed['scope'] === 'string' ? parsed['scope'].split(/\s+/).filter(Boolean) : [],
      tokenEndpoint: refresh ? 'https://oauth2.googleapis.com/token' : null,
    };
  }

  // OpenCode explicit auth.json entry format
  const token =
    typeof parsed['access'] === 'string'
      ? parsed['access']
      : typeof parsed['access_token'] === 'string'
        ? parsed['access_token']
        : typeof parsed['key'] === 'string'
          ? parsed['key']
          : '';
  if (!token) {
    throw new Error('OpenCode JSON entry must contain "access", "access_token", or "key".');
  }
  const refresh =
    typeof parsed['refresh'] === 'string'
      ? parsed['refresh']
      : typeof parsed['refresh_token'] === 'string'
        ? parsed['refresh_token']
        : null;
  const expires = typeof parsed['expires'] === 'number' ? parsed['expires'] : null;
  return {
    accessToken: token,
    refreshToken: refresh,
    expiresAt: expires ? new Date(expires).toISOString() : null,
    accountHint: typeof parsed['accountId'] === 'string' ? parsed['accountId'] : 'opencode-imported',
    scopes: [],
    tokenEndpoint: null,
  };
}
