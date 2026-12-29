import type { GatewayOverviewPayload } from './types';

// Session tokens live strictly in memory (never localStorage or sessionStorage)
let adminToken: string | null = null;
let userToken: string | null = null;

export function setAdminToken(token: string | null): void {
  adminToken = token;
}

export function getAdminToken(): string | null {
  return adminToken;
}

export function setUserToken(token: string | null): void {
  userToken = token;
}

export function getUserToken(): string | null {
  return userToken;
}

/** Memory widgets accept either a member session or an admin session. */
export function getMemoryAuthHeaders(): Record<string, string> {
  const token = userToken || adminToken;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export const DEFAULT_API_TIMEOUT_MS = 60_000;

export async function apiFetch<T = unknown>(
  url: string,
  options: RequestInit & { requireAdmin?: boolean; requireUser?: boolean; timeoutMs?: number } = {}
): Promise<T> {
  const { requireAdmin, requireUser, headers, timeoutMs = DEFAULT_API_TIMEOUT_MS, ...rest } = options;
  const mergedHeaders: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((headers as Record<string, string>) || {}),
  };
  if (requireAdmin && adminToken) {
    mergedHeaders['Authorization'] = `Bearer ${adminToken}`;
  } else if (requireUser && userToken) {
    mergedHeaders['Authorization'] = `Bearer ${userToken}`;
  }

  // Hard client-side timeout (combinable with a caller signal) so hung
  // requests surface an error instead of spinning forever.
  const timeoutController = new AbortController();
  const timer = setTimeout(() => timeoutController.abort(new Error('Request timed out.')), timeoutMs);
  const callerSignal = rest.signal;
  const onCallerAbort = () => timeoutController.abort(callerSignal?.reason);
  if (callerSignal) {
    if (callerSignal.aborted) {
      clearTimeout(timer);
      throw callerSignal.reason instanceof Error ? callerSignal.reason : new Error('Request aborted.');
    }
    callerSignal.addEventListener('abort', onCallerAbort, { once: true });
  }

  let resp: Response;
  try {
    resp = await fetch(url, { ...rest, headers: mergedHeaders, signal: timeoutController.signal });
  } catch (err) {
    if ((err as Error)?.name === 'AbortError' || timeoutController.signal.aborted) {
      const reason = timeoutController.signal.reason as Error | undefined;
      throw new Error(
        reason instanceof Error && reason.message.includes('timed out')
          ? `Request to ${url} timed out after ${timeoutMs}ms.`
          : reason instanceof Error
            ? reason.message
            : 'Request aborted.'
      );
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (callerSignal) callerSignal.removeEventListener('abort', onCallerAbort);
  }
  const text = await resp.text();
  let json: unknown = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { error: text };
  }
  if (!resp.ok) {
    const errObj = json as { error?: string | { message?: string }; message?: string };
    const msg =
      typeof errObj.error === 'string'
        ? errObj.error
        : errObj.error?.message || errObj.message || `HTTP ${resp.status}`;
    const err = new Error(msg) as Error & { status?: number; payload?: unknown };
    err.status = resp.status;
    err.payload = json;
    throw err;
  }
  return json as T;
}

/**
 * Loads the dashboard payload. Anonymous visitors get the public-safe
 * overview; with an admin session the full admin payload (API-key metadata,
 * logs, credential pool, detailed env status) is fetched from the guarded
 * /admin/overview endpoint instead.
 */
export async function fetchOverview(): Promise<GatewayOverviewPayload> {
  if (adminToken) {
    try {
      return await apiFetch<GatewayOverviewPayload>('/admin/overview', { requireAdmin: true });
    } catch (err) {
      // Expired/revoked admin session: fall back to the public payload.
      if ((err as Error & { status?: number }).status === 401 || (err as Error & { status?: number }).status === 403) {
        adminToken = null;
      } else {
        throw err;
      }
    }
  }
  return apiFetch<GatewayOverviewPayload>('/api/public/overview');
}

export function formatClassification(cls: string): string {
  switch (cls) {
    case 'free_hosted':
      return 'Free Hosted';
    case 'free_restricted':
      return 'Free Quota';
    case 'local':
      return 'Local Engine';
    case 'paid_hosted':
      return 'Paid Hosted';
    case 'disabled':
      return 'Disabled';
    case 'unverified':
      return 'Unverified';
    default:
      return cls;
  }
}

export function formatContextWindow(tokens: number): string {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M`;
  if (tokens >= 1_000) return `${Math.round(tokens / 1_000)}K`;
  return String(tokens);
}

export function formatRelativeTime(iso: string | null): string {
  if (!iso) return 'Never';
  const diffSec = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
  if (diffSec < 10) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const min = Math.floor(diffSec / 60);
  if (min < 60) return `${min}m ago`;
  const hrs = Math.floor(min / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

export function formatDiagnosticCategory(cat: string): string {
  if (!cat || cat === 'none') return '—';
  return cat
    .split('_')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}
