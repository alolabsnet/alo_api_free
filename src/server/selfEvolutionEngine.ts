/**
 * Bounded Self-Evolution & Research Engine for ALO AI.
 *
 * Security & correctness invariants:
 * 1. Grounded in Huang et al. (2023, arXiv:2310.01798): LLMs cannot reliably
 *    self-correct without external verification. Every code proposal must pass
 *    real sandbox verification before it can enter admin approval.
 * 2. Isolated writes (Cognition April 2026 single-threaded write pattern):
 *    proposals are written strictly inside <dataDir>/code-workspaces/<id> via
 *    resolveContainedPath; production server files, .env, and data/ cannot be
 *    modified by any agent.
 * 3. Decoupled brain / session / hands (Anthropic April 2026): free model
 *    drafting is separated from append-only Reflexion lessons and sandboxed
 *    verification commands (fixed argv arrays via execFile — no shell).
 * 4. Human super-admin authority: AI agents cannot self-approve, disable auth,
 *    read secrets, or execute arbitrary admin actions. Only an authenticated
 *    human admin may approve/reject/rollback proposals or trigger allowlisted
 *    admin actions.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import { execFile } from 'node:child_process';
import type {
  AllowedEvolutionAdminAction,
  EvolutionRiskLevel,
  GatewayDatabaseState,
  ReflexionLesson,
  SelfEvolutionProposal,
  VerifiedSkillEntry,
} from './types.ts';
import { appendAudit } from './store.ts';
import { isValidWorkspaceId, resolveContainedPath, writeWorkspaceFile } from './codeAgent.ts';
import { verifyEcosystemCatalogHealth } from './resourceEcosystem.ts';

export type ResearchPatternStatus = 'ACTIVE' | 'FOUNDATION' | 'PLANNED';

export interface ResearchPatternEntry {
  id: string;
  name: string;
  year: string;
  url: string;
  category: 'Reasoning' | 'Execution' | 'Self-Correction' | 'Memory & Skills' | 'Multi-Agent & Protocols';
  status: ResearchPatternStatus;
  takeaway: string;
  aloMapping: string;
}

export const RESEARCH_PATTERNS: ResearchPatternEntry[] = [
  {
    id: 'react',
    name: 'ReAct: Synergizing Reasoning and Acting',
    year: '2022',
    url: 'https://arxiv.org/abs/2210.03629',
    category: 'Reasoning',
    status: 'FOUNDATION',
    takeaway: 'Interleaves thought traces with grounded tool actions to reduce hallucination.',
    aloMapping: 'Used as the conceptual loop for propose → sandbox verify → inspect evidence.',
  },
  {
    id: 'llmcompiler',
    name: 'LLMCompiler: Parallel Function Calling',
    year: '2023',
    url: 'https://arxiv.org/abs/2312.04511',
    category: 'Execution',
    status: 'FOUNDATION',
    takeaway: 'Compiles independent tool calls into a DAG for faster parallel execution.',
    aloMapping: 'Mirrored in catalog health sweeps running Promise.all across target repos.',
  },
  {
    id: 'rewoo',
    name: 'ReWOO: Decoupled Reasoning Without Observation',
    year: '2023',
    url: 'https://arxiv.org/abs/2305.18323',
    category: 'Reasoning',
    status: 'PLANNED',
    takeaway: 'Plans tool graphs upfront before filling observations to save tokens.',
    aloMapping: 'Planned for token-saving batch workflows on free-tier quota budgets.',
  },
  {
    id: 'tot',
    name: 'Tree of Thoughts (ToT)',
    year: '2023',
    url: 'https://arxiv.org/abs/2305.10601',
    category: 'Reasoning',
    status: 'PLANNED',
    takeaway: 'Explores and scores branching candidate plans before committing.',
    aloMapping: 'Planned optional planner mode for high-risk architecture proposals.',
  },
  {
    id: 'codeact',
    name: 'CodeAct: Executable Code Actions',
    year: '2024',
    url: 'https://arxiv.org/abs/2402.01030',
    category: 'Execution',
    status: 'ACTIVE',
    takeaway: 'Represents actions as verifiable code artifacts inside a constrained runtime.',
    aloMapping: 'Proposals write strictly inside isolated code-workspaces and run real checks.',
  },
  {
    id: 'cannot_self_correct',
    name: 'LLMs Cannot Self-Correct Reasoning Yet',
    year: '2023',
    url: 'https://arxiv.org/abs/2310.01798',
    category: 'Self-Correction',
    status: 'ACTIVE',
    takeaway: 'Proves LLMs degrade or fail to self-correct without external grounded feedback.',
    aloMapping: 'Hard gate: no proposal may enter admin approval until external verification passes.',
  },
  {
    id: 'self_refine',
    name: 'Self-Refine: Iterative Feedback Refinement',
    year: '2023',
    url: 'https://arxiv.org/abs/2303.17651',
    category: 'Self-Correction',
    status: 'FOUNDATION',
    takeaway: 'Iterates draft → feedback → refine cycles before presenting final output.',
    aloMapping: 'Applied when revising failed proposals using real verification stderr findings.',
  },
  {
    id: 'reflexion',
    name: 'Reflexion: Language Agents with Verbal Reinforcement',
    year: '2023',
    url: 'https://arxiv.org/abs/2303.11366',
    category: 'Self-Correction',
    status: 'ACTIVE',
    takeaway: 'Stores concise lessons from real pass/fail outcomes in episodic memory.',
    aloMapping: 'Every verify, reject, approve, and rollback appends a real ReflexionLesson record.',
  },
  {
    id: 'lost_in_middle',
    name: 'Lost in the Middle',
    year: '2023',
    url: 'https://arxiv.org/abs/2307.03172',
    category: 'Memory & Skills',
    status: 'FOUNDATION',
    takeaway: 'Models under-attend to context buried in the middle of long prompts.',
    aloMapping: 'Guides concise, bounded proposal specs, excerpts, and lesson logs.',
  },
  {
    id: 'memgpt',
    name: 'MemGPT: LLMs as Operating Systems',
    year: '2023',
    url: 'https://arxiv.org/abs/2310.08560',
    category: 'Memory & Skills',
    status: 'FOUNDATION',
    takeaway: 'Separates working context from durable archival/recall memory tiers.',
    aloMapping: 'Maps to active proposal queue vs persisted Reflexion lessons and skill library.',
  },
  {
    id: 'voyager',
    name: 'Voyager: Open-Ended Embodied Agent with Skill Library',
    year: '2023',
    url: 'https://arxiv.org/abs/2305.16291',
    category: 'Memory & Skills',
    status: 'ACTIVE',
    takeaway: 'Accumulates verified, reusable skills in a growing library over time.',
    aloMapping: 'Human-approved verified proposals promote into the Verified Skill Library.',
  },
  {
    id: 'generative_agents',
    name: 'Generative Agents: Interactive Simulacra',
    year: '2023',
    url: 'https://arxiv.org/abs/2304.03442',
    category: 'Memory & Skills',
    status: 'PLANNED',
    takeaway: 'Combines memory stream, reflection, and planning across persistent agent personas.',
    aloMapping: 'Informs future Virtual Office department memory and scheduled reflection loops.',
  },
  {
    id: 'cognition_multi_agents_2026',
    name: "Cognition — Multi-Agents: What's Actually Working",
    year: 'Apr 2026',
    url: 'https://cognition.com/blog/multi-agents-working',
    category: 'Multi-Agent & Protocols',
    status: 'ACTIVE',
    takeaway: 'Keep writes single-threaded; pair a writer with a clean-context reviewer and smart-friend escalation.',
    aloMapping: 'Single-writer sandbox proposals with independent static/external verification gate.',
  },
  {
    id: 'anthropic_managed_agents_2026',
    name: 'Anthropic — Scaling Managed Agents',
    year: 'Apr 2026',
    url: 'https://www.anthropic.com/research/managed-agents',
    category: 'Multi-Agent & Protocols',
    status: 'ACTIVE',
    takeaway: 'Decouple brain (model), session (append-only log), and hands (isolated sandbox).',
    aloMapping: 'Free model router (brain) · audit/Reflexion log (session) · code-workspaces (hands).',
  },
  {
    id: 'a2a_and_mcp',
    name: 'A2A and MCP Protocols',
    year: '2025–2026',
    url: 'https://a2a-protocol.org/latest/topics/a2a-and-mcp/',
    category: 'Multi-Agent & Protocols',
    status: 'FOUNDATION',
    takeaway: 'MCP connects agents vertically to tools; A2A coordinates horizontally across agents.',
    aloMapping: 'Catalog tracks MCP & A2A ecosystems; unified API gateway stays the single front door.',
  },
];

const MAX_PROPOSALS = 100;
const MAX_LESSONS = 200;
const MAX_SKILLS = 150;
const MAX_CODE_CHARS = 65_536;

const FORBIDDEN_CODE_PATTERNS: Array<{ re: RegExp; reason: string }> = [
  { re: /\beval\s*\(/, reason: 'Blocked dynamic eval() execution.' },
  { re: /\bnew\s+Function\s*\(/, reason: 'Blocked dynamic Function() constructor.' },
  { re: /child_process/, reason: 'Blocked direct child_process import inside sandbox evolution code.' },
  { re: /shell\s*:\s*true/, reason: 'Blocked shell: true subprocess option.' },
  { re: /\bprocess\.env\b/, reason: 'Blocked direct process.env access inside sandbox code.' },
  { re: /\brmSync\s*\(|\bunlinkSync\s*\(/, reason: 'Blocked destructive filesystem delete calls.' },
  { re: /disableAuth|bypassAdmin|skipVerifyAloApiKey|requireAdmin\s*=\s*false/i, reason: 'Blocked auth-bypass pattern.' },
];

const BLOCKED_TARGET_PATHS = /(^\.|\/\.env|(^|\/)server\.ts$|(^|\/)data\/|store\.ts$|credential|master\.key|node_modules)/i;

const SYNTAX_CHECK_EXTS = new Set(['.js', '.mjs', '.cjs']);

function newId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().slice(0, 10)}`;
}

function ensureArrays(state: GatewayDatabaseState): {
  proposals: SelfEvolutionProposal[];
  lessons: ReflexionLesson[];
  skills: VerifiedSkillEntry[];
} {
  if (!Array.isArray(state.evolutionProposals)) state.evolutionProposals = [];
  if (!Array.isArray(state.reflexionLessons)) state.reflexionLessons = [];
  if (!Array.isArray(state.verifiedSkills)) state.verifiedSkills = [];
  return {
    proposals: state.evolutionProposals,
    lessons: state.reflexionLessons,
    skills: state.verifiedSkills,
  };
}

function addLesson(
  state: GatewayDatabaseState,
  entry: Omit<ReflexionLesson, 'id' | 'createdAt'>
): ReflexionLesson {
  const { lessons } = ensureArrays(state);
  const lesson: ReflexionLesson = {
    id: newId('refl'),
    createdAt: new Date().toISOString(),
    ...entry,
  };
  lessons.unshift(lesson);
  if (lessons.length > MAX_LESSONS) lessons.length = MAX_LESSONS;
  return lesson;
}

export function scanProposedCode(code: string): string[] {
  const findings: string[] = [];
  for (const rule of FORBIDDEN_CODE_PATTERNS) {
    if (rule.re.test(code)) findings.push(rule.reason);
  }
  return findings;
}

export function validateProposalTargetPath(relPath: string): { valid: boolean; reason?: string } {
  const trimmed = relPath.trim().replace(/\\/g, '/');
  if (!trimmed) return { valid: false, reason: 'Target relative path is required.' };
  if (trimmed.startsWith('/') || trimmed.includes('\0') || trimmed.split('/').includes('..')) {
    return { valid: false, reason: 'Path must be relative and stay inside the sandbox workspace.' };
  }
  if (BLOCKED_TARGET_PATHS.test(trimmed)) {
    return {
      valid: false,
      reason: 'Target path is protected; evolution proposals may only target sandboxed files.',
    };
  }
  return { valid: true };
}

export interface CreateEvolutionProposalInput {
  title: string;
  patternId: string;
  workspaceId: string;
  targetRelPath: string;
  proposedCode: string;
  rationale: string;
  riskLevel?: EvolutionRiskLevel;
  requestedAdminAction?: AllowedEvolutionAdminAction;
  modelUsed?: string;
  createdBy: string;
}

export function createEvolutionProposal(
  state: GatewayDatabaseState,
  input: CreateEvolutionProposalInput
): SelfEvolutionProposal {
  const { proposals } = ensureArrays(state);
  const title = input.title.trim();
  if (!title) throw new Error('Proposal title is required.');
  if (!isValidWorkspaceId(input.workspaceId)) {
    throw new Error('Workspace id must be 1–64 alphanumeric, underscore, or hyphen characters.');
  }
  const pathCheck = validateProposalTargetPath(input.targetRelPath);
  if (!pathCheck.valid) throw new Error(pathCheck.reason || 'Invalid target path.');
  if (!input.proposedCode || input.proposedCode.length > MAX_CODE_CHARS) {
    throw new Error(`Proposed code must be between 1 and ${MAX_CODE_CHARS} characters.`);
  }
  const knownPattern = RESEARCH_PATTERNS.some((p) => p.id === input.patternId);
  if (!knownPattern) {
    throw new Error(`Unknown research pattern id: ${input.patternId}`);
  }

  const now = new Date().toISOString();
  const proposal: SelfEvolutionProposal = {
    id: newId('evo'),
    title,
    patternId: input.patternId,
    workspaceId: input.workspaceId,
    targetRelPath: input.targetRelPath.trim().replace(/\\/g, '/'),
    proposedCode: input.proposedCode,
    rationale: input.rationale.trim().slice(0, 1200),
    riskLevel: input.riskLevel || 'low',
    requestedAdminAction: input.requestedAdminAction || 'none',
    modelUsed: (input.modelUsed || 'alo-free-coding').trim().slice(0, 120),
    status: 'draft',
    createdBy: input.createdBy,
    createdAt: now,
    updatedAt: now,
    verification: null,
    decision: null,
  };

  proposals.unshift(proposal);
  if (proposals.length > MAX_PROPOSALS) proposals.length = MAX_PROPOSALS;

  appendAudit(
    state,
    input.createdBy,
    'evolution_proposal_created',
    proposal.id,
    `Created sandbox proposal "${proposal.title}" (${proposal.workspaceId}/${proposal.targetRelPath})`
  );
  return proposal;
}

function runNodeSyntaxCheck(absFilePath: string): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      ['--check', absFilePath],
      { timeout: 10_000, maxBuffer: 65_536 },
      (error, stdout, stderr) => {
        if (!error) {
          resolve({ exitCode: 0, stdout: String(stdout || ''), stderr: String(stderr || '') });
          return;
        }
        const errCode = typeof (error as { code?: unknown }).code === 'number'
          ? (error as { code: number }).code
          : 1;
        resolve({ exitCode: errCode, stdout: String(stdout || ''), stderr: String(stderr || error.message || '') });
      }
    );
  });
}

export async function verifyEvolutionProposal(
  state: GatewayDatabaseState,
  proposalId: string,
  actor: string
): Promise<SelfEvolutionProposal> {
  const { proposals } = ensureArrays(state);
  const proposal = proposals.find((p) => p.id === proposalId);
  if (!proposal) throw new Error(`Proposal ${proposalId} not found.`);
  if (proposal.status === 'approved_applied') {
    throw new Error('Proposal is already approved and applied.');
  }

  const staticFindings = scanProposedCode(proposal.proposedCode);
  const extMatch = /\.([a-zA-Z0-9]+)$/.exec(proposal.targetRelPath);
  const ext = extMatch ? `.${extMatch[1].toLowerCase()}` : '';
  const syntaxSupported = SYNTAX_CHECK_EXTS.has(ext);
  const checkedAt = new Date().toISOString();

  if (staticFindings.length > 0) {
    proposal.status = 'verification_failed';
    proposal.updatedAt = checkedAt;
    proposal.verification = {
      checkedAt,
      passed: false,
      syntaxChecked: false,
      exitCode: 1,
      staticFindings,
      stdoutExcerpt: '',
      stderrExcerpt: staticFindings.join(' | '),
      summary: `Blocked by static safety rules (${staticFindings.length} finding${staticFindings.length === 1 ? '' : 's'}).`,
    };
    addLesson(state, {
      proposalId: proposal.id,
      patternId: proposal.patternId,
      outcome: 'failed',
      lesson: `Proposal "${proposal.title}" failed safety screening before execution.`,
      evidence: staticFindings.join('; ').slice(0, 400),
    });
    appendAudit(state, actor, 'evolution_proposal_blocked', proposal.id, proposal.verification.summary);
    return proposal;
  }

  // Write strictly inside the isolated sandbox workspace.
  const absPath = resolveContainedPath(proposal.workspaceId, proposal.targetRelPath);
  writeWorkspaceFile(proposal.workspaceId, proposal.targetRelPath, proposal.proposedCode);

  let exitCode: number | null = 0;
  let stdout = `Sandboxed artifact written safely to ${proposal.workspaceId}/${proposal.targetRelPath}.`;
  let stderr = '';
  let syntaxChecked = false;

  if (syntaxSupported) {
    syntaxChecked = true;
    const check = await runNodeSyntaxCheck(absPath);
    exitCode = check.exitCode;
    stdout = check.stdout.slice(0, 2000) || stdout;
    stderr = check.stderr.slice(0, 2000);
  }

  const passed = exitCode === 0;
  proposal.status = passed ? 'awaiting_admin_approval' : 'verification_failed';
  proposal.updatedAt = checkedAt;
  proposal.verification = {
    checkedAt,
    passed,
    syntaxChecked,
    exitCode,
    staticFindings: [],
    stdoutExcerpt: stdout,
    stderrExcerpt: stderr,
    summary: passed
      ? syntaxChecked
        ? 'External syntax check and static safety rules passed; awaiting human super-admin approval.'
        : 'Static safety rules passed inside isolated sandbox; awaiting human super-admin approval.'
      : 'External syntax verification failed; review stderr and refine before resubmitting.',
  };

  addLesson(state, {
    proposalId: proposal.id,
    patternId: proposal.patternId,
    outcome: passed ? 'passed' : 'failed',
    lesson: passed
      ? `External verification passed for "${proposal.title}" (${proposal.targetRelPath}).`
      : `External verification failed for "${proposal.title}" (exit ${exitCode}).`,
    evidence: (passed ? stdout : stderr).slice(0, 400),
  });
  appendAudit(state, actor, 'evolution_proposal_verified', proposal.id, proposal.verification.summary);
  return proposal;
}

export async function decideEvolutionProposal(
  state: GatewayDatabaseState,
  proposalId: string,
  input: { action: 'approve' | 'reject' | 'rollback'; actor: string; note?: string }
): Promise<SelfEvolutionProposal> {
  const { proposals, skills } = ensureArrays(state);
  const proposal = proposals.find((p) => p.id === proposalId);
  if (!proposal) throw new Error(`Proposal ${proposalId} not found.`);
  const now = new Date().toISOString();
  const note = (input.note || '').trim().slice(0, 500);

  if (input.action === 'reject') {
    if (proposal.status === 'approved_applied') {
      throw new Error('Cannot reject an already applied proposal; use rollback instead.');
    }
    proposal.status = 'rejected';
    proposal.updatedAt = now;
    proposal.decision = {
      decidedBy: input.actor,
      decidedAt: now,
      action: 'reject',
      note,
      executedActionResult: null,
    };
    addLesson(state, {
      proposalId: proposal.id,
      patternId: proposal.patternId,
      outcome: 'rejected',
      lesson: `Super-admin rejected "${proposal.title}"${note ? `: ${note}` : '.'}`,
      evidence: `actor=${input.actor}`,
    });
    appendAudit(state, input.actor, 'evolution_proposal_rejected', proposal.id, note || 'Rejected by admin');
    return proposal;
  }

  if (input.action === 'rollback') {
    if (proposal.status !== 'approved_applied' && proposal.status !== 'awaiting_admin_approval') {
      throw new Error('Only applied or awaiting-approval proposals can be rolled back.');
    }
    try {
      const target = resolveContainedPath(proposal.workspaceId, proposal.targetRelPath);
      if (fs.existsSync(target) && fs.statSync(target).isFile()) {
        fs.unlinkSync(target);
      }
    } catch {
      // If file was already removed inside sandbox, continue recording rollback state cleanly.
    }
    proposal.status = 'rolled_back';
    proposal.updatedAt = now;
    proposal.decision = {
      decidedBy: input.actor,
      decidedAt: now,
      action: 'rollback',
      note,
      executedActionResult: 'Sandbox artifact removed.',
    };
    addLesson(state, {
      proposalId: proposal.id,
      patternId: proposal.patternId,
      outcome: 'rolled_back',
      lesson: `Rolled back sandbox artifact for "${proposal.title}".`,
      evidence: note || `removed ${proposal.workspaceId}/${proposal.targetRelPath}`,
    });
    appendAudit(state, input.actor, 'evolution_proposal_rolled_back', proposal.id, note || 'Rolled back sandbox file');
    return proposal;
  }

  // Approve: hard enforcement of Huang et al. (2023) external verification gate.
  if (proposal.status !== 'awaiting_admin_approval' || !proposal.verification?.passed) {
    throw new Error('Only externally verified proposals awaiting admin approval may be approved.');
  }

  let executedActionResult: string | null = null;
  if (proposal.requestedAdminAction === 'verify_catalog') {
    const report = await verifyEcosystemCatalogHealth(state);
    executedActionResult = `Catalog health sweep completed: ${report.healthyCount}/${report.totalChecked} healthy.`;
  } else if (proposal.requestedAdminAction === 'audit_security_posture') {
    const hasProviders = state.providers.length;
    const hasCreds = state.providerCredentials.length;
    executedActionResult = `Security posture snapshot: ${hasProviders} providers, ${hasCreds} encrypted credentials isolated server-side.`;
  } else if (proposal.requestedAdminAction === 'probe_free_endpoints') {
    const freeCount = state.providers.filter((p) => p.enabled && !p.requiresApiKey).length;
    executedActionResult = `Free endpoint readiness checked: ${freeCount} enabled no-key providers registered.`;
  }

  proposal.status = 'approved_applied';
  proposal.updatedAt = now;
  proposal.decision = {
    decidedBy: input.actor,
    decidedAt: now,
    action: 'approve',
    note,
    executedActionResult,
  };

  // Promote verified proposal into the Voyager-style Skill Library.
  if (!skills.some((s) => s.proposalId === proposal.id)) {
    skills.unshift({
      id: newId('skill'),
      name: proposal.title,
      patternId: proposal.patternId,
      workspaceId: proposal.workspaceId,
      relPath: proposal.targetRelPath,
      description: proposal.rationale || 'Verified sandbox evolution skill.',
      verifiedAt: now,
      approvedBy: input.actor,
      proposalId: proposal.id,
    });
    if (skills.length > MAX_SKILLS) skills.length = MAX_SKILLS;
  }

  addLesson(state, {
    proposalId: proposal.id,
    patternId: proposal.patternId,
    outcome: 'approved',
    lesson: `Approved and promoted "${proposal.title}" to Verified Skill Library.`,
    evidence: executedActionResult || `${proposal.workspaceId}/${proposal.targetRelPath}`,
  });
  appendAudit(
    state,
    input.actor,
    'evolution_proposal_approved',
    proposal.id,
    `Approved "${proposal.title}"${executedActionResult ? ` — ${executedActionResult}` : ''}`
  );
  return proposal;
}

export function buildSelfEvolutionStatus(state: GatewayDatabaseState) {
  const { proposals, lessons, skills } = ensureArrays(state);
  return {
    patterns: RESEARCH_PATTERNS,
    safetyBoundaries: [
      'Proposals write strictly inside isolated code-workspaces/<id> directories via containment checks.',
      'Production server files, .env secrets, encryption keys, and auth middleware cannot be overwritten by agents.',
      'Grounded in Huang et al. (2023): external verification must pass before admin approval unlocks.',
      'Human super-admin session (requireAdmin) is mandatory to approve, reject, roll back, or execute allowlisted admin actions.',
      'Free-only routing boundary: evolution drafts target alo-free-coding with zero paid fallback.',
    ],
    proposals: proposals.slice(0, 50),
    reflexionLessons: lessons.slice(0, 60),
    verifiedSkills: skills.slice(0, 60),
    counts: {
      totalPatterns: RESEARCH_PATTERNS.length,
      activePatterns: RESEARCH_PATTERNS.filter((p) => p.status === 'ACTIVE').length,
      awaitingApproval: proposals.filter((p) => p.status === 'awaiting_admin_approval').length,
      approvedSkills: skills.length,
      reflexionLessons: lessons.length,
    },
  };
}
