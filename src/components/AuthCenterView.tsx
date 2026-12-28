import React, { useState, useEffect, useRef } from 'react';
import {
  Copy,
  Check,
  ExternalLink,
  ShieldCheck,
  KeyRound,
  Smartphone,
  TerminalSquare,
  HardDrive,
  Globe,
  XCircle,
} from 'lucide-react';
import type {
  AuthCategory,
  CredentialOwnership,
  DeviceAuthSessionStart,
  ProviderCatalogItem,
  ProviderSummary,
} from '../types';
import { apiFetch } from '../api';

interface AuthCenterViewProps {
  catalog: ProviderCatalogItem[];
  providers: ProviderSummary[];
  oauthRedirectUri: string;
  envStatus: {
    githubOAuthConfigured?: boolean;
    googleOAuthConfigured?: boolean;
  };
  isAdmin: boolean;
  onRequireAdmin: () => void;
  onUpdated: () => void;
}

const AUTH_TABS: {
  id: AuthCategory;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: 'oauth', label: 'Official OAuth', icon: Globe },
  { id: 'device_code', label: 'Device Flow', icon: Smartphone },
  { id: 'api_key', label: 'API Key', icon: KeyRound },
  { id: 'cli_import', label: 'CLI Import', icon: TerminalSquare },
  { id: 'no_auth_local', label: 'Local / No-Auth', icon: HardDrive },
];

const METHOD_LABEL: Record<AuthCategory, string> = {
  oauth: 'OAuth 2.0 + PKCE',
  device_code: 'Device Code (RFC 8628)',
  api_key: 'API Key',
  cli_import: 'CLI JSON Import',
  no_auth_local: 'No-Auth Local',
};

export function AuthCenterView({
  catalog,
  providers,
  oauthRedirectUri,
  envStatus,
  isAdmin,
  onRequireAdmin,
  onUpdated,
}: AuthCenterViewProps) {
  const [activeTab, setActiveTab] = useState<AuthCategory>('oauth');
  const [copiedUri, setCopiedUri] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // OAuth form state
  const [oauthLabel, setOauthLabel] = useState('Primary Account');
  const [oauthOwnership, setOauthOwnership] = useState<CredentialOwnership>('platform');
  const [oauthShared, setOauthShared] = useState(true);
  const [oauthPending, setOauthPending] = useState(false);
  const popupRef = useRef<Window | null>(null);
  const closePollRef = useRef<number | null>(null);

  // Device Auth state
  const [deviceLabel, setDeviceLabel] = useState('GitHub Device Account');
  const [deviceOwnership, setDeviceOwnership] = useState<CredentialOwnership>('platform');
  const [deviceShared, setDeviceShared] = useState(false);
  const [deviceSession, setDeviceSession] = useState<DeviceAuthSessionStart | null>(null);
  const [deviceStatus, setDeviceStatus] = useState<string>('idle');
  const [deviceCountdown, setDeviceCountdown] = useState<number>(0);
  const devicePollRef = useRef<number | null>(null);
  const deviceTickRef = useRef<number | null>(null);

  // API Key form state
  const [keyProviderId, setKeyProviderId] = useState(providers[0]?.id || '');
  const [keyLabel, setKeyLabel] = useState('');
  const [keyValue, setKeyValue] = useState('');
  const [keyOwnership, setKeyOwnership] = useState<CredentialOwnership>('platform');
  const [keyShared, setKeyShared] = useState(true);
  const [keyPriority, setKeyPriority] = useState(10);
  const [keyWeight, setKeyWeight] = useState(1);

  // CLI Import state
  const [cliFormat, setCliFormat] = useState<'gemini_cli' | 'opencode'>('gemini_cli');
  const [cliProviderId, setCliProviderId] = useState(providers[0]?.id || '');
  const [cliLabel, setCliLabel] = useState('');
  const [cliJson, setCliJson] = useState('');
  const [cliOwnership, setCliOwnership] = useState<CredentialOwnership>('user');
  const [cliShared, setCliShared] = useState(false);

  // Local server state
  const [localEngine, setLocalEngine] = useState<'ollama' | 'vllm' | 'lmstudio'>('ollama');
  const [localLabel, setLocalLabel] = useState('Local Ollama Host');
  const [localUrl, setLocalUrl] = useState('http://127.0.0.1:11434');
  const [localPriority, setLocalPriority] = useState(5);

  useEffect(() => {
    if (!keyProviderId && providers[0]?.id) setKeyProviderId(providers[0].id);
    if (!cliProviderId && providers[0]?.id) setCliProviderId(providers[0].id);
  }, [providers, keyProviderId, cliProviderId]);

  useEffect(() => {
    function handleMessage(event: MessageEvent) {
      if (event.origin !== window.location.origin) return;
      if (popupRef.current && event.source !== popupRef.current) return;
      if (!event.data || typeof event.data !== 'object') return;
      if (event.data.type === 'OAUTH_AUTH_SUCCESS') {
        if (closePollRef.current) window.clearInterval(closePollRef.current);
        popupRef.current = null;
        setOauthPending(false);
        setNotice({ type: 'ok', text: 'OAuth account authorized and stored encrypted in the credential pool.' });
        onUpdated();
      } else if (event.data.type === 'OAUTH_AUTH_ERROR') {
        if (closePollRef.current) window.clearInterval(closePollRef.current);
        popupRef.current = null;
        setOauthPending(false);
        setNotice({ type: 'err', text: String(event.data.error || 'OAuth authorization failed.') });
      }
    }
    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
      if (closePollRef.current) window.clearInterval(closePollRef.current);
      if (devicePollRef.current) window.clearInterval(devicePollRef.current);
      if (deviceTickRef.current) window.clearInterval(deviceTickRef.current);
    };
  }, [onUpdated]);

  function ensureAdmin(): boolean {
    if (!isAdmin) {
      onRequireAdmin();
      return false;
    }
    return true;
  }

  async function copyText(text: string, which: 'uri' | 'code') {
    try {
      await navigator.clipboard.writeText(text);
      if (which === 'uri') {
        setCopiedUri(true);
        setTimeout(() => setCopiedUri(false), 1800);
      } else {
        setCopiedCode(true);
        setTimeout(() => setCopiedCode(false), 1800);
      }
    } catch {
      // clipboard blocked
    }
  }

  async function startOAuth(providerKey: 'github' | 'google') {
    if (!ensureAdmin()) return;
    setNotice(null);
    setBusy(true);
    try {
      const qs = new URLSearchParams({
        providerKey,
        label: oauthLabel.trim() || `${providerKey}-oauth`,
        ownership: oauthOwnership,
        shared: String(oauthShared),
      });
      const res = await apiFetch<{ url: string; redirectUri: string }>(`/api/oauth/url?${qs.toString()}`, {
        requireAdmin: true,
      });
      const popup = window.open(res.url, 'alo_oauth_popup', 'width=600,height=720,scrollbars=yes');
      if (!popup) {
        setNotice({ type: 'err', text: 'Popup was blocked by the browser. Allow popups for this origin and try again.' });
        return;
      }
      popupRef.current = popup;
      setOauthPending(true);
      if (closePollRef.current) window.clearInterval(closePollRef.current);
      closePollRef.current = window.setInterval(() => {
        if (!popupRef.current || popupRef.current.closed) {
          if (closePollRef.current) window.clearInterval(closePollRef.current);
          popupRef.current = null;
          setOauthPending(false);
        }
      }, 600);
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  function clearDeviceTimers() {
    if (devicePollRef.current) {
      window.clearTimeout(devicePollRef.current);
      devicePollRef.current = null;
    }
    if (deviceTickRef.current) {
      window.clearInterval(deviceTickRef.current);
      deviceTickRef.current = null;
    }
  }

  async function startDeviceFlow() {
    if (!ensureAdmin()) return;
    clearDeviceTimers();
    setNotice(null);
    setBusy(true);
    try {
      const session = await apiFetch<DeviceAuthSessionStart>('/api/oauth/device/start', {
        method: 'POST',
        body: JSON.stringify({
          label: deviceLabel.trim() || 'GitHub Device Account',
          ownership: deviceOwnership,
          shared: deviceShared,
        }),
        requireAdmin: true,
      });
      setDeviceSession(session);
      setDeviceStatus('pending');

      const updateTick = () => {
        const secs = Math.max(0, Math.floor((new Date(session.expiresAt).getTime() - Date.now()) / 1000));
        setDeviceCountdown(secs);
        if (secs <= 0) {
          clearDeviceTimers();
          setDeviceStatus('expired');
        }
      };
      updateTick();
      deviceTickRef.current = window.setInterval(updateTick, 1000);

      const schedulePoll = (waitSec: number) => {
        devicePollRef.current = window.setTimeout(async () => {
          try {
            const poll = await apiFetch<{ status: string; intervalSec: number; error: string | null }>(
              '/api/oauth/device/poll',
              {
                method: 'POST',
                body: JSON.stringify({ sessionId: session.sessionId }),
                requireAdmin: true,
              }
            );
            setDeviceStatus(poll.status);
            if (poll.status === 'authorized') {
              clearDeviceTimers();
              setNotice({ type: 'ok', text: 'Device authorized and encrypted credential saved to pool.' });
              onUpdated();
              return;
            }
            if (poll.status === 'pending') {
              schedulePoll(Math.max(5, poll.intervalSec || waitSec));
              return;
            }
            clearDeviceTimers();
            if (poll.error) setNotice({ type: 'err', text: poll.error });
          } catch (err) {
            clearDeviceTimers();
            setDeviceStatus('error');
            setNotice({ type: 'err', text: (err as Error).message });
          }
        }, waitSec * 1000);
      };
      schedulePoll(Math.max(5, session.intervalSec));
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function cancelDeviceFlow() {
    if (!deviceSession) return;
    clearDeviceTimers();
    try {
      await apiFetch('/api/oauth/device/cancel', {
        method: 'POST',
        body: JSON.stringify({ sessionId: deviceSession.sessionId }),
        requireAdmin: true,
      });
    } catch {
      // ignore
    }
    setDeviceStatus('cancelled');
    setDeviceSession(null);
  }

  async function runPostConnectValidation(credId: string | undefined, baseMessage: string) {
    if (!credId) {
      setNotice({ type: 'ok', text: baseMessage });
      return;
    }
    try {
      const val = await apiFetch<{
        steps: { step: string; status: 'passed' | 'warning' | 'failed' | 'skipped'; detail: string }[];
        credential?: { quota?: { state?: string } };
      }>(`/admin/credentials/${credId}/validate`, { method: 'POST', requireAdmin: true });
      const hasFail = val.steps.some((s) => s.status === 'failed');
      const stateLabel = val.credential?.quota?.state || 'UNKNOWN';
      const stepSummary = val.steps.map((s) => `${s.step}: ${s.status}`).join(' · ');
      setNotice({
        type: hasFail ? 'err' : 'ok',
        text: `${baseMessage} Validation (${stateLabel}): ${stepSummary}.`,
      });
    } catch (err) {
      setNotice({
        type: 'err',
        text: `${baseMessage} Post-connect validation failed: ${(err as Error).message}`,
      });
    }
  }

  async function submitApiKey(e: React.FormEvent) {
    e.preventDefault();
    if (!ensureAdmin()) return;
    setNotice(null);
    setBusy(true);
    try {
      const res = await apiFetch<{ credential?: { id?: string } }>('/admin/credentials/api-key', {
        method: 'POST',
        body: JSON.stringify({
          providerId: keyProviderId,
          label: keyLabel.trim(),
          apiKey: keyValue.trim(),
          ownership: keyOwnership,
          shared: keyShared,
          priority: keyPriority,
          weight: keyWeight,
        }),
        requireAdmin: true,
      });
      setKeyLabel('');
      setKeyValue('');
      await runPostConnectValidation(
        res.credential?.id,
        'API key encrypted via AES-256-GCM and added to the credential pool.'
      );
      onUpdated();
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function submitCliImport(e: React.FormEvent) {
    e.preventDefault();
    if (!ensureAdmin()) return;
    setNotice(null);
    setBusy(true);
    try {
      const res = await apiFetch<{ credential?: { id?: string } }>('/admin/credentials/cli-import', {
        method: 'POST',
        body: JSON.stringify({
          format: cliFormat,
          providerId: cliProviderId,
          label: cliLabel.trim(),
          rawJson: cliJson.trim(),
          ownership: cliOwnership,
          shared: cliShared,
        }),
        requireAdmin: true,
      });
      setCliLabel('');
      setCliJson('');
      await runPostConnectValidation(
        res.credential?.id,
        'CLI credential JSON validated, encrypted, and added to the pool.'
      );
      onUpdated();
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function submitLocalServer(e: React.FormEvent) {
    e.preventDefault();
    if (!ensureAdmin()) return;
    setNotice(null);
    setBusy(true);
    try {
      const res = await apiFetch<{ credential?: { id?: string } }>('/admin/credentials/local', {
        method: 'POST',
        body: JSON.stringify({
          engine: localEngine,
          label: localLabel.trim(),
          baseUrl: localUrl.trim(),
          priority: localPriority,
        }),
        requireAdmin: true,
      });
      await runPostConnectValidation(
        res.credential?.id,
        'Local no-auth endpoint registered.'
      );
      onUpdated();
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  function formatCountdown(sec: number) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-[#E2E8F0] dark:border-[#23304F] pb-5">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight text-[#101D50] dark:text-slate-100">
            Universal Auth Center
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Connect provider accounts via official OAuth 2.0 + PKCE, RFC 8628 device flow, encrypted API keys, explicit CLI exports, or local endpoints.
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
          <ShieldCheck className="h-4 w-4 text-[#1454B8] dark:text-[#60A5FA] shrink-0" />
          <span className="whitespace-nowrap">No password collection · No cookie scraping</span>
        </div>
      </div>

      {/* Callback URI summary bar */}
      <div className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
        <div className="min-w-0">
          <span className="text-slate-500 dark:text-slate-400">Registered OAuth Callback URL: </span>
          <span className="font-mono text-[#101D50] dark:text-slate-100 break-all">{oauthRedirectUri}</span>
        </div>
        <button
          type="button"
          onClick={() => copyText(oauthRedirectUri, 'uri')}
          className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300 hover:text-[#101D50] dark:hover:text-slate-100 whitespace-nowrap shrink-0"
        >
          {copiedUri ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
          {copiedUri ? 'Copied' : 'Copy Callback URL'}
        </button>
      </div>

      {notice && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs ${
            notice.type === 'ok'
              ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300'
              : 'border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-red-800 dark:text-red-300'
          }`}
        >
          {notice.text}
        </div>
      )}

      {/* 5 Auth Category Tabs */}
      <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#111830] border border-[#E2E8F0] dark:border-[#23304F] overflow-x-auto">
        {AUTH_TABS.map((t) => {
          const Icon = t.icon;
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setActiveTab(t.id);
                setNotice(null);
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                active
                  ? 'bg-white dark:bg-[#17213F] text-[#101D50] dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-[#101D50] dark:hover:text-slate-100'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* Category Panels */}
      <div className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] p-6">
        {activeTab === 'oauth' && (
          <div className="space-y-5">
            <div className="space-y-1">
              <h2 className="text-sm font-semibold text-[#101D50] dark:text-slate-100">
                Official OAuth 2.0 Authorization Code + PKCE (S256)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Opens the provider's official sign-in page in a popup window. State and nonce cookies are validated single-use before encrypting tokens server-side.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <label className="space-y-1 text-xs">
                <span className="font-medium text-slate-700 dark:text-slate-300">Account label</span>
                <input
                  value={oauthLabel}
                  onChange={(e) => setOauthLabel(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-white dark:bg-[#0B1020] text-[#101D50] dark:text-slate-100"
                  placeholder="Primary Account"
                />
              </label>
              <label className="space-y-1 text-xs">
                <span className="font-medium text-slate-700 dark:text-slate-300">Ownership scope</span>
                <select
                  value={oauthOwnership}
                  onChange={(e) => setOauthOwnership(e.target.value as CredentialOwnership)}
                  className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-white dark:bg-[#0B1020] text-[#101D50] dark:text-slate-100"
                >
                  <option value="platform">Platform pool</option>
                  <option value="organization">Organization</option>
                  <option value="user">Personal (isolated)</option>
                </select>
              </label>
              <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 pt-5">
                <input
                  type="checkbox"
                  checked={oauthShared}
                  onChange={(e) => setOauthShared(e.target.checked)}
                  className="rounded border-slate-300 dark:border-slate-600"
                />
                Allow sharing with authorized users
              </label>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
              <div className="rounded-lg border border-[#E2E8F0] dark:border-[#23304F] p-4 flex items-center justify-between gap-4">
                <div className="space-y-1">
                  <p className="text-sm font-medium text-[#101D50] dark:text-slate-100">Google OAuth</p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {envStatus.googleOAuthConfigured
                      ? 'Configured · Ready to authorize'
                      : 'Not configured · Requires GOOGLE_OAUTH_CLIENT_ID & SECRET'}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={busy || oauthPending}
                  onClick={() => startOAuth('google')}
                  className="px-3.5 py-2 text-xs font-medium rounded-lg bg-[#101D50] dark:bg-[#3B82F6] text-white hover:bg-[#17286A] dark:hover:bg-[#2563EB] disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  {oauthPending ? 'Waiting…' : 'Connect Google'}
                </button>
              </div>

              <div className="rounded-lg border border-[#E2E8F0] dark:border-[#23304F] p-4 flex items-center justify-between gap-4">
                <div className="space-y-1">
                  <p className="text-sm font-medium text-[#101D50] dark:text-slate-100">GitHub OAuth</p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {envStatus.githubOAuthConfigured
                      ? 'Configured · Ready to authorize'
                      : 'Not configured · Requires GITHUB_CLIENT_ID & SECRET'}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={busy || oauthPending}
                  onClick={() => startOAuth('github')}
                  className="px-3.5 py-2 text-xs font-medium rounded-lg bg-[#101D50] dark:bg-[#3B82F6] text-white hover:bg-[#17286A] dark:hover:bg-[#2563EB] disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  {oauthPending ? 'Waiting…' : 'Connect GitHub'}
                </button>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'device_code' && (
          <div className="space-y-5">
            <div className="space-y-1">
              <h2 className="text-sm font-semibold text-[#101D50] dark:text-slate-100">
                Official Device Authorization Flow (RFC 8628 — GitHub)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Start a short-lived device code, enter it on GitHub's official verification page, and the backend polls strictly within provider interval rules.
              </p>
            </div>

            {!deviceSession ? (
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <label className="space-y-1 text-xs">
                    <span className="font-medium text-slate-700 dark:text-slate-300">Account label</span>
                    <input
                      value={deviceLabel}
                      onChange={(e) => setDeviceLabel(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-white dark:bg-[#0B1020] text-[#101D50] dark:text-slate-100"
                    />
                  </label>
                  <label className="space-y-1 text-xs">
                    <span className="font-medium text-slate-700 dark:text-slate-300">Ownership</span>
                    <select
                      value={deviceOwnership}
                      onChange={(e) => setDeviceOwnership(e.target.value as CredentialOwnership)}
                      className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-white dark:bg-[#0B1020] text-[#101D50] dark:text-slate-100"
                    >
                      <option value="platform">Platform pool</option>
                      <option value="organization">Organization</option>
                      <option value="user">Personal</option>
                    </select>
                  </label>
                  <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 pt-5">
                    <input
                      type="checkbox"
                      checked={deviceShared}
                      onChange={(e) => setDeviceShared(e.target.checked)}
                      className="rounded border-slate-300 dark:border-slate-600"
                    />
                    Shared across authorized users
                  </label>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={startDeviceFlow}
                  className="px-4 py-2 text-xs font-medium rounded-lg bg-[#101D50] dark:bg-[#3B82F6] text-white hover:bg-[#17286A] dark:hover:bg-[#2563EB] disabled:opacity-50"
                >
                  Start GitHub Device Flow
                </button>
              </div>
            ) : (
              <div className="rounded-lg border border-[#E2E8F0] dark:border-[#23304F] bg-[#F6F8FC] dark:bg-[#0B1020] p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-xs text-slate-500 dark:text-slate-400">User verification code</p>
                    <div className="flex items-center gap-3 mt-1">
                      <span className="text-2xl font-mono font-semibold tracking-widest text-[#101D50] dark:text-slate-100 tabular-nums">
                        {deviceSession.userCode}
                      </span>
                      <button
                        type="button"
                        onClick={() => copyText(deviceSession.userCode, 'code')}
                        className="inline-flex items-center gap-1 text-xs text-[#1454B8] dark:text-[#60A5FA] hover:underline"
                      >
                        {copiedCode ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                        {copiedCode ? 'Copied' : 'Copy'}
                      </button>
                    </div>
                  </div>
                  <div className="text-right text-xs space-y-1">
                    <p className="font-medium text-[#101D50] dark:text-slate-100 capitalize">Status: {deviceStatus}</p>
                    <p className="font-mono text-slate-500 tabular-nums">Expires in {formatCountdown(deviceCountdown)}</p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#E2E8F0] dark:border-[#23304F]">
                  <a
                    href={deviceSession.verificationUri}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-[#1454B8] dark:text-[#60A5FA] hover:underline"
                  >
                    Open {deviceSession.verificationUri}
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                  <button
                    type="button"
                    onClick={cancelDeviceFlow}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-700 dark:text-red-400 border border-red-200 dark:border-red-900/60 rounded-lg hover:bg-red-50 dark:hover:bg-red-950/30"
                  >
                    <XCircle className="h-3.5 w-3.5" />
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {activeTab === 'api_key' && (
          <form onSubmit={submitApiKey} className="space-y-4">
            <div className="space-y-1">
              <h2 className="text-sm font-semibold text-[#101D50] dark:text-slate-100">
                Add Encrypted API-Key Credential to Pool
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Create keys directly on the official provider console, then store them here encrypted with AES-256-GCM for multi-account rotation.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              <label className="space-y-1 text-xs">
                <span className="font-medium text-slate-700 dark:text-slate-300">Provider</span>
                <select
                  value={keyProviderId}
                  onChange={(e) => setKeyProviderId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-white dark:bg-[#0B1020] text-[#101D50] dark:text-slate-100"
                >
                  {providers.map((p) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </select>
              </label>
              <label className="space-y-1 text-xs">
                <span className="font-medium text-slate-700 dark:text-slate-300">Account label</span>
                <input
                  required
                  value={keyLabel}
                  onChange={(e) => setKeyLabel(e.target.value)}
                  placeholder="OpenRouter Key #2"
                  className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-white dark:bg-[#0B1020] text-[#101D50] dark:text-slate-100"
                />
              </label>
              <label className="space-y-1 text-xs">
                <span className="font-medium text-slate-700 dark:text-slate-300">API key secret</span>
                <input
                  required
                  type="password"
                  value={keyValue}
                  onChange={(e) => setKeyValue(e.target.value)}
                  placeholder="sk-..."
                  autoComplete="off"
                  className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-white dark:bg-[#0B1020] font-mono text-[#101D50] dark:text-slate-100"
                />
              </label>
              <label className="space-y-1 text-xs">
                <span className="font-medium text-slate-700 dark:text-slate-300">Ownership</span>
                <select
                  value={keyOwnership}
                  onChange={(e) => setKeyOwnership(e.target.value as CredentialOwnership)}
                  className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-white dark:bg-[#0B1020] text-[#101D50] dark:text-slate-100"
                >
                  <option value="platform">Platform pool</option>
                  <option value="organization">Organization</option>
                  <option value="user">Personal</option>
                </select>
              </label>
              <label className="space-y-1 text-xs">
                <span className="font-medium text-slate-700 dark:text-slate-300">Priority (1 = highest)</span>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={keyPriority}
                  onChange={(e) => setKeyPriority(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-white dark:bg-[#0B1020] tabular-nums text-[#101D50] dark:text-slate-100"
                />
              </label>
              <label className="space-y-1 text-xs">
                <span className="font-medium text-slate-700 dark:text-slate-300">Rotation weight (1–10)</span>
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={keyWeight}
                  onChange={(e) => setKeyWeight(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-white dark:bg-[#0B1020] tabular-nums text-[#101D50] dark:text-slate-100"
                />
              </label>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={keyShared}
                  onChange={(e) => setKeyShared(e.target.checked)}
                  className="rounded border-slate-300 dark:border-slate-600"
                />
                Allow authorized users to route through this key
              </label>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 text-xs font-medium rounded-lg bg-[#101D50] dark:bg-[#3B82F6] text-white hover:bg-[#17286A] dark:hover:bg-[#2563EB] disabled:opacity-50"
              >
                Encrypt & Add Credential
              </button>
            </div>
          </form>
        )}

        {activeTab === 'cli_import' && (
          <form onSubmit={submitCliImport} className="space-y-4">
            <div className="space-y-1">
              <h2 className="text-sm font-semibold text-[#101D50] dark:text-slate-100">
                Explicit Official CLI Credential Import
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Paste an explicitly exported JSON credential from Gemini CLI or OpenCode. The gateway never scrapes browser cookies, keychains, or unrelated application files.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <label className="space-y-1 text-xs">
                <span className="font-medium text-slate-700 dark:text-slate-300">Format</span>
                <select
                  value={cliFormat}
                  onChange={(e) => setCliFormat(e.target.value as 'gemini_cli' | 'opencode')}
                  className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-white dark:bg-[#0B1020] text-[#101D50] dark:text-slate-100"
                >
                  <option value="gemini_cli">Gemini CLI JSON</option>
                  <option value="opencode">OpenCode auth.json entry</option>
                </select>
              </label>
              <label className="space-y-1 text-xs">
                <span className="font-medium text-slate-700 dark:text-slate-300">Target provider</span>
                <select
                  value={cliProviderId}
                  onChange={(e) => setCliProviderId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-white dark:bg-[#0B1020] text-[#101D50] dark:text-slate-100"
                >
                  {providers.map((p) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </select>
              </label>
              <label className="space-y-1 text-xs">
                <span className="font-medium text-slate-700 dark:text-slate-300">Account label</span>
                <input
                  required
                  value={cliLabel}
                  onChange={(e) => setCliLabel(e.target.value)}
                  placeholder="Imported Workstation CLI"
                  className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-white dark:bg-[#0B1020] text-[#101D50] dark:text-slate-100"
                />
              </label>
            </div>
            <label className="block space-y-1 text-xs">
              <span className="font-medium text-slate-700 dark:text-slate-300">Credential JSON</span>
              <textarea
                required
                rows={4}
                value={cliJson}
                onChange={(e) => setCliJson(e.target.value)}
                placeholder={
                  cliFormat === 'gemini_cli'
                    ? '{"access_token": "...", "refresh_token": "...", "account": "user@example.com"}'
                    : '{"access": "...", "refresh": "...", "accountId": "dev-cli"}'
                }
                className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-white dark:bg-[#0B1020] font-mono text-xs text-[#101D50] dark:text-slate-100"
              />
            </label>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-4 text-xs">
                <select
                  value={cliOwnership}
                  onChange={(e) => setCliOwnership(e.target.value as CredentialOwnership)}
                  className="px-2.5 py-1.5 rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-white dark:bg-[#0B1020] text-[#101D50] dark:text-slate-100"
                >
                  <option value="user">Personal</option>
                  <option value="organization">Organization</option>
                  <option value="platform">Platform</option>
                </select>
                <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={cliShared}
                    onChange={(e) => setCliShared(e.target.checked)}
                    className="rounded border-slate-300 dark:border-slate-600"
                  />
                  Shared
                </label>
              </div>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 text-xs font-medium rounded-lg bg-[#101D50] dark:bg-[#3B82F6] text-white hover:bg-[#17286A] dark:hover:bg-[#2563EB] disabled:opacity-50"
              >
                Validate & Import JSON
              </button>
            </div>
          </form>
        )}

        {activeTab === 'no_auth_local' && (
          <form onSubmit={submitLocalServer} className="space-y-4">
            <div className="space-y-1">
              <h2 className="text-sm font-semibold text-[#101D50] dark:text-slate-100">
                Connect Local No-Auth Inference Engine
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Register an Ollama, vLLM, or LM Studio endpoint running on your local host or private LAN. No external API key is required.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <label className="space-y-1 text-xs">
                <span className="font-medium text-slate-700 dark:text-slate-300">Engine</span>
                <select
                  value={localEngine}
                  onChange={(e) => {
                    const eng = e.target.value as 'ollama' | 'vllm' | 'lmstudio';
                    setLocalEngine(eng);
                    if (eng === 'ollama') {
                      setLocalLabel('Local Ollama Host');
                      setLocalUrl('http://127.0.0.1:11434');
                    } else if (eng === 'vllm') {
                      setLocalLabel('Local vLLM GPU Host');
                      setLocalUrl('http://127.0.0.1:8000');
                    } else {
                      setLocalLabel('LM Studio Workstation');
                      setLocalUrl('http://127.0.0.1:1234');
                    }
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-white dark:bg-[#0B1020] text-[#101D50] dark:text-slate-100"
                >
                  <option value="ollama">Ollama</option>
                  <option value="vllm">vLLM</option>
                  <option value="lmstudio">LM Studio</option>
                </select>
              </label>
              <label className="space-y-1 text-xs">
                <span className="font-medium text-slate-700 dark:text-slate-300">Display label</span>
                <input
                  required
                  value={localLabel}
                  onChange={(e) => setLocalLabel(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-white dark:bg-[#0B1020] text-[#101D50] dark:text-slate-100"
                />
              </label>
              <label className="space-y-1 text-xs">
                <span className="font-medium text-slate-700 dark:text-slate-300">Base URL</span>
                <input
                  required
                  value={localUrl}
                  onChange={(e) => setLocalUrl(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-white dark:bg-[#0B1020] font-mono text-[#101D50] dark:text-slate-100"
                />
              </label>
              <label className="space-y-1 text-xs">
                <span className="font-medium text-slate-700 dark:text-slate-300">Priority</span>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={localPriority}
                  onChange={(e) => setLocalPriority(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-white dark:bg-[#0B1020] tabular-nums text-[#101D50] dark:text-slate-100"
                />
              </label>
            </div>
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 text-xs font-medium rounded-lg bg-[#101D50] dark:bg-[#3B82F6] text-white hover:bg-[#17286A] dark:hover:bg-[#2563EB] disabled:opacity-50"
              >
                Register Local Endpoint
              </button>
            </div>
          </form>
        )}
      </div>

      {/* Provider Ecosystem Catalog */}
      <div className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E2E8F0] dark:border-[#23304F]">
          <h2 className="text-sm font-semibold text-[#101D50] dark:text-slate-100">Supported Provider Ecosystem</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Official authentication methods, free-tier eligibility notes, and compliance boundaries.
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#E2E8F0] dark:border-[#23304F] text-slate-500 dark:text-slate-400 font-medium">
                <th className="px-5 py-3">Provider</th>
                <th className="px-4 py-3">Auth Methods</th>
                <th className="px-4 py-3">Free-Tier & Quota Policy</th>
                <th className="px-5 py-3 text-right">Links</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EDF1F8] dark:divide-[#23304F]">
              {catalog.map((item) => (
                <tr key={item.id} className="align-top hover:bg-[#F6F8FC] dark:hover:bg-[#17213F]/30">
                  <td className="px-5 py-3.5">
                    <p className="font-medium text-[#101D50] dark:text-slate-100">{item.name}</p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">{item.category}</p>
                  </td>
                  <td className="px-4 py-3.5 text-slate-600 dark:text-slate-300">
                    {item.authMethods.map((m) => METHOD_LABEL[m]).join(' · ')}
                    {item.oauthProviderKey && (
                      <p className="text-[11px] mt-1 text-slate-500 dark:text-slate-400">
                        OAuth app: {item.oauthConfigured ? 'Configured' : 'Missing client credentials'}
                      </p>
                    )}
                  </td>
                  <td className="px-4 py-3.5 text-slate-600 dark:text-slate-400 max-w-md">
                    <p>{item.freeTierSummary}</p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-500 mt-1">{item.complianceNote}</p>
                  </td>
                  <td className="px-5 py-3.5 text-right whitespace-nowrap space-x-3">
                    <a
                      href={item.officialDocsUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="text-[#1454B8] dark:text-[#60A5FA] hover:underline"
                    >
                      Docs
                    </a>
                    <a
                      href={item.registrationUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="text-slate-700 dark:text-slate-300 hover:underline"
                    >
                      Register
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
