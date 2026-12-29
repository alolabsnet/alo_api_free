import test from 'node:test';
import assert from 'node:assert/strict';
import type { GatewayDatabaseState } from '../../src/server/types.ts';
import { buildCapabilityGroups } from '../../src/server/capabilityGroups.ts';
import {
  IntelligenceError,
  createKnowledgeDocument,
  createOrchestratedTask,
  evaluateSkill,
  registerSkill,
  reviewSkill,
  searchKnowledge,
} from '../../src/server/intelligenceService.ts';

function state(): GatewayDatabaseState {
  const timestamp = new Date().toISOString();
  return {
    agents: [{
      id: 'agent_test', name: 'Test agent', modelAlias: 'model_test', toolIds: ['tool_test'],
      requiresApproval: false, status: 'active', capabilities: ['chat'], createdAt: timestamp, updatedAt: timestamp,
    }],
    tools: [{
      id: 'tool_test', name: 'integration.healthcheck', kind: 'builtin', endpoint: '',
      requiresApproval: false, enabled: true, description: 'contract tool', createdAt: timestamp,
    }],
    models: [{
      id: 'model_test', providerId: 'provider_test', providerModelId: 'model_test', displayName: 'Test model',
      classification: 'free_hosted', validationStatus: 'validated', enabled: true, contextWindow: 1000,
      inputModalities: ['text'], outputModalities: ['text'],
      capabilities: { toolCalling: false, vision: false, streaming: true, reasoning: false, structuredOutput: false },
      pricing: { inputPerMillionUsd: null, outputPerMillionUsd: null, note: 'contract', source: 'unavailable' },
      rateLimitNote: '', availability: 'available', priority: 1, lastHealthCheckAt: null,
      lastSuccessfulInferenceAt: null, aliases: [], notes: '', createdAt: timestamp, updatedAt: timestamp,
    }],
    routingPolicy: { aliasBindings: {} },
    providers: [{ id: 'provider_test', enabled: true, healthStatus: 'healthy' }],
    agentRuns: [], approvals: [], auditEvents: [], knowledgeDocuments: [], skillCatalog: [], skillEvaluations: [],
  } as unknown as GatewayDatabaseState;
}

test('knowledge retrieval is persistent, ranked, and bounded', () => {
  const database = state();
  const document = createKnowledgeDocument(database, {
    title: 'Quota rotation runbook',
    content: 'Reserve quota before dispatch. Reconcile late responses after a reset. Never expose credentials.',
    sourceUrl: 'https://example.com/runbook',
    tags: ['operations'],
  }, 'admin-test');
  assert.equal(searchKnowledge(database, 'quota reserve')[0]?.id, document.id);
  assert.equal(searchKnowledge(database, 'credential')[0]?.id, document.id);
  assert.equal(searchKnowledge(database, 'nonexistent').length, 0);
  assert.equal(database.knowledgeDocuments?.length, 1);
});

test('skill approval requires a passing static contract evaluation', () => {
  const database = state();
  const skill = registerSkill(database, {
    name: 'Contract skill', version: '1.0.0', description: 'Static contract test skill',
    sourceUrl: 'https://example.com/skill', license: 'MIT', capabilities: ['chat'],
  }, 'admin-test');
  assert.equal(skill.status, 'draft');
  assert.throws(() => reviewSkill(database, skill.id, 'approved', 'admin-test'), IntelligenceError);
  const evaluation = evaluateSkill(database, skill.id, 'admin-test');
  assert.equal(evaluation.status, 'passed');
  assert.equal(evaluation.verification, 'static_contract');
  assert.equal(reviewSkill(database, skill.id, 'approved', 'admin-test').status, 'approved');
});

test('orchestration rejects unknown or incompatible capabilities before tool execution', async () => {
  const database = state();
  await assert.rejects(
    createOrchestratedTask(database, {
      agentId: 'agent_test', task: 'Call tools', requiredCapabilities: ['tools'],
      steps: [{ tool: 'integration.healthcheck', args: { integrationId: 'missing' } }],
    }, 'admin-test'),
    (error: unknown) => error instanceof IntelligenceError && error.statusCode === 422 && error.code === 'task_incompatible',
  );
  assert.equal(database.agentRuns.length, 0);
  database.agents[0].capabilities = undefined;
  await assert.rejects(
    createOrchestratedTask(database, {
      agentId: 'agent_test', task: 'Chat', requiredCapabilities: ['chat'],
      steps: [{ tool: 'integration.healthcheck', args: {} }],
    }, 'admin-test'),
    (error: unknown) => error instanceof IntelligenceError && error.code === 'capability_declaration_unknown',
  );
});

test('capability groups expose registry evidence without claiming live inference', () => {
  const groups = buildCapabilityGroups(state());
  const chat = groups.find((group) => group.id === 'chat');
  const coding = groups.find((group) => group.id === 'coding');
  assert.equal(chat?.modelCount, 1);
  assert.equal(chat?.readyCount, 1);
  assert.equal(chat?.verificationStatus, 'registry_only');
  assert.equal(coding?.modelCount, 0, 'tool calling must not be inferred from chat support');
});

test('orchestration creates an AgentOS run with existing tool permissions', async () => {
  const database = state();
  const result = await createOrchestratedTask(database, {
    agentId: 'agent_test', task: 'Prepare a contract run', requiredCapabilities: ['chat'],
    steps: [{ tool: 'integration.healthcheck', args: { integrationId: 'not-executed' } }], execute: false,
  }, 'admin-test');
  assert.equal(result.run.status, 'queued');
  assert.equal(result.approvalRequired, false);
  assert.equal(database.agentRuns.length, 1);
  assert.equal(database.agentRuns[0].steps[0].status, 'pending');
});
