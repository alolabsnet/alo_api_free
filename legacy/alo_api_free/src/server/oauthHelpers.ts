import crypto from 'node:crypto';
import type { AuthCategory, ProviderType } from './types.ts';
import { fetchWithTimeout } from './httpClient.ts';

const STATE_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING_STATES = 1000;

interface PendingOAuthState {
  nonceHash: string;
  providerKey: 'github' | 'google';
  codeVerifier: string;
  label: string;
  ownership: 'platform' | 'user' | 'organization';
  shared: boolean;
  ownerId: string;
  expiresAt: number;
}

interface DeviceAuthSession {
  id: string;
  providerKey: 'github';
  deviceCode: string;
  userCode: string;
  verificationUri: string;
  intervalSec: number;
  expiresAt: number;
  lastPollAt: number;
  label: string;
  ownership: 'platform' | 'user' | 'organization';
  shared: boolean;
  ownerId: string;
  status: 'pending' | 'authorized' | 'expired' | 'denied' | 'cancelled';
  error: string | null;
  credentialId: string | null;
}

const g = globalThis as typeof globalThis & {
  __aloOAuthStates?: Map<string, PendingOAuthState>;
  __aloDeviceSessions?: Map<string, DeviceAuthSession>;
};

const pendingStates = (g.__aloOAuthStates ??= new Map());
const deviceSessions = (g.__aloDeviceSessions ??= new Map());

export const OAUTH_STATE_COOKIE_NAME = 'oauth_state_nonce';

export function getAppUrl(): string {
  const raw = process.env['APP_URL'] || 'http://localhost:3000';
  return raw.replace(/\/+$/, '');
}

export function getExpectedOrigin(): string {
  return new URL(getAppUrl()).origin;
}

export function getOAuthRedirectUri(callbackPath = '/auth/callback'): string {
  return `${getAppUrl()}${callbackPath}`;
}

export function isAllowedOAuthOrigin(originHeader: string | undefined): boolean {
  return Boolean(originHeader && originHeader === getExpectedOrigin());
}

function sha256Hex(val: string): string {
  return crypto.createHash('sha256').update(val, 'utf8').digest('hex');
}

function generatePkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
  return { codeVerifier, codeChallenge };
}

export interface ProviderCatalogItem {
  id: string;
  name: string;
  providerType: ProviderType;
  category: string;
  authMethods: AuthCategory[];
  freeTierSummary: string;
  officialDocsUrl: string;
  registrationUrl: string;
  oauthProviderKey?: 'github' | 'google';
  oauthConfigured?: boolean;
  deviceFlowSupported?: boolean;
  cliFormats?: ('gemini_cli' | 'opencode')[];
  defaultBaseUrl: string;
  complianceNote: string;
}

export function getProviderCatalog(): ProviderCatalogItem[] {
  const hasGithubOAuth = Boolean(process.env['GITHUB_CLIENT_ID'] && process.env['GITHUB_CLIENT_SECRET']);
  const hasGoogleOAuth = Boolean(process.env['GOOGLE_OAUTH_CLIENT_ID'] && process.env['GOOGLE_OAUTH_CLIENT_SECRET']);

  return [
    {
      id: 'cat_gemini',
      name: 'Google Gemini API',
      providerType: 'gemini',
      category: 'Multimodal & Reasoning',
      authMethods: ['api_key', 'oauth', 'cli_import'],
      freeTierSummary: 'Model- and project-dependent free quota via Google AI Studio API keys.',
      officialDocsUrl: 'https://ai.google.dev/gemini-api/docs',
      registrationUrl: 'https://aistudio.google.com/apikey',
      oauthProviderKey: 'google',
      oauthConfigured: hasGoogleOAuth,
      cliFormats: ['gemini_cli'],
      defaultBaseUrl: 'https://generativelanguage.googleapis.com',
      complianceNote: 'Official API key or authorized Google OAuth / Gemini CLI login only. Never claims unlimited free quota.',
    },
    {
      id: 'cat_openrouter',
      name: 'OpenRouter',
      providerType: 'openrouter',
      category: 'Multi-Model Aggregator',
      authMethods: ['api_key'],
      freeTierSummary: 'Selected models publish $0/token pricing in live /models metadata with rate limits.',
      officialDocsUrl: 'https://openrouter.ai/docs',
      registrationUrl: 'https://openrouter.ai/keys',
      defaultBaseUrl: 'https://openrouter.ai/api/v1',
      complianceNote: 'Pricing read dynamically from /models; zero-priced models stay labeled free_restricted.',
    },
    {
      id: 'cat_github',
      name: 'GitHub OAuth / Device Auth',
      providerType: 'openai',
      category: 'Developer OAuth Identity',
      authMethods: ['oauth', 'device_code', 'cli_import'],
      freeTierSummary: 'Authorized GitHub identity & official OAuth Device Flow where app scopes allow.',
      officialDocsUrl: 'https://docs.github.com/en/apps/oauth-apps',
      registrationUrl: 'https://github.com/settings/developers',
      oauthProviderKey: 'github',
      oauthConfigured: hasGithubOAuth,
      deviceFlowSupported: true,
      cliFormats: ['opencode'],
      defaultBaseUrl: 'https://api.openai.com/v1',
      complianceNote: 'Uses official OAuth authorization code + PKCE or RFC 8628 device authorization flow.',
    },
    {
      id: 'cat_ollama',
      name: 'Ollama (Local Server)',
      providerType: 'ollama',
      category: 'Local Inference Engine',
      authMethods: ['no_auth_local'],
      freeTierSummary: 'No external token quota; bounded by host RAM, CPU, and GPU hardware.',
      officialDocsUrl: 'https://ollama.com/docs',
      registrationUrl: 'https://ollama.com/download',
      defaultBaseUrl: 'http://127.0.0.1:11434',
      complianceNote: 'Explicit local connection only; never auto-downloads large weights without admin approval.',
    },
    {
      id: 'cat_vllm',
      name: 'vLLM (Local GPU Engine)',
      providerType: 'vllm',
      category: 'Local Inference Engine',
      authMethods: ['no_auth_local', 'api_key'],
      freeTierSummary: 'High-throughput local OpenAI-compatible serving on dedicated GPU hosts.',
      officialDocsUrl: 'https://docs.vllm.ai/',
      registrationUrl: 'https://github.com/vllm-project/vllm',
      defaultBaseUrl: 'http://127.0.0.1:8000',
      complianceNote: 'OpenAI-compatible /v1/models and /v1/chat/completions probe required before activation.',
    },
    {
      id: 'cat_lmstudio',
      name: 'LM Studio (Local Server)',
      providerType: 'vllm',
      category: 'Local Inference Engine',
      authMethods: ['no_auth_local'],
      freeTierSummary: 'Local workstation OpenAI-compatible endpoint with zero cloud token charges.',
      officialDocsUrl: 'https://lmstudio.ai/docs',
      registrationUrl: 'https://lmstudio.ai/',
      defaultBaseUrl: 'http://127.0.0.1:1234',
      complianceNote: 'Uses standard OpenAI-compatible local REST protocol.',
    },
  ];
}

export function createOAuthAuthorizationRequest(options: {
  providerKey: 'github' | 'google';
  label: string;
  ownership: 'platform' | 'user' | 'organization';
  shared: boolean;
  ownerId: string;
}): { url: string; nonce: string; redirectUri: string } {
  const now = Date.now();
  for (const [k, v] of pendingStates.entries()) {
    if (v.expiresAt <= now) pendingStates.delete(k);
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldest = pendingStates.keys().next().value;
    if (!oldest) break;
    pendingStates.delete(oldest);
  }

  const state = crypto.randomBytes(32).toString('hex');
  const nonce = crypto.randomBytes(32).toString('hex');
  const { codeVerifier, codeChallenge } = generatePkcePair();
  const redirectUri = getOAuthRedirectUri('/auth/callback');

  let url = '';
  if (options.providerKey === 'github') {
    const clientId = process.env['GITHUB_CLIENT_ID']?.trim();
    if (!clientId) {
      throw new Error('GITHUB_CLIENT_ID is not configured in Settings > Secrets.');
    }
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      scope: 'read:user user:email',
      state,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
    });
    url = `https://github.com/login/oauth/authorize?${params.toString()}`;
  } else {
    const clientId = process.env['GOOGLE_OAUTH_CLIENT_ID']?.trim();
    if (!clientId) {
      throw new Error('GOOGLE_OAUTH_CLIENT_ID is not configured in Settings > Secrets.');
    }
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'openid email profile',
      access_type: 'offline',
      prompt: 'consent',
      state,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
    });
    url = `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
  }

  pendingStates.set(state, {
    nonceHash: sha256Hex(nonce),
    providerKey: options.providerKey,
    codeVerifier,
    label: options.label,
    ownership: options.ownership,
    shared: options.shared,
    ownerId: options.ownerId,
    expiresAt: now + STATE_TTL_MS,
  });

  return { url, nonce, redirectUri };
}

export function consumeOAuthAuthorizationState(
  incomingState: string | undefined,
  cookieNonce: string | undefined
): PendingOAuthState | null {
  if (!incomingState || !cookieNonce) return null;
  const entry = pendingStates.get(incomingState);
  if (!entry) return null;
  pendingStates.delete(incomingState);
  if (entry.expiresAt <= Date.now()) return null;

  const expected = Buffer.from(entry.nonceHash, 'utf8');
  const actual = Buffer.from(sha256Hex(cookieNonce), 'utf8');
  if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) {
    return null;
  }
  return entry;
}

export async function exchangeOAuthCode(
  entry: PendingOAuthState,
  code: string
): Promise<{
  accessToken: string;
  refreshToken: string | null;
  expiresInSec: number | null;
  scopes: string[];
  accountHint: string;
  tokenEndpoint: string;
}> {
  const redirectUri = getOAuthRedirectUri('/auth/callback');

  if (entry.providerKey === 'github') {
    const clientId = process.env['GITHUB_CLIENT_ID']?.trim() || '';
    const clientSecret = process.env['GITHUB_CLIENT_SECRET']?.trim() || '';
    const tokenEndpoint = 'https://github.com/login/oauth/access_token';
    const resp = await fetchWithTimeout(tokenEndpoint, {
      timeoutMs: 15_000,
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        code,
        redirect_uri: redirectUri,
        code_verifier: entry.codeVerifier,
      }),
    });
    const data = (await resp.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      scope?: string;
      error?: string;
      error_description?: string;
    };
    if (!resp.ok || !data.access_token) {
      throw new Error(data.error_description || data.error || `GitHub token exchange HTTP ${resp.status}`);
    }

    let accountHint = 'github-account';
    try {
      const uResp = await fetchWithTimeout('https://api.github.com/user', {
        timeoutMs: 10_000,
        headers: {
          Authorization: `Bearer ${data.access_token}`,
          Accept: 'application/vnd.github+json',
          'User-Agent': 'alo-ai-gateway',
        },
      });
      if (uResp.ok) {
        const user = (await uResp.json()) as { login?: string; email?: string };
        accountHint = user.login || user.email || accountHint;
      }
    } catch {
      // non-fatal hint lookup
    }

    return {
      accessToken: data.access_token,
      refreshToken: data.refresh_token || null,
      expiresInSec: typeof data.expires_in === 'number' ? data.expires_in : null,
      scopes: data.scope ? data.scope.split(/[\s,]+/).filter(Boolean) : [],
      accountHint,
      tokenEndpoint,
    };
  }

  // Google OAuth
  const clientId = process.env['GOOGLE_OAUTH_CLIENT_ID']?.trim() || '';
  const clientSecret = process.env['GOOGLE_OAUTH_CLIENT_SECRET']?.trim() || '';
  const tokenEndpoint = 'https://oauth2.googleapis.com/token';
  const resp = await fetchWithTimeout(tokenEndpoint, {
      timeoutMs: 15_000,
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: clientId,
      client_secret: clientSecret,
      code,
      redirect_uri: redirectUri,
      code_verifier: entry.codeVerifier,
    }),
  });
  const data = (await resp.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
    error?: string;
    error_description?: string;
  };
  if (!resp.ok || !data.access_token) {
    throw new Error(data.error_description || data.error || `Google token exchange HTTP ${resp.status}`);
  }

  let accountHint = 'google-account';
  try {
    const uResp = await fetchWithTimeout('https://www.googleapis.com/oauth2/v3/userinfo', {
      timeoutMs: 10_000,
      headers: { Authorization: `Bearer ${data.access_token}` },
    });
    if (uResp.ok) {
      const user = (await uResp.json()) as { email?: string; name?: string };
      accountHint = user.email || user.name || accountHint;
    }
  } catch {
    // non-fatal hint lookup
  }

  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token || null,
    expiresInSec: typeof data.expires_in === 'number' ? data.expires_in : 3600,
    scopes: data.scope ? data.scope.split(/\s+/).filter(Boolean) : [],
    accountHint,
    tokenEndpoint,
  };
}

// --- RFC 8628 Device Authorization Flow (Official GitHub Device Flow) ---

export async function startGithubDeviceAuthorization(options: {
  label: string;
  ownership: 'platform' | 'user' | 'organization';
  shared: boolean;
  ownerId: string;
}): Promise<{
  sessionId: string;
  userCode: string;
  verificationUri: string;
  intervalSec: number;
  expiresAt: string;
}> {
  const clientId = process.env['GITHUB_CLIENT_ID']?.trim();
  if (!clientId) {
    throw new Error('GITHUB_CLIENT_ID is not configured in Settings > Secrets. Required for official GitHub Device Flow.');
  }

  const resp = await fetchWithTimeout('https://github.com/login/device/code', {
    timeoutMs: 15_000,
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({
      client_id: clientId,
      scope: 'read:user user:email',
    }),
  });
  const data = (await resp.json()) as {
    device_code?: string;
    user_code?: string;
    verification_uri?: string;
    expires_in?: number;
    interval?: number;
    error_description?: string;
  };
  if (!resp.ok || !data.device_code || !data.user_code || !data.verification_uri) {
    throw new Error(data.error_description || `GitHub device flow start failed (HTTP ${resp.status}).`);
  }

  const sessionId = `dev_${crypto.randomUUID().slice(0, 12)}`;
  const expiresAt = Date.now() + (data.expires_in || 900) * 1000;
  const session: DeviceAuthSession = {
    id: sessionId,
    providerKey: 'github',
    deviceCode: data.device_code,
    userCode: data.user_code,
    verificationUri: data.verification_uri,
    intervalSec: Math.max(5, data.interval || 5),
    expiresAt,
    lastPollAt: 0,
    label: options.label,
    ownership: options.ownership,
    shared: options.shared,
    ownerId: options.ownerId,
    status: 'pending',
    error: null,
    credentialId: null,
  };
  deviceSessions.set(sessionId, session);

  return {
    sessionId,
    userCode: session.userCode,
    verificationUri: session.verificationUri,
    intervalSec: session.intervalSec,
    expiresAt: new Date(expiresAt).toISOString(),
  };
}

export async function pollDeviceAuthorization(sessionId: string): Promise<{
  status: DeviceAuthSession['status'];
  intervalSec: number;
  error: string | null;
  tokenResult?: {
    accessToken: string;
    refreshToken: string | null;
    expiresInSec: number | null;
    scopes: string[];
    accountHint: string;
    session: DeviceAuthSession;
  };
}> {
  const session = deviceSessions.get(sessionId);
  if (!session) {
    return { status: 'expired', intervalSec: 5, error: 'Device authorization session not found.' };
  }
  if (session.status !== 'pending') {
    return { status: session.status, intervalSec: session.intervalSec, error: session.error };
  }
  if (Date.now() >= session.expiresAt) {
    session.status = 'expired';
    session.error = 'Device code expired before authorization completed.';
    return { status: 'expired', intervalSec: session.intervalSec, error: session.error };
  }

  // Strictly enforce documented polling interval
  const minWaitMs = session.intervalSec * 1000;
  if (session.lastPollAt && Date.now() - session.lastPollAt < minWaitMs - 500) {
    return { status: 'pending', intervalSec: session.intervalSec, error: null };
  }
  session.lastPollAt = Date.now();

  const clientId = process.env['GITHUB_CLIENT_ID']?.trim() || '';
  const resp = await fetchWithTimeout('https://github.com/login/oauth/access_token', {
    timeoutMs: 15_000,
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({
      client_id: clientId,
      device_code: session.deviceCode,
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
    }),
  });
  const data = (await resp.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
    error?: string;
    error_description?: string;
    interval?: number;
  };

  if (data.error === 'authorization_pending') {
    return { status: 'pending', intervalSec: session.intervalSec, error: null };
  }
  if (data.error === 'slow_down') {
    session.intervalSec = Math.max(session.intervalSec + 5, data.interval || 10);
    return { status: 'pending', intervalSec: session.intervalSec, error: null };
  }
  if (data.error === 'expired_token') {
    session.status = 'expired';
    session.error = 'Device code expired.';
    return { status: 'expired', intervalSec: session.intervalSec, error: session.error };
  }
  if (data.error === 'access_denied') {
    session.status = 'denied';
    session.error = 'Authorization denied by user.';
    return { status: 'denied', intervalSec: session.intervalSec, error: session.error };
  }
  if (!data.access_token) {
    session.status = 'denied';
    session.error = data.error_description || data.error || 'Device token exchange failed.';
    return { status: 'denied', intervalSec: session.intervalSec, error: session.error };
  }

  let accountHint = 'github-device';
  try {
    const uResp = await fetchWithTimeout('https://api.github.com/user', {
        timeoutMs: 10_000,
      headers: {
        Authorization: `Bearer ${data.access_token}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'alo-ai-gateway',
      },
    });
    if (uResp.ok) {
      const user = (await uResp.json()) as { login?: string };
      accountHint = user.login || accountHint;
    }
  } catch {
    // non-fatal
  }

  session.status = 'authorized';
  return {
    status: 'authorized',
    intervalSec: session.intervalSec,
    error: null,
    tokenResult: {
      accessToken: data.access_token,
      refreshToken: data.refresh_token || null,
      expiresInSec: typeof data.expires_in === 'number' ? data.expires_in : null,
      scopes: data.scope ? data.scope.split(/[\s,]+/).filter(Boolean) : [],
      accountHint,
      session,
    },
  };
}

export function cancelDeviceAuthorization(sessionId: string): boolean {
  const s = deviceSessions.get(sessionId);
  if (!s) return false;
  s.status = 'cancelled';
  s.error = 'Cancelled by administrator.';
  return true;
}

export function renderOAuthCallbackHtml(success: boolean, errorMessage?: string): string {
  const payload = success
    ? { type: 'OAUTH_AUTH_SUCCESS' }
    : { type: 'OAUTH_AUTH_ERROR', error: errorMessage || 'Authentication failed' };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const statusText = success
    ? 'Authentication successful. This window will close automatically.'
    : 'Authentication failed. You can close this window and try again.';

  return `<!doctype html>
<html>
  <head><meta charset="utf-8" /><title>ALO AI Gateway OAuth</title></head>
  <body style="font-family: system-ui, sans-serif; padding: 32px; text-align: center; color: #0f172a;">
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener) {
          window.opener.postMessage(msg, window.location.origin);
          window.close();
        } else {
          window.location.href = '/';
        }
      })();
    </script>
    <p>${statusText}</p>
  </body>
</html>`;
}
