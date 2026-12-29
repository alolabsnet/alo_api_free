import crypto from 'node:crypto';
import type {
  GatewayDatabaseState,
  KnowledgeDocumentRecord,
  SkillCatalogRecord,
  SkillEvaluationRecord,
} from './types.ts';
import { appendAudit } from './store.ts';
import { createAgentRun, executeAgentRun } from './agentOs.ts';
import type { AgentRunRecord } from './types.ts';

export class IntelligenceError extends Error {
  statusCode: number;
  code: string;
  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

function id(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().slice(0, 12)}`;
}

function now(): string {
  return new Date().toISOString();
}

function ensureCollections(state: GatewayDatabaseState): void {
  state.knowledgeDocuments ||= [];
  state.skillCatalog ||= [];
  state.skillEvaluations ||= [];
}

function httpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

export function createKnowledgeDocument(
  state: GatewayDatabaseState,
  input: { title: string; content: string; sourceUrl?: string | null; tags?: string[] },
  actor: string,
): KnowledgeDocumentRecord {
  ensureCollections(state);
  const title = input.title.trim();
  const content = input.content.trim();
  if (!title || title.length > 200 || !content || content.length > 100_000) {
    throw new IntelligenceError(400, 'invalid_knowledge_document', 'Knowledge title and content are required and must be bounded.');
  }
  const sourceUrl = input.sourceUrl?.trim() || null;
  if (sourceUrl && !httpsUrl(sourceUrl)) throw new IntelligenceError(400, 'invalid_source_url', 'Knowledge source URL must use HTTPS.');
  const timestamp = now();
  const document: KnowledgeDocumentRecord = {
    id: id('knowledge'),
    title,
    content,
    sourceUrl,
    tags: [...new Set((input.tags || []).map((tag) => tag.trim().toLowerCase()).filter(Boolean))].slice(0, 20),
    createdBy: actor,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  state.knowledgeDocuments!.unshift(document);
  if (state.knowledgeDocuments!.length > 500) state.knowledgeDocuments!.length = 500;
  appendAudit(state, actor, 'knowledge_document_created', document.id, document.title);
  return document;
}

export interface KnowledgeSearchResult {
  id: string;
  title: string;
  sourceUrl: string | null;
  score: number;
  snippet: string;
}

function terms(value: string): string[] {
  return value.toLowerCase().match(/[a-z0-9_]{2,}/g) || [];
}

function termMatches(candidate: string, query: string): boolean {
  return candidate === query || (query.length >= 4 && candidate.startsWith(query)) || (candidate.length >= 4 && query.startsWith(candidate));
}

/** Local, deterministic lexical RAG retrieval; no external model is implied. */
export function searchKnowledge(state: GatewayDatabaseState, query: string, limit = 5): KnowledgeSearchResult[] {
  ensureCollections(state);
  const queryTerms = [...new Set(terms(query))];
  if (!queryTerms.length) return [];
  return (state.knowledgeDocuments || [])
    .map((document) => {
      const titleTerms = terms(document.title);
      const contentTerms = terms(document.content);
      let score = 0;
      for (const term of queryTerms) {
        score += titleTerms.filter((candidate) => termMatches(candidate, term)).length * 4;
        score += contentTerms.filter((candidate) => termMatches(candidate, term)).length;
        if (document.tags.some((tag) => tag.includes(term))) score += 2;
      }
      const lower = document.content.toLowerCase();
      const first = queryTerms.map((term) => lower.indexOf(term)).filter((index) => index >= 0).sort((a, b) => a - b)[0] ?? 0;
      return {
        id: document.id,
        title: document.title,
        sourceUrl: document.sourceUrl,
        score,
        snippet: document.content.slice(Math.max(0, first - 80), Math.min(document.content.length, first + 240)),
      };
    })
    .filter((result) => result.score > 0)
    .sort((a, b) => b.score - a.score || a.title.localeCompare(b.title))
    .slice(0, Math.max(1, Math.min(20, limit)));
}

export function registerSkill(
  state: GatewayDatabaseState,
  input: {
    name: string;
    version: string;
    description: string;
    sourceUrl: string;
    license?: string;
    capabilities?: string[];
  },
  actor: string,
): SkillCatalogRecord {
  ensureCollections(state);
  const name = input.name.trim();
  const version = input.version.trim();
  const description = input.description.trim();
  const sourceUrl = input.sourceUrl.trim();
  if (!name || name.length > 160 || !version || version.length > 80 || !description || description.length > 1000 || !httpsUrl(sourceUrl)) {
    throw new IntelligenceError(400, 'invalid_skill', 'Skill metadata requires a bounded name, version, description, and HTTPS source URL.');
  }
  if ((state.skillCatalog || []).some((skill) => skill.name.toLowerCase() === name.toLowerCase() && skill.version === version)) {
    throw new IntelligenceError(409, 'skill_already_registered', 'The same skill name and version is already registered.');
  }
  const timestamp = now();
  const skill: SkillCatalogRecord = {
    id: id('skill'),
    name,
    version,
    description,
    sourceUrl,
    license: input.license?.trim() || 'UNKNOWN',
    capabilities: [...new Set((input.capabilities || []).map((capability) => capability.trim()).filter(Boolean))].slice(0, 30),
    status: 'draft',
    createdBy: actor,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  state.skillCatalog!.unshift(skill);
  appendAudit(state, actor, 'skill_registered_draft', skill.id, `${skill.name}@${skill.version}`);
  return skill;
}

export function evaluateSkill(state: GatewayDatabaseState, skillId: string, actor: string): SkillEvaluationRecord {
  ensureCollections(state);
  const skill = state.skillCatalog!.find((candidate) => candidate.id === skillId);
  if (!skill) throw new IntelligenceError(404, 'skill_not_found', 'Skill not found.');
  const checks = [
    { name: 'https_source', passed: httpsUrl(skill.sourceUrl), detail: 'Source must use HTTPS.' },
    { name: 'license_review', passed: Boolean(skill.license && skill.license !== 'UNKNOWN' && !/unknown|other|noassertion/i.test(skill.license)), detail: 'A recognized license is required before approval.' },
    { name: 'capability_declaration', passed: skill.capabilities.length > 0, detail: 'At least one task capability must be declared.' },
    { name: 'bounded_metadata', passed: skill.description.length <= 1000 && skill.version.length <= 80, detail: 'Metadata must remain bounded.' },
  ];
  const evaluation: SkillEvaluationRecord = {
    id: id('evaluation'),
    skillId,
    status: checks.every((check) => check.passed) ? 'passed' : 'failed',
    verification: 'static_contract',
    checks,
    createdAt: now(),
  };
  state.skillEvaluations!.unshift(evaluation);
  if (state.skillEvaluations!.length > 300) state.skillEvaluations!.length = 300;
  appendAudit(state, actor, `skill_evaluation_${evaluation.status}`, skill.id, `${skill.name}@${skill.version}: static contract checks`);
  return evaluation;
}

export function reviewSkill(state: GatewayDatabaseState, skillId: string, decision: 'approved' | 'rejected', actor: string): SkillCatalogRecord {
  ensureCollections(state);
  const skill = state.skillCatalog!.find((candidate) => candidate.id === skillId);
  if (!skill) throw new IntelligenceError(404, 'skill_not_found', 'Skill not found.');
  if (decision === 'approved') {
    const latest = state.skillEvaluations!.find((evaluation) => evaluation.skillId === skillId);
    if (!latest || latest.status !== 'passed') throw new IntelligenceError(409, 'evaluation_required', 'A passing static contract evaluation is required before approval.');
  }
  skill.status = decision;
  skill.updatedAt = now();
  appendAudit(state, actor, `skill_${decision}`, skill.id, `${skill.name}@${skill.version}`);
  return skill;
}

function modelForAlias(state: GatewayDatabaseState, alias: string) {
  const direct = state.models.find((model) => model.id === alias || model.providerModelId === alias);
  if (direct) return direct;
  const bindings = state.routingPolicy.aliasBindings?.[alias as keyof typeof state.routingPolicy.aliasBindings];
  const first = bindings?.[0];
  return first ? state.models.find((model) => model.id === first) : undefined;
}

/** Create a real AgentOS run, with capability checks before any tool executes. */
export async function createOrchestratedTask(
  state: GatewayDatabaseState,
  input: {
    agentId?: string | null;
    task: string;
    steps: Array<{ tool: string; args?: Record<string, unknown> }>;
    requiredCapabilities?: string[];
    execute?: boolean;
    /** Protocol callers can require approval even for ungated tools. */
    forceApproval?: boolean;
  },
  actor: string,
): Promise<{ run: AgentRunRecord; approvalRequired: boolean }> {
  ensureCollections(state);
  const required = [...new Set((input.requiredCapabilities || []).map((capability) => capability.trim()).filter(Boolean))];
  const agent = input.agentId ? state.agents.find((candidate) => candidate.id === input.agentId && candidate.status === 'active') : undefined;
  if (input.agentId && !agent) throw new IntelligenceError(404, 'agent_not_active', 'Agent not found or is not active.');
  if (required.length && !agent) throw new IntelligenceError(422, 'agent_required_for_capabilities', 'An active agent is required for capability-specific tasks.');
  if (required.length && agent) {
    if (!agent.capabilities?.length) throw new IntelligenceError(422, 'capability_declaration_unknown', 'Agent capabilities are UNKNOWN; declare them before running this task.');
    const missing = required.filter((capability) => !agent.capabilities!.includes(capability));
    if (missing.length) throw new IntelligenceError(422, 'task_incompatible', `Agent lacks required capabilities: ${missing.join(', ')}.`);
    const model = modelForAlias(state, agent.modelAlias);
    if (!model) throw new IntelligenceError(422, 'task_model_unknown', 'Agent model compatibility is UNKNOWN.');
    const capabilityMap: Record<string, boolean> = {
      chat: !model.kind || model.kind === 'chat',
      tools: model.capabilities.toolCalling,
      tool_calling: model.capabilities.toolCalling,
      vision: model.capabilities.vision,
      streaming: model.capabilities.streaming,
      structured_output: model.capabilities.structuredOutput,
      reasoning: model.capabilities.reasoning,
    };
    const incompatible = required.filter((capability) => capabilityMap[capability] === false);
    if (incompatible.length) throw new IntelligenceError(422, 'task_incompatible', `Model lacks required capabilities: ${incompatible.join(', ')}.`);
  }
  let created: { run: AgentRunRecord; approvalRequired: boolean };
  try {
    created = createAgentRun(state, {
      agentId: input.agentId ?? null,
      task: input.task,
      steps: input.steps.map((step) => ({ tool: step.tool, args: step.args || {} })),
      actor,
      forceApproval: input.forceApproval,
    });
  } catch (error) {
    throw new IntelligenceError(400, 'orchestration_rejected', error instanceof Error ? error.message : 'Orchestration request rejected.');
  }
  if (input.execute && created.run.status === 'queued') await executeAgentRun(state, created.run.id);
  return created;
}

export function intelligenceCounts(state: GatewayDatabaseState): {
  agents: number;
  activeAgents: number;
  runs: number;
  pendingApprovals: number;
  knowledgeDocuments: number;
  skills: number;
  approvedSkills: number;
  evaluations: number;
} {
  ensureCollections(state);
  return {
    agents: state.agents.length,
    activeAgents: state.agents.filter((agent) => agent.status === 'active').length,
    runs: state.agentRuns.length,
    pendingApprovals: state.approvals.filter((approval) => approval.status === 'pending').length,
    knowledgeDocuments: state.knowledgeDocuments!.length,
    skills: state.skillCatalog!.length,
    approvedSkills: state.skillCatalog!.filter((skill) => skill.status === 'approved').length,
    evaluations: state.skillEvaluations!.length,
  };
}
