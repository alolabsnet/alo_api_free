import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  discoveryReferences,
  discoverySummary,
  loadDiscoveryRegistry,
  syncDiscoveryRegistry,
} from '../../src/server/discoveryRegistry.ts';

function temporaryRegistry(t: { after: (fn: () => void) => void }): string {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'alo-discovery-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return path.join(directory, 'sources.json');
}

test('all supplied source references are retained with unique identities', () => {
  const references = discoveryReferences();
  assert.equal(references.length, 28);
  const registry = loadDiscoveryRegistry(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'alo-discovery-empty-')), 'missing.json'));
  assert.equal(registry.length, references.length);
  assert.equal(new Set(registry.map((source) => source.identityKey)).size, registry.length);
  for (const reference of references) {
    assert.ok(registry.some((source) => source.originalReferences.includes(reference.original)), reference.original);
  }
  assert.ok(registry.some((source) => source.originalReferences.includes('Prince-Mendiratta/BotsApp.git')));
  assert.ok(registry.some((source) => source.originalReferences.includes('upwind.io')));
  assert.ok(registry.some((source) => source.url === 'https://docs.upwind.io/public/introduction/upwind-cloud-security-platform'));
});

test('repository sync records metadata and license review without approving dependencies', async (t) => {
  const filePath = temporaryRegistry(t);
  const requested: string[] = [];
  const fetchImpl = async (input: string | URL | Request): Promise<Response> => {
    const url = String(input);
    requested.push(url);
    const repository = url.split('/repos/')[1] || '';
    if (repository.toLowerCase().includes('t3code')) {
      return new Response(JSON.stringify({ message: 'rate limited' }), { status: 403 });
    }
    if (repository.toLowerCase().includes('orca')) {
      return new Response(JSON.stringify({ full_name: repository, license: { spdx_id: 'NOASSERTION', name: 'Other' } }), { status: 200 });
    }
    return new Response(JSON.stringify({
      full_name: repository,
      stargazers_count: 42,
      default_branch: 'main',
      pushed_at: '2026-12-01T00:00:00Z',
      html_url: `https://github.com/${repository}`,
      license: { spdx_id: 'MIT', name: 'MIT License', url: 'https://choosealicense.com/licenses/mit/' },
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const report = await syncDiscoveryRegistry({ filePath, fetchImpl });
  assert.equal(report.checked, 19);
  assert.equal(report.verified, 18);
  assert.equal(report.rateLimited, 1);
  assert.equal(requested.length, 19);
  const sources = loadDiscoveryRegistry(filePath);
  assert.equal(sources.length, 28);
  assert.equal(new Set(sources.map((source) => source.identityKey)).size, 28);
  const mit = sources.find((source) => source.repository?.toLowerCase() === 'mlflow/mlflow');
  assert.equal(mit?.license, 'MIT');
  assert.equal(mit?.licenseStatus, 'verified');
  assert.equal(mit?.integrationStatus, 'awaiting_license_review');
  const unknown = sources.find((source) => source.repository?.toLowerCase() === 'stablyai/orca');
  assert.equal(unknown?.licenseStatus, 'review_required');
  assert.equal(unknown?.integrationStatus, 'not_approved');
  const limited = sources.find((source) => source.repository?.toLowerCase() === 'pingdotgg/t3code');
  assert.equal(limited?.metadataStatus, 'rate_limited');
  assert.equal(limited?.licenseStatus, 'unknown');
  const profile = sources.find((source) => source.profile === 'wb14123');
  assert.equal(profile?.metadataStatus, 'not_checked');
  assert.equal(profile?.integrationStatus, 'not_approved');
  assert.ok(discoverySummary(sources).total >= 28);
});
