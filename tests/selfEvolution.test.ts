import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { GatewayDatabaseState } from '../src/server/types.ts';
import {
  buildSelfEvolutionStatus,
  createEvolutionProposal,
  decideEvolutionProposal,
  RESEARCH_PATTERNS,
  scanProposedCode,
  validateProposalTargetPath,
  verifyEvolutionProposal,
} from '../src/server/selfEvolutionEngine.ts';

function makeState(): GatewayDatabaseState {
  return {
    version: 1,
    providers: [],
    models: [],
    routingPolicy: {} as GatewayDatabaseState['routingPolicy'],
    apiKeys: [],
    providerCredentials: [],
    circuitBreakers: [],
    requestLogs: [],
    validationRuns: [],
    auditEvents: [],
    releaseGates: [],
    adminAuth: null,
    credentialPool: [],
    rotationEvents: [],
    rotationSettings: {} as GatewayDatabaseState['rotationSettings'],
    ecosystemResources: [],
    ecosystemAccounts: [],
    ecosystemSubmissions: [],
    evolutionProposals: [],
    reflexionLessons: [],
    verifiedSkills: [],
  } as unknown as GatewayDatabaseState;
}

test('RESEARCH_PATTERNS contains all 15 verified HTTPS references without truncation', () => {
  assert.equal(RESEARCH_PATTERNS.length, 15);
  const urls = new Set(RESEARCH_PATTERNS.map((p) => p.url));
  assert.equal(urls.size, 15);
  for (const p of RESEARCH_PATTERNS) {
    assert.ok(p.url.startsWith('https://'), `Expected https URL for ${p.id}`);
    assert.ok(!p.url.includes('...'), `URL must not be truncated: ${p.url}`);
  }
});

test('Protected paths and unsafe code patterns are blocked before execution', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'alo-evo-test-'));
  const prevRoot = process.env.ALO_CODE_WORKSPACE_ROOT;
  process.env.ALO_CODE_WORKSPACE_ROOT = tmpRoot;
  try {
    assert.equal(validateProposalTargetPath('../server.ts').valid, false);
    assert.equal(validateProposalTargetPath('.env').valid, false);
    assert.equal(validateProposalTargetPath('src/server/store.ts').valid, false);
    assert.equal(validateProposalTargetPath('data/gateway-state.json').valid, false);
    assert.equal(validateProposalTargetPath('skills/safeHelper.mjs').valid, true);

    assert.ok(scanProposedCode('eval("1+1")').length > 0);
    assert.ok(scanProposedCode('import cp from "child_process";').length > 0);
    assert.ok(scanProposedCode('const k = process.env.GEMINI_API_KEY;').length > 0);
    assert.ok(scanProposedCode('const disableAuth = true;').length > 0);

    const state = makeState();
    const bad = createEvolutionProposal(state, {
      title: 'Unsafe eval test',
      patternId: 'codeact',
      workspaceId: 'sandbox-sec',
      targetRelPath: 'skills/bad.mjs',
      proposedCode: 'export const x = eval("2+2");',
      rationale: 'Should be blocked',
      createdBy: 'test-admin',
    });
    const verifiedBad = await verifyEvolutionProposal(state, bad.id, 'test-admin');
    assert.equal(verifiedBad.status, 'verification_failed');
    assert.ok(verifiedBad.verification && !verifiedBad.verification.passed);
    assert.equal(state.reflexionLessons?.length, 1);
    assert.equal(state.reflexionLessons?.[0].outcome, 'failed');

    await assert.rejects(
      () => decideEvolutionProposal(state, bad.id, { action: 'approve', actor: 'test-admin' }),
      /Only externally verified proposals/
    );
  } finally {
    if (prevRoot === undefined) delete process.env.ALO_CODE_WORKSPACE_ROOT;
    else process.env.ALO_CODE_WORKSPACE_ROOT = prevRoot;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('Full verified sandbox evolution lifecycle: draft -> verify -> approve -> skill -> rollback', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'alo-evo-ok-'));
  const prevRoot = process.env.ALO_CODE_WORKSPACE_ROOT;
  process.env.ALO_CODE_WORKSPACE_ROOT = tmpRoot;
  try {
    const state = makeState();
    const proposal = createEvolutionProposal(state, {
      title: 'Summary formatter skill',
      patternId: 'voyager',
      workspaceId: 'sandbox-ok',
      targetRelPath: 'skills/format.mjs',
      proposedCode: 'export function formatSummary(ok, total) { return `${ok}/${total} ok`; }\n',
      rationale: 'Reusable formatting helper',
      requestedAdminAction: 'audit_security_posture',
      createdBy: 'test-admin',
    });
    assert.equal(proposal.status, 'draft');

    await assert.rejects(
      () => decideEvolutionProposal(state, proposal.id, { action: 'approve', actor: 'test-admin' }),
      /Only externally verified proposals/
    );

    const verified = await verifyEvolutionProposal(state, proposal.id, 'test-admin');
    assert.equal(verified.status, 'awaiting_admin_approval');
    assert.equal(verified.verification?.passed, true);
    assert.equal(verified.verification?.syntaxChecked, true);

    const approved = await decideEvolutionProposal(state, proposal.id, {
      action: 'approve',
      actor: 'super-admin',
      note: 'Looks safe and clean',
    });
    assert.equal(approved.status, 'approved_applied');
    assert.ok(approved.decision?.executedActionResult?.includes('Security posture snapshot'));
    assert.equal(state.verifiedSkills?.length, 1);
    assert.equal(state.verifiedSkills?.[0].name, 'Summary formatter skill');

    const status = buildSelfEvolutionStatus(state);
    assert.equal(status.counts.totalPatterns, 15);
    assert.equal(status.counts.approvedSkills, 1);

    const sandboxFile = path.join(tmpRoot, 'sandbox-ok', 'skills', 'format.mjs');
    assert.equal(fs.existsSync(sandboxFile), true);

    const rolled = await decideEvolutionProposal(state, proposal.id, {
      action: 'rollback',
      actor: 'super-admin',
    });
    assert.equal(rolled.status, 'rolled_back');
    assert.equal(fs.existsSync(sandboxFile), false);
  } finally {
    if (prevRoot === undefined) delete process.env.ALO_CODE_WORKSPACE_ROOT;
    else process.env.ALO_CODE_WORKSPACE_ROOT = prevRoot;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
