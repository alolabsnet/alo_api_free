/**
 * Platform foundation: integration/tool registries, quota-balance math,
 * approval transitions, and endpoint health probes.
 *
 * Verification honesty rule: registry records start at 'inspected' based on
 * repository evidence gathered 2026-12-27 (GitHub API metadata + shallow
 * clones for pocket-tts/v2/SignuDoc). A record may only move to
 * 'integration_verified' after a live probe or run succeeds against a real
 * endpoint, and to 'production_verified' only after production evidence.
 * An endpoint being configured never, by itself, implies verification.
 */
import type { IntegrationRecord, QuotaLedgerEntry, ToolRecord } from './types.ts';
import { fetchWithTimeout } from './httpClient.ts';

const INSPECTED_AT = '2026-12-27T00:00:00.000Z';

/** The seven mandatory upstream integrations, seeded with inspection evidence. */
export function seedIntegrations(): IntegrationRecord[] {
  const base = { endpoint: '', enabled: false, lastCheckedAt: null, lastCheckStatus: 'not_checked', updatedAt: INSPECTED_AT };
  return [
    {
      ...base,
      id: 'pocket-tts',
      name: 'Pocket TTS',
      repo: 'kyutai-labs/pocket-tts',
      surface: 'Voice Studio',
      boundary: 'Local worker sidecar. The gateway proxies TTS jobs to an admin-configured Pocket TTS FastAPI endpoint (pocket_tts.main:web_app); no upstream code is copied into the gateway.',
      license: 'MIT',
      verificationStatus: 'inspected',
      notes: 'Inspected via GitHub API + shallow clone (2026-12-27). Python API: TTSModel.generate_audio / generate_audio_stream; ships Typer CLI (`generate`) and FastAPI server. PyPI wheel pocket_tts 4.0.1 download verified. Live generation not run in the sandbox: torch>=2.5 CPU wheel index (download.pytorch.org) is outside the sandbox egress allowlist.',
    },
    {
      ...base,
      id: 'v2-video',
      name: 'V2',
      repo: 'agentnativeinc/v2',
      surface: 'Video Factory',
      boundary: 'CLI invoked inside approved Code Agent workspaces (v2 init/log/restore/diff/push/save). Project code flows through git; footage/renders stay in the v2 store.',
      license: 'MIT',
      verificationStatus: 'inspected',
      notes: 'Inspected via GitHub API + shallow clone of Go source (2026-12-27). Cobra commands confirmed: init, guide, log, diff, restore, push, branch, switch, save, add, status, review, comments. Requires Go toolchain and ffmpeg; neither is present in the sandbox, so no local CLI run was possible.',
    },
    {
      ...base,
      id: 'photocraft',
      name: 'PhotoCraft',
      repo: 'storytold/photocraft',
      surface: 'Image Studio',
      boundary: 'External native desktop editor. The gateway hands off PSD/project assets through workspace storage; PhotoCraft has no server component to embed.',
      license: 'Apache-2.0 (repository LICENSE-APACHE; project badge states MIT OR Apache-2.0)',
      verificationStatus: 'inspected',
      notes: 'Inspected via GitHub API (2026-12-27). Pure-Rust clean-room Photoshop reimplementation, early alpha, ~370 MB repository. No Rust toolchain in the sandbox and the GUI cannot run headless; integration is therefore a file-handoff contract only.',
    },
    {
      ...base,
      id: 'fluidvoice',
      name: 'FluidVoice',
      repo: 'altic-dev/FluidVoice',
      surface: 'Desktop Dictation',
      boundary: 'Separate GPL-3.0 desktop companion app. The gateway exposes streaming speech/cleanup-compatible HTTP endpoints only; no GPL code is incorporated into the gateway.',
      license: 'GPL-3.0',
      verificationStatus: 'inspected',
      notes: 'Inspected via GitHub API (2026-12-27). macOS Swift app with on-device STT (Fluid Speech models) plus Windows/iOS/Linux betas. Copyleft terms require a clean process/network boundary; embedding is deliberately not attempted.',
    },
    {
      ...base,
      id: 'freefall',
      name: 'Freefall',
      repo: 'walidboulanouar/freefall',
      surface: 'Computer Agent',
      boundary: 'External desktop computer-use agent configured to use the ALO gateway as its OpenAI-compatible model endpoint (canonical base: https://api.alolabs.net/v1). Gateway records approval-gated agent sessions.',
      license: 'MIT',
      verificationStatus: 'inspected',
      notes: 'Inspected via GitHub API (2026-12-27). Voice + screen agent (macOS/Windows/Linux) that works with any model endpoint, including local/OpenAI-compatible ones. Desktop GUI cannot run in the sandbox; gateway-side contract is the OpenAI-compatible API plus session audit.',
    },
    {
      ...base,
      id: 'affine',
      name: 'AFFiNE',
      repo: 'toeverything/AFFiNE',
      surface: 'Knowledge Workspace',
      boundary: 'Separate self-hosted AFFiNE deployment. The gateway provides OpenAI-compatible AI provider configuration; AFFiNE is not embedded (large monorepo, mixed license terms).',
      license: 'NOASSERTION (project LICENSE file; terms require review before any embedding or redistribution)',
      verificationStatus: 'inspected',
      notes: 'Inspected via GitHub API (2026-12-27). TypeScript/Rust monorepo (~473 MB, canary default branch), CRDT-based local-first workspace. License is not a standard SPDX identifier, so embedding is blocked pending owner license review; API-boundary integration only.',
    },
    {
      ...base,
      id: 'signudoc',
      name: 'SignuDoc',
      repo: 'NYLLON-SOFTWARE/SignuDoc',
      surface: 'E-Sign',
      boundary: 'Separate self-hosted Next.js service (docker compose database + migrations). The gateway links to and records signing sessions; deploying to Vercel/Neon/Resend is an external-account action that requires explicit owner approval.',
      license: 'MIT',
      verificationStatus: 'inspected',
      notes: 'Inspected via GitHub API + shallow clone (2026-12-27). Next.js app with better-auth and @signpdf signing; scripts dev/build/start and db:migrate confirmed from package.json. Not deployed from this environment (external account action).',
    },
  ];
}

/** Built-in tools executed by the AgentOS orchestrator. All are real, local implementations. */
export function seedTools(): ToolRecord[] {
  const now = INSPECTED_AT;
  const mk = (t: Omit<ToolRecord, 'createdAt' | 'enabled' | 'endpoint'>): ToolRecord => ({
    ...t,
    enabled: true,
    endpoint: '',
    createdAt: now,
  });
  return [
    mk({ id: 'tool_workspace_write', name: 'workspace.write', kind: 'builtin', requiresApproval: false, description: 'Write a file inside a Code Agent workspace (path-contained, size-capped).' }),
    mk({ id: 'tool_workspace_verify', name: 'workspace.verify', kind: 'builtin', requiresApproval: false, description: 'Independently run npm test and npm run lint in a workspace and record the evidence.' }),
    mk({ id: 'tool_codeagent_run', name: 'codeagent.run', kind: 'builtin', requiresApproval: true, description: 'Run a fixed-argv allowlisted command (node/git/npm checks) inside a Code Agent workspace.' }),
    mk({ id: 'tool_integration_healthcheck', name: 'integration.healthcheck', kind: 'builtin', requiresApproval: false, description: 'Probe a registered integration endpoint over HTTP and record reachability.' }),
    mk({ id: 'tool_agentos_delegate', name: 'agentos.delegate', kind: 'builtin', requiresApproval: false, description: 'Create and execute a child AgentOS run from within a run (depth-bounded, approval rules still apply).' }),
  ];
}

export interface QuotaBalance {
  apiKeyId: string;
  grantedTokens: number;
  consumedTokens: number;
  adjustmentTokens: number;
  netTokens: number;
  entries: number;
}

/**
 * Pure balance computation over the append-only ledger.
 * - granted:    grant + refund entries (positive deltas)
 * - consumed:   absolute value of consume entries (positive number reported)
 * - adjustment: signed sum of manual adjustments
 * - net:        signed sum of every entry (the authoritative balance)
 */
export function computeQuotaBalances(entries: QuotaLedgerEntry[]): Map<string, QuotaBalance> {
  const balances = new Map<string, QuotaBalance>();
  for (const entry of entries) {
    let bal = balances.get(entry.apiKeyId);
    if (!bal) {
      bal = { apiKeyId: entry.apiKeyId, grantedTokens: 0, consumedTokens: 0, adjustmentTokens: 0, netTokens: 0, entries: 0 };
      balances.set(entry.apiKeyId, bal);
    }
    bal.entries += 1;
    bal.netTokens += entry.deltaTokens;
    if (entry.kind === 'grant' || entry.kind === 'refund') bal.grantedTokens += entry.deltaTokens;
    else if (entry.kind === 'consume') bal.consumedTokens += Math.abs(entry.deltaTokens);
    else if (entry.kind === 'adjustment') bal.adjustmentTokens += entry.deltaTokens;
  }
  return balances;
}

/** Only pending approvals may be decided; decisions are terminal. */
export function isApprovalTransitionValid(from: string, to: string): boolean {
  return from === 'pending' && (to === 'approved' || to === 'rejected');
}

function isLoopbackHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '[::1]';
}

export type EndpointProbeStatus = 'unconfigured' | 'reachable' | 'unreachable' | 'invalid_endpoint';

export interface EndpointProbeResult {
  status: EndpointProbeStatus;
  detail: string;
  httpStatus: number | null;
  checkedAt: string;
}

/**
 * Real HTTP reachability probe for admin-configured integration/tool
 * endpoints. Loopback workers (e.g. a local Pocket TTS server) are allowed
 * explicitly; cloud metadata and other private hosts stay blocked by the
 * shared safe-fetch client.
 */
export async function probeHttpEndpoint(endpoint: string, timeoutMs = 5000): Promise<EndpointProbeResult> {
  const checkedAt = new Date().toISOString();
  const trimmed = (endpoint || '').trim();
  if (!trimmed) {
    return { status: 'unconfigured', detail: 'No endpoint configured for this entry.', httpStatus: null, checkedAt };
  }
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return { status: 'invalid_endpoint', detail: 'Endpoint is not a valid URL.', httpStatus: null, checkedAt };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { status: 'invalid_endpoint', detail: `Unsupported protocol ${url.protocol}; use http or https.`, httpStatus: null, checkedAt };
  }
  try {
    const res = await fetchWithTimeout(url.toString(), {
      method: 'GET',
      timeoutMs,
      allowPrivateHosts: isLoopbackHost(url.hostname),
    });
    return {
      status: res.ok ? 'reachable' : 'unreachable',
      detail: `HTTP ${res.status} from ${url.hostname}`,
      httpStatus: res.status,
      checkedAt,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Probe failed.';
    return {
      status: 'unreachable',
      detail: message.slice(0, 300),
      httpStatus: null,
      checkedAt,
    };
  }
}

export async function healthCheckIntegration(record: IntegrationRecord): Promise<EndpointProbeResult> {
  return probeHttpEndpoint(record.endpoint);
}
