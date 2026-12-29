import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

/**
 * Source discovery is deliberately separate from provider activation.
 * A repository being present (or having a license) never makes it an approved
 * ALO dependency. The registry retains the original references and records
 * metadata/license verification independently.
 */

export const DISCOVERY_WINDOW = Object.freeze({
  start: '2026-09-28',
  end: '2026-12-28',
});

export type DiscoveryKind = 'repository' | 'profile' | 'website' | 'docs';
export type DiscoveryMetadataStatus = 'not_checked' | 'verified' | 'rate_limited' | 'unavailable' | 'invalid';
export type DiscoveryLicenseStatus = 'not_applicable' | 'unknown' | 'review_required' | 'verified';

export interface DiscoveryReference {
  original: string;
  url: string;
  kind: DiscoveryKind;
  name: string;
  repository?: string;
  profile?: string;
}

export interface DiscoverySourceRecord {
  id: string;
  identityKey: string;
  name: string;
  url: string;
  kind: DiscoveryKind;
  originalReferences: string[];
  repository: string | null;
  profile: string | null;
  disposition: 'reference' | 'candidate';
  integrationStatus: 'not_approved' | 'awaiting_license_review' | 'approved_for_review';
  metadataStatus: DiscoveryMetadataStatus;
  licenseStatus: DiscoveryLicenseStatus;
  license: string | null;
  licenseUrl: string | null;
  stars: number | null;
  defaultBranch: string | null;
  pushedAt: string | null;
  httpStatus: number | null;
  checkedAt: string | null;
  discoveryWindow: { start: string; end: string } | null;
  notes: string;
}

const repo = (original: string, name: string): DiscoveryReference => ({
  original,
  url: `https://github.com/${original.replace(/\.git$/i, '')}`,
  kind: 'repository',
  name,
  repository: original.replace(/\.git$/i, ''),
});

// These are references, not dependency approvals. Keep the original spelling
// (including .git and profile query strings) for traceability.
const REFERENCES: DiscoveryReference[] = [
  repo('Prince-Mendiratta/BotsApp.git', 'BotsApp'),
  { original: 'orgs/OpenIPC/repositories', url: 'https://github.com/orgs/OpenIPC/repositories', kind: 'profile', name: 'OpenIPC organization repositories', profile: 'orgs/OpenIPC' },
  { original: 'wb14123?tab=repositories', url: 'https://github.com/wb14123?tab=repositories', kind: 'profile', name: 'wb14123 repositories', profile: 'wb14123' },
  { original: 'lipis?tab=repositories', url: 'https://github.com/lipis?tab=repositories', kind: 'profile', name: 'lipis repositories', profile: 'lipis' },
  { original: 'orgs/MiniMax-AI/repositories', url: 'https://github.com/orgs/MiniMax-AI/repositories', kind: 'profile', name: 'MiniMax-AI organization repositories', profile: 'orgs/MiniMax-AI' },
  { original: 'Anil-matcha?tab=repositories', url: 'https://github.com/Anil-matcha?tab=repositories', kind: 'profile', name: 'Anil-matcha repositories', profile: 'Anil-matcha' },
  { original: 'EricTechPro?tab=repositories', url: 'https://github.com/EricTechPro?tab=repositories', kind: 'profile', name: 'EricTechPro repositories', profile: 'EricTechPro' },
  { original: 'elie222?tab=repositories', url: 'https://github.com/elie222?tab=repositories', kind: 'profile', name: 'elie222 repositories', profile: 'elie222' },
  { original: 'upwind.io', url: 'https://www.upwind.io', kind: 'website', name: 'Upwind', profile: null },
  { original: 'https://docs.upwind.io/public/introduction/upwind-cloud-security-platform', url: 'https://docs.upwind.io/public/introduction/upwind-cloud-security-platform', kind: 'docs', name: 'Upwind documentation', profile: null },
  repo('morluto/rea', 'rea'),
  repo('pingdotgg/t3code', 't3code'),
  repo('stablyai/orca', 'orca'),
  repo('ccch1mneyyy/dsh-Go', 'dsh-Go'),
  repo('mattpocock/skills', 'skills'),
  repo('GoogleChrome/modern-web-guidance', 'modern-web-guidance'),
  repo('cloudflare/security-audit-skill', 'security-audit-skill'),
  repo('alibaba/open-code-review', 'open-code-review'),
  repo('future-agi/future-agi', 'future-agi'),
  repo('thesysdev/openui', 'openui'),
  repo('Thysrael/Horizon', 'Horizon'),
  repo('0x0funky/agent-sprite-forge', 'agent-sprite-forge'),
  repo('nextlevelbuilder/ui-ux-pro-max-skill', 'ui-ux-pro-max-skill'),
  repo('kalil0321/reverse-api-engineer', 'reverse-api-engineer'),
  repo('google-gemini/demolab', 'demolab'),
  repo('opendatalab/MinerU', 'MinerU'),
  repo('mlflow/mlflow', 'mlflow'),
  repo('PrefectHQ/fastmcp', 'fastmcp'),
];

export function discoveryReferences(): DiscoveryReference[] {
  return REFERENCES.map((reference) => ({ ...reference }));
}

function lower(value: string): string {
  return value.trim().toLowerCase();
}

export function discoveryIdentity(reference: DiscoveryReference): string {
  if (reference.repository) return `github:repository:${lower(reference.repository)}`;
  if (reference.profile) {
    const profile = lower(reference.profile).replace(/^orgs\//, 'org:');
    return `github:profile:${profile}`;
  }
  try {
    const url = new URL(reference.url);
    return `url:${lower(url.hostname)}${url.pathname === '/' ? '' : lower(url.pathname)}`;
  } catch {
    return `url:${lower(reference.url)}`;
  }
}

function initialRecord(reference: DiscoveryReference): DiscoverySourceRecord {
  const identityKey = discoveryIdentity(reference);
  const isCandidate = reference.kind === 'repository' && reference.original !== 'Prince-Mendiratta/BotsApp.git';
  return {
    id: `discovery_${crypto.createHash('sha256').update(identityKey).digest('hex').slice(0, 16)}`,
    identityKey,
    name: reference.name,
    url: reference.url,
    kind: reference.kind,
    originalReferences: [reference.original, reference.url],
    repository: reference.repository || null,
    profile: reference.profile || null,
    disposition: isCandidate ? 'candidate' : 'reference',
    integrationStatus: 'not_approved',
    metadataStatus: 'not_checked',
    licenseStatus: reference.kind === 'repository' ? 'unknown' : 'not_applicable',
    license: null,
    licenseUrl: null,
    stars: null,
    defaultBranch: null,
    pushedAt: null,
    httpStatus: null,
    checkedAt: null,
    discoveryWindow: isCandidate ? { ...DISCOVERY_WINDOW } : null,
    notes: isCandidate
      ? 'Discovery candidate only; no dependency, account, quota, or capability approval is implied.'
      : 'Supplied reference retained; review before integration.',
  };
}

function defaultRegistryPath(): string {
  const directory = process.env.ALO_DISCOVERY_DATA_DIR?.trim() || process.env.ALO_GATEWAY_DATA_DIR?.trim() || path.resolve(process.cwd(), 'data');
  return path.join(path.resolve(directory), 'discovery-sources.json');
}

function normalizeRecord(record: DiscoverySourceRecord): DiscoverySourceRecord {
  return {
    ...record,
    originalReferences: Array.isArray(record.originalReferences) ? [...new Set(record.originalReferences)] : [record.url],
    discoveryWindow: record.discoveryWindow ? { ...record.discoveryWindow } : null,
  };
}

export function loadDiscoveryRegistry(filePath = defaultRegistryPath()): DiscoverySourceRecord[] {
  if (!fs.existsSync(filePath)) return discoveryReferences().map((reference) => initialRecord(reference));
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as { sources?: DiscoverySourceRecord[] };
    if (!Array.isArray(parsed.sources)) throw new Error('Discovery registry has no sources array.');
    const byIdentity = new Map<string, DiscoverySourceRecord>();
    for (const raw of parsed.sources) {
      if (!raw || typeof raw.identityKey !== 'string') continue;
      byIdentity.set(raw.identityKey, normalizeRecord(raw));
    }
    // Add newly supplied references without discarding existing review state.
    for (const reference of discoveryReferences()) {
      const identity = discoveryIdentity(reference);
      if (!byIdentity.has(identity)) byIdentity.set(identity, initialRecord(reference));
      else {
        const existing = byIdentity.get(identity)!;
        existing.originalReferences = [...new Set([...existing.originalReferences, reference.original, reference.url])];
      }
    }
    return [...byIdentity.values()];
  } catch (error) {
    // Never overwrite a corrupt registry with a fresh manifest. The operator
    // must restore or explicitly reconcile the preserved file.
    throw new Error(`Discovery registry is unreadable; refusing to overwrite it: ${error instanceof Error ? error.message.slice(0, 180) : 'unknown error'}`);
  }
}

function saveDiscoveryRegistry(filePath: string, sources: DiscoverySourceRecord[]): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const temporary = `${filePath}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(temporary, JSON.stringify({ version: 1, sources }, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(temporary, filePath);
  } catch (error) {
    try { fs.rmSync(temporary, { force: true }); } catch { /* best effort */ }
    throw new Error(`Unable to persist discovery registry: ${error instanceof Error ? error.message : 'unknown filesystem error'}`);
  }
}

interface GitHubRepositoryPayload {
  full_name?: string;
  stargazers_count?: number;
  default_branch?: string;
  pushed_at?: string;
  html_url?: string;
  license?: { spdx_id?: string; name?: string; url?: string } | null;
}

function metadataFromRepository(record: DiscoverySourceRecord, payload: GitHubRepositoryPayload, checkedAt: string): void {
  record.metadataStatus = 'verified';
  record.httpStatus = 200;
  record.checkedAt = checkedAt;
  record.stars = typeof payload.stargazers_count === 'number' ? payload.stargazers_count : null;
  record.defaultBranch = typeof payload.default_branch === 'string' ? payload.default_branch : null;
  record.pushedAt = typeof payload.pushed_at === 'string' ? payload.pushed_at : null;
  if (payload.html_url) record.url = payload.html_url;
  const spdx = payload.license?.spdx_id?.trim();
  const licenseName = payload.license?.name?.trim();
  record.license = spdx && spdx !== 'NOASSERTION' ? spdx : licenseName || null;
  record.licenseUrl = payload.license?.url || null;
  record.licenseStatus = !record.license || record.license === 'NOASSERTION' || /other|unknown/i.test(record.license)
    ? 'review_required'
    : 'verified';
  record.integrationStatus = record.licenseStatus === 'verified' ? 'awaiting_license_review' : 'not_approved';
  record.notes = record.licenseStatus === 'verified'
    ? `GitHub metadata and SPDX ${record.license} verified; commercial-use, security, maintenance, and legal review remain required.`
    : 'GitHub metadata verified, but the license is missing or requires manual review; integration is not approved.';
}

const execFileAsync = promisify(execFile);

async function curlGitHubMetadata(url: string): Promise<Response> {
  if (!/^https:\/\/api\.github\.com\/repos\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(url)) {
    throw new Error('Refusing a non-GitHub metadata URL.');
  }
  const { stdout } = await execFileAsync('curl', [
    '-sS', '--max-time', '20', '--max-redirs', '0',
    '-H', 'Accept: application/vnd.github+json',
    '-H', 'User-Agent: ALO-Labs-Discovery-Registry/1.0',
    '-H', 'X-GitHub-Api-Version: 2022-11-28',
    '-w', '\\n%{http_code}', url,
  ], { encoding: 'utf8', timeout: 22_000, maxBuffer: 2 * 1024 * 1024 });
  const match = /\n(\d{3})$/.exec(stdout);
  if (!match) throw new Error('curl returned no HTTP status.');
  const status = Number(match[1]);
  const body = stdout.slice(0, match.index);
  return new Response(body, { status, headers: { 'content-type': 'application/json' } });
}

async function fetchGitHubMetadata(url: string, fetchImpl: typeof fetch, allowCurlFallback: boolean): Promise<Response> {
  const init: RequestInit = {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'ALO-Labs-Discovery-Registry/1.0', 'X-GitHub-Api-Version': '2022-11-28' },
    signal: AbortSignal.timeout(15_000),
  };
  try {
    return await fetchImpl(url, init);
  } catch (error) {
    if (!allowCurlFallback) throw error;
    // Some isolated sandboxes permit curl but not Node's undici transport.
    // This fallback is restricted to the fixed GitHub API origin and never
    // executes repository code or forwards credentials.
    return curlGitHubMetadata(url);
  }
}

/**
 * Verify repository metadata through GitHub's public API. No repository code is
 * downloaded or executed. Profile/site references are retained as references,
 * not represented as live-verified integrations.
 */
export async function syncDiscoveryRegistry(options: {
  filePath?: string;
  fetchImpl?: typeof fetch;
  now?: () => Date;
} = {}): Promise<{ sources: DiscoverySourceRecord[]; checked: number; verified: number; rateLimited: number; unavailable: number }> {
  const filePath = options.filePath || defaultRegistryPath();
  const fetchImpl = options.fetchImpl || fetch;
  const now = options.now || (() => new Date());
  const byIdentity = new Map(loadDiscoveryRegistry(filePath).map((record) => [record.identityKey, record]));
  let checked = 0;
  let verified = 0;
  let rateLimited = 0;
  let unavailable = 0;

  for (const reference of discoveryReferences()) {
    const identity = discoveryIdentity(reference);
    const record = byIdentity.get(identity) || initialRecord(reference);
    byIdentity.set(identity, record);
    if (!reference.repository) continue;
    checked += 1;
    const apiUrl = `https://api.github.com/repos/${reference.repository}`;
    try {
      const response = await fetchGitHubMetadata(apiUrl, fetchImpl, !options.fetchImpl);
      record.httpStatus = response.status;
      record.checkedAt = now().toISOString();
      if (response.status === 200) {
        const payload = await response.json() as GitHubRepositoryPayload;
        metadataFromRepository(record, payload, record.checkedAt);
        verified += 1;
      } else if (response.status === 403 || response.status === 429) {
        record.metadataStatus = 'rate_limited';
        record.licenseStatus = 'unknown';
        record.notes = 'GitHub API rate limited; metadata and license remain unverified.';
        rateLimited += 1;
      } else {
        record.metadataStatus = 'unavailable';
        record.licenseStatus = 'unknown';
        record.notes = `GitHub metadata request returned HTTP ${response.status}; integration remains unapproved.`;
        unavailable += 1;
      }
    } catch (error) {
      record.metadataStatus = 'unavailable';
      record.licenseStatus = 'unknown';
      record.checkedAt = now().toISOString();
      record.notes = `GitHub metadata request failed: ${error instanceof Error ? error.message.slice(0, 240) : 'unknown error'}`;
      unavailable += 1;
    }
  }

  const sources = [...byIdentity.values()].map(normalizeRecord);
  saveDiscoveryRegistry(filePath, sources);
  return { sources, checked, verified, rateLimited, unavailable };
}

export function discoverySummary(sources: DiscoverySourceRecord[]): Record<string, number> {
  return sources.reduce<Record<string, number>>((summary, source) => {
    summary.total = (summary.total || 0) + 1;
    summary[source.disposition] = (summary[source.disposition] || 0) + 1;
    summary[`metadata_${source.metadataStatus}`] = (summary[`metadata_${source.metadataStatus}`] || 0) + 1;
    summary[`license_${source.licenseStatus}`] = (summary[`license_${source.licenseStatus}`] || 0) + 1;
    return summary;
  }, {});
}
