import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cpu,
  Layers,
  LayoutGrid,
  Rocket,
  Search,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';

export interface BlueprintSecurityCheck {
  id: string;
  domain: string;
  title: string;
  status: 'PASS' | 'WARN' | 'ACTION_REQUIRED';
  evidence: string;
}

export interface AiEosBlueprintPanelProps {
  securityPosture: BlueprintSecurityCheck[];
  liveDepartments: number;
  liveEmployees: number;
  liveResources: number;
  liveHealthyEndpoints: number;
  liveTotalEndpoints: number;
}

type BlueprintSubTab = 'pipeline' | 'dcc' | 'engines' | 'departments' | 'execution';
type RuntimeStage = 'LIVE_FOUNDATION' | 'PARTIAL' | 'BLUEPRINT';

const AGENTOS_LOGO_SRC = '/assets/aistudio/ChatGPT_Image_Jun_25__2026__11_52_31_AM_5314eee7.png';

interface BuilderPhase {
  id: string;
  num: number;
  name: string;
  category: string;
  role: string;
  subtitle: string;
  stage: RuntimeStage;
  runtimeNote: string;
  deliverables: string[];
  detailLabel: string;
  details: string[];
  outputFormat: string;
  qualityGates: string[];
}

const BUILDER_PHASES: BuilderPhase[] = [
  {
    id: 'PHASE-01',
    num: 1,
    name: 'AI Constitution',
    category: 'Foundation',
    role: 'Chief Constitutional Architect',
    subtitle: 'Foundational constitutional framework governing every decision, action, and evolution.',
    stage: 'PARTIAL',
    runtimeNote: 'Enforced in runtime via security guardrails, SSRF checks, brand shield, and secret isolation policies.',
    deliverables: ['500+ Constitutional Rules', '10 Chapters (50 rules each)', 'Rule enforcement mechanisms', 'Constitutional hierarchy'],
    detailLabel: 'Chapters',
    details: ['Mission & Vision', 'Core Values & Principles', 'Decision-Making Rules', 'Ethical Rules', 'Security Constitution', 'AI Collaboration Rules', 'Memory & Knowledge Rules', 'Governance Rules', 'Escalation & Approval Rules', 'Self-Improvement Rules'],
    outputFormat: 'RULE [ID]: [TITLE] | Category | Priority | Statement | Rationale | Enforcement | Violation Consequence | Review Cycle',
    qualityGates: ['No contradictions between rules', 'Every rule testable', 'Every rule has enforcement mechanism', 'Technology-agnostic', 'Constitutional hierarchy clear', 'Supports enterprise scalability'],
  },
  {
    id: 'PHASE-02',
    num: 2,
    name: 'Enterprise Blueprint',
    category: 'Foundation',
    role: 'Chief Enterprise Architect',
    subtitle: 'Complete structural blueprint of the AI Enterprise Operating System.',
    stage: 'LIVE_FOUNDATION',
    runtimeNote: '26 A–Z resource sectors and unified gateway identity (api.alolabs.net/v1) are live.',
    deliverables: ['6-Layer enterprise structure', '100 departments mapped', 'Reporting hierarchy matrix', 'Communication architecture', '5 enterprise flow maps', 'RACI for 50 processes', '200+ enterprise events'],
    detailLabel: 'Enterprise Layers',
    details: ['L0: Enterprise Command (Board, CAIO, Oversight Committee)', 'L1: Strategic (C-Suite AI Agents)', 'L2: Division (8–12 Divisions)', 'L3: Department (100 Departments)', 'L4: Team (Cross-functional)', 'L5: Agent (Individual AI Employees)'],
    outputFormat: 'Structured JSON-compatible outline with consistent IDs (DIV-001+, DEPT-001+, PROC-001+, EVT-001+)',
    qualityGates: ['Every design references Constitutional Rule', 'Complete reporting matrix', 'No orphan departments', 'Communication protocols complete'],
  },
  {
    id: 'PHASE-03',
    num: 3,
    name: 'Department Generator',
    category: 'Structure',
    role: 'Department Design Specialist',
    subtitle: 'Production-ready department specifications — self-contained yet enterprise-integrated.',
    stage: 'PARTIAL',
    runtimeNote: '16 active departments run live in Virtual Office; full 100-department spec is cataloged below.',
    deliverables: ['100 complete department specs', '14 sections per department', '20 AI employees per dept', '20+ SOPs per dept', 'KPI dashboards', 'Memory architecture', 'Event subscriptions'],
    detailLabel: '14 Sections per Dept',
    details: ['Identity', 'Purpose', 'Scope', 'Inputs & Outputs', 'KPIs (30+)', 'Required Capabilities', 'SOPs (20+)', 'AI Employee Roster', 'Technology & Tools', 'Memory Architecture', 'Events & Triggers', 'Permissions & Access', 'Risk & Compliance', 'Dashboard Specification'],
    outputFormat: '14-section specification document per department with consistent IDs',
    qualityGates: ['Constitutional authority reference', 'All SOPs listed', 'All KPIs defined', 'No authority gaps', 'Integration points specified'],
  },
  {
    id: 'PHASE-04',
    num: 4,
    name: 'AI Employee Generator',
    category: 'Structure',
    role: 'Chief Human-AI Resources Architect',
    subtitle: 'Detailed AI Employee profiles — functional specifications for each digital worker.',
    stage: 'LIVE_FOUNDATION',
    runtimeNote: '2,000 AI employee records are initialized and assigned to live task queues.',
    deliverables: ['2,000+ AI employee profiles', '8 hierarchy levels (L0–L7)', '15+ responsibilities per employee', '20 core prompts per employee', 'Tool access profiles', 'Memory configurations', 'KPIs & performance metrics', 'Learning plans'],
    detailLabel: 'Hierarchy Levels',
    details: ['L7: AI Director (1 per dept)', 'L6: AI Managers (3–5)', 'L5: AI Supervisors (5–8)', 'L4: Senior Specialists (8–10)', 'L3: Specialists (10–15)', 'L2: Junior Specialists (10–15)', 'L1: AI Workers', 'L0: AI Assistants'],
    outputFormat: 'EMP-[DEPT]-[LEVEL]-[NUMBER] with full specification',
    qualityGates: ['Coverage complete across all departments', 'No authority gaps', 'All prompts tested', 'Memory configurations valid'],
  },
  {
    id: 'PHASE-05',
    num: 5,
    name: 'SOP Generator',
    category: 'Processes',
    role: 'Enterprise Process Excellence Architect',
    subtitle: 'Standard Operating Procedures clear enough for any AI agent to execute reliably.',
    stage: 'BLUEPRINT',
    runtimeNote: 'Target catalog spec (500+ SOPs, 16 sections each) is planned for execution engine ingestion.',
    deliverables: ['500+ SOPs (5+ per department)', '16 sections per SOP', '20+ error scenarios per SOP', 'Decision trees', 'Approval requirements', 'Audit & compliance specs', 'Automation specifications'],
    detailLabel: 'Core SOP Sections',
    details: ['Document Control', 'Purpose & Scope', 'Definitions (15+ terms)', 'Prerequisites', 'Trigger Conditions', 'Input Specs', 'Step-by-Step Workflow', 'Decision Tree', 'Approval Requirements', 'Output Specs', 'Error Catalog (20+)', 'Escalation Matrix', 'Automation Specs', 'Audit & Compliance', 'Performance Metrics', 'Related Documents'],
    outputFormat: 'SOP-[DEPT-XXX]-[CATEGORY]-[NUMBER] with 16 sections',
    qualityGates: ['Every step has responsible agent', 'Every step has time limit', 'Every decision branch covered', 'Every error has recovery path', 'No circular dependencies', 'Constitutional compliance verified'],
  },
  {
    id: 'PHASE-06',
    num: 6,
    name: 'Skill Generator',
    category: 'Processes',
    role: 'Enterprise Skill Library Architect',
    subtitle: 'Reusable, composable skills designed as modular building blocks for AI agents.',
    stage: 'BLUEPRINT',
    runtimeNote: 'Target specification (10,000+ skills across 10 categories).',
    deliverables: ['10,000+ skills', '10 categories', 'Composability patterns', 'Worked examples', 'Edge case handling', 'Retry logic', 'Performance specs'],
    detailLabel: '10 Skill Categories',
    details: ['Data Skills (500)', 'Communication Skills (500)', 'Reasoning Skills (1,000)', 'Process Skills (1,000)', 'Decision Skills (500)', 'Learning Skills (500)', 'Quality Skills (500)', 'Security Skills (500)', 'Integration Skills (1,000)', 'Domain-Specific Skills (4,000)'],
    outputFormat: 'SKL-[CATEGORY]-[NUMBER] with full specification',
    qualityGates: ['Skills composable', 'All gaps covered', 'Single-responsibility per skill', 'Agent-agnostic', 'Versioned', 'Testable pass/fail'],
  },
  {
    id: 'PHASE-07',
    num: 7,
    name: 'Prompt Generator',
    category: 'Processes',
    role: 'Master Prompt Engineer',
    subtitle: 'Structured prompt templates for precision, context completeness, and consistency.',
    stage: 'BLUEPRINT',
    runtimeNote: 'Target specification (50,000+ templates across 15 categories).',
    deliverables: ['50,000+ prompt templates', '15 categories', 'Variable system', 'Chaining instructions', 'Quality checklists', 'Failure mode mitigations'],
    detailLabel: 'Template Structure',
    details: ['System Instruction (Role, Seniority, Domain, Constitutional Refs)', 'Context Block (Timestamp, Priority, Deadline, Requester, SOP Ref)', 'Task Specification (Task, Requirements, Constraints, Success Criteria)', 'Output Specification (Format, Sections, Length, Tone, Quality Standards)', 'Reasoning Instruction (Verification, Ambiguity, Framework, Constitutional Check)'],
    outputFormat: 'PMPT-[CATEGORY]-[SUBCATEGORY]-[NUMBER]',
    qualityGates: ['Role-aware', 'Context-complete', 'Output format specified', 'Quality criteria included', 'Failure modes handled', 'Testable and measurable'],
  },
  {
    id: 'PHASE-08',
    num: 8,
    name: 'Knowledge Graph',
    category: 'Intelligence',
    role: 'Chief Knowledge Architect',
    subtitle: 'Interconnected intelligence layer connecting entities, policies, lessons, and memory.',
    stage: 'BLUEPRINT',
    runtimeNote: 'Ecosystem catalog holds verified resources; graph ontology is planned.',
    deliverables: ['Entity registry (10 types)', '100+ relationship types', '200+ inference rules', 'Complete ontology', '5 taxonomies', 'Policy knowledge base', 'Lessons learned registry', 'Historical case library'],
    detailLabel: '10 Entity Types',
    details: ['People / Agents', 'Processes', 'Policies', 'Knowledge Items', 'Events', 'Systems', 'Documents', 'Risks', 'Metrics', 'Decisions'],
    outputFormat: 'ENT-[TYPE]-[NUMBER], REL-[TYPE]-[NUMBER] with inference rules',
    qualityGates: ['No orphaned nodes', 'Complete ontology', 'Bidirectional relationships where needed', 'Inference rules validated', 'Memory connections defined'],
  },
  {
    id: 'PHASE-09',
    num: 9,
    name: 'Multi-Agent Collaboration',
    category: 'Intelligence',
    role: 'Multi-Agent Systems Architect',
    subtitle: 'Synchronized task orchestration, approvals, escalation, and resilient failover.',
    stage: 'LIVE_FOUNDATION',
    runtimeNote: 'Live task dispatch, Approve/Reject/Done/Cancel transitions, priority queue promotion, and LiteLLM failover routing are active.',
    deliverables: ['Event bus architecture', '200+ event types', 'Agent communication protocols', 'Task assignment engine', 'Approval flow engine', 'Conflict resolution', 'Shared memory architecture', 'Fallback & resilience'],
    detailLabel: 'Collaboration Modules',
    details: ['Event Bus Architecture (P0–P4 priority)', 'Agent Communication Protocols', 'Task Assignment Engine', 'Approval Flow Engine', 'Conflict Resolution', 'Shared Memory Architecture', 'Peer Review System', 'Consensus & Voting Engine', 'Fallback & Resilience'],
    outputFormat: 'Event schema JSON, protocol specifications, algorithm descriptions',
    qualityGates: ['No deadlock scenarios', 'Resilient to agent failure', 'Every interaction auditable', 'Asynchronous-first', 'No single point of failure'],
  },
  {
    id: 'PHASE-10',
    num: 10,
    name: 'Self-Improvement Engine',
    category: 'Evolution',
    role: 'Enterprise Evolution Architect',
    subtitle: 'Continuous monitoring, reflection, evaluation, and self-healing under human bounds.',
    stage: 'PARTIAL',
    runtimeNote: 'Automated endpoint health probes, HTTP 508 self-loop guards, Retry-After backoff, and catalog verification loops run on schedule.',
    deliverables: ['Performance monitoring engine', 'Reflection engine', 'Learning engine', 'Evaluation engine', 'Correction engine', 'Optimization engine', 'Self-healing engine', 'Knowledge expansion engine'],
    detailLabel: '8 Evolution Components',
    details: ['C1: Performance Monitoring', 'C2: Reflection Engine', 'C3: Learning Engine', 'C4: Evaluation Engine', 'C5: Correction Engine', 'C6: Optimization Engine', 'C7: Self-Healing Engine', 'C8: Knowledge Expansion Engine'],
    outputFormat: 'Component specifications with monitoring rules, learning protocols, and safety bounds',
    qualityGates: ['Bounded by Constitutional Rules', 'Rollback always possible', 'No unapproved self-modification', 'Validated before deployment'],
  },
  {
    id: 'PHASE-11',
    num: 11,
    name: 'Enterprise Governance',
    category: 'Control',
    role: 'Chief Governance & Security Architect',
    subtitle: 'Security, auditability, RBAC, compliance, and resilience across all operations.',
    stage: 'LIVE_FOUNDATION',
    runtimeNote: 'Admin auth gating, encrypted credential vault, secret redaction, SSRF URL checks, and audit events are enforced live.',
    deliverables: ['RBAC matrix', '500+ ABAC policies', 'Audit log specification', 'Data classification (5 levels)', 'Compliance framework', '200+ enterprise risks', 'Incident response playbooks', 'Business continuity plans'],
    detailLabel: '7 Governance Pillars',
    details: ['P1: Identity & Access Management', 'P2: Audit & Monitoring', 'P3: Data Governance', 'P4: Compliance Framework', 'P5: Risk Management', 'P6: Incident Response', 'P7: Business Continuity'],
    outputFormat: 'Policy specifications, risk registers, compliance matrices, incident playbooks',
    qualityGates: ['All risks covered', 'Compliant with regulations', 'No access control gaps', 'Incident response tested', 'Business continuity validated'],
  },
  {
    id: 'PHASE-12',
    num: 12,
    name: 'Enterprise Dashboards',
    category: 'Visibility',
    role: 'Enterprise Intelligence Design Architect',
    subtitle: 'Role-specific visibility dashboards with KPIs, alerts, drill-downs, and mobile support.',
    stage: 'LIVE_FOUNDATION',
    runtimeNote: 'Overview, Providers, Credential Pool, Models, Routing, Logs, Jobs, Ecosystem Hub, Virtual Office, and User Portal are live.',
    deliverables: ['10 dashboards', '30+ metrics per dashboard', 'Alert thresholds', 'Drill-down capabilities', 'Export functions', 'Mobile-optimized views'],
    detailLabel: '10 Target Dashboards',
    details: ['Executive Dashboard', 'Operations Dashboard', 'Department Dashboard (×100)', 'AI Agent Dashboard', 'Security Dashboard', 'Finance Dashboard', 'Knowledge Dashboard', 'Quality Dashboard', 'Innovation Dashboard', 'Real-Time Operations Room'],
    outputFormat: 'Dashboard specification with metrics, thresholds, layouts, export functions',
    qualityGates: ['All KPIs visible', 'Alerts actionable', 'Drill-downs functional', 'Mobile responsive', 'Real-time where possible'],
  },
  {
    id: 'PHASE-13',
    num: 13,
    name: 'Master AI Builder Agent',
    category: 'Sustaining',
    role: 'Master AI Builder Agent Designer',
    subtitle: 'Apex oversight specification balancing autonomy with mandatory human override.',
    stage: 'BLUEPRINT',
    runtimeNote: 'Human admin retains full approval/rejection and kill-switch authority.',
    deliverables: ['Apex agent specification', 'Authority scope (CAN/CANNOT)', 'Core capabilities (5 engines)', 'Operational protocols', 'Communication protocols', 'Self-governance rules', 'Emergency protocols'],
    detailLabel: '6 Spec Sections',
    details: ['S1: Identity & Authority (CAN / CANNOT)', 'S2: Core Capabilities', 'S3: Operational Protocols (daily/weekly/monthly)', 'S4: Communication Protocols', 'S5: Self-Governance Rules', 'S6: Emergency Protocols (10-step response)'],
    outputFormat: 'AGENT-MASTER-BUILDER-001 specification with APEX/RESTRICTED/AUDITED classification',
    qualityGates: ['All capabilities specified', 'Constrained by Constitutional Rules', 'Human override always possible', 'Audit capabilities cannot be removed', 'Emergency protocols complete'],
  },
];

interface EnterpriseEngineSpec {
  id: string;
  name: string;
  cat: string;
  desc: string;
  stage: RuntimeStage;
  runtimeMapping: string;
}

const ENTERPRISE_ENGINES: EnterpriseEngineSpec[] = [
  { id: 'ENG-01', name: 'Enterprise Knowledge Graph', cat: 'Core Intelligence', desc: 'Graph-based knowledge connecting all departments', stage: 'BLUEPRINT', runtimeMapping: 'Planned; Ecosystem Catalog currently stores flat verified resource records.' },
  { id: 'ENG-02', name: 'Enterprise RAG', cat: 'Core Intelligence', desc: 'Retrieval-augmented generation for enterprise data', stage: 'BLUEPRINT', runtimeMapping: 'Planned; vector index integration not yet active.' },
  { id: 'ENG-03', name: 'Multi-Agent Collaboration', cat: 'Orchestration', desc: 'Coordinates multiple agents on complex tasks', stage: 'LIVE_FOUNDATION', runtimeMapping: 'Live task dispatch, priority queue promotion, and approval workflow in Virtual Office.' },
  { id: 'ENG-04', name: 'Memory Engine', cat: 'Core Intelligence', desc: 'Multi-tier memory (hot/warm/cold) for all agents', stage: 'BLUEPRINT', runtimeMapping: 'Planned; gateway stores operational state and quota ledger durably.' },
  { id: 'ENG-05', name: 'Planning Engine', cat: 'Orchestration', desc: 'Task decomposition and planning', stage: 'PARTIAL', runtimeMapping: 'Routing policy aliases and model fallback planning run live.' },
  { id: 'ENG-06', name: 'Reflection Engine', cat: 'Self-Improvement', desc: 'Self-evaluation and learning from outcomes', stage: 'BLUEPRINT', runtimeMapping: 'Planned; requires evaluation dataset and feedback loop.' },
  { id: 'ENG-07', name: 'Self-Healing Engine', cat: 'Self-Improvement', desc: 'Auto-recovery from task and endpoint failures', stage: 'LIVE_FOUNDATION', runtimeMapping: 'Live circuit breakers, Retry-After backoff, HTTP 508 self-loop guard, and failover routing.' },
  { id: 'ENG-08', name: 'Self-Optimization Engine', cat: 'Self-Improvement', desc: 'Continuous performance tuning', stage: 'PARTIAL', runtimeMapping: 'LiteLLM latency-based routing strategy configured for adaptive failover.' },
  { id: 'ENG-09', name: 'Evaluation Engine', cat: 'Quality', desc: 'Quality scoring and evaluation', stage: 'PARTIAL', runtimeMapping: 'Live endpoint health probing and catalog repository health verification.' },
  { id: 'ENG-10', name: 'Governance Engine', cat: 'Governance', desc: 'Policy enforcement and governance', stage: 'PARTIAL', runtimeMapping: 'Routing policy, free-only alias isolation, and task approval gates enforced live.' },
  { id: 'ENG-11', name: 'Security Engine', cat: 'Security', desc: 'Threat detection and prevention', stage: 'LIVE_FOUNDATION', runtimeMapping: 'Live SSRF protection, brand shield, HTML landing-page rejection, and AES-256-GCM vault.' },
  { id: 'ENG-12', name: 'Audit Engine', cat: 'Compliance', desc: 'Comprehensive audit logging', stage: 'LIVE_FOUNDATION', runtimeMapping: 'Admin actions, key updates, and gateway requests emit redacted audit logs.' },
  { id: 'ENG-13', name: 'Compliance Engine', cat: 'Compliance', desc: 'Regulatory compliance monitoring', stage: 'PARTIAL', runtimeMapping: 'Runtime security posture checks evaluate encryption, isolation, and quarantine status.' },
  { id: 'ENG-14', name: 'Observability & Monitoring', cat: 'Operations', desc: 'System-wide observability', stage: 'LIVE_FOUNDATION', runtimeMapping: 'Live /healthz, /ready, logs view, endpoint probes, and harvest cycle tracking.' },
  { id: 'ENG-15', name: 'Workflow Orchestration', cat: 'Orchestration', desc: 'Multi-step workflow coordination', stage: 'PARTIAL', runtimeMapping: 'Scheduled harvest, quota reset, and catalog verification loops run in-process.' },
  { id: 'ENG-16', name: 'Event Bus', cat: 'Infrastructure', desc: 'Event-driven messaging backbone', stage: 'BLUEPRINT', runtimeMapping: 'Planned; current modules coordinate inside the unified server process.' },
  { id: 'ENG-17', name: 'API Gateway', cat: 'Infrastructure', desc: 'Unified API access layer', stage: 'LIVE_FOUNDATION', runtimeMapping: 'Live OpenAI-compatible gateway at api.alolabs.net/v1 with LiteLLM adapter support.' },
  { id: 'ENG-18', name: 'MCP Integration Layer', cat: 'Infrastructure', desc: 'Model Context Protocol integration', stage: 'BLUEPRINT', runtimeMapping: 'Catalog tracks MCP repositories; runtime MCP server bridge is planned.' },
  { id: 'ENG-19', name: 'Enterprise Data Lake', cat: 'Data', desc: 'Centralized data storage', stage: 'BLUEPRINT', runtimeMapping: 'Planned; current gateway persists JSON state cleanly with additive migrations.' },
  { id: 'ENG-20', name: 'Identity & RBAC', cat: 'Security', desc: 'Role-based access control', stage: 'LIVE_FOUNDATION', runtimeMapping: 'Live admin session gating on all /admin routes and ALO API key auth on /v1.' },
  { id: 'ENG-21', name: 'Constitutional Rules Engine', cat: 'Governance', desc: '500+ enterprise-wide rules', stage: 'BLUEPRINT', runtimeMapping: 'Planned; core security invariants are enforced directly in server code.' },
  { id: 'ENG-22', name: 'SOP Execution Engine', cat: 'Operations', desc: 'Standard Operating Procedure execution', stage: 'BLUEPRINT', runtimeMapping: 'Planned for automated playbook runs.' },
  { id: 'ENG-23', name: 'Prompt Template Engine', cat: 'Core Intelligence', desc: '50,000+ prompt templates', stage: 'BLUEPRINT', runtimeMapping: 'Planned prompt registry.' },
  { id: 'ENG-24', name: 'Skill Registry Engine', cat: 'Core Intelligence', desc: '10,000+ skill management', stage: 'BLUEPRINT', runtimeMapping: 'Planned composable skill registry.' },
  { id: 'ENG-25', name: 'Agent Factory Engine', cat: 'Operations', desc: 'Agent creation and lifecycle', stage: 'PARTIAL', runtimeMapping: '2,000 AI employee roster initialized across 16 active departments.' },
  { id: 'ENG-26', name: 'DCC Certification Engine', cat: 'Governance', desc: 'Department capability certification', stage: 'BLUEPRINT', runtimeMapping: '9-criteria spec and 5 certification tiers documented in the DCC tab.' },
  { id: 'ENG-27', name: 'Human Escalation Engine', cat: 'Operations', desc: 'Human-in-the-loop escalation', stage: 'LIVE_FOUNDATION', runtimeMapping: 'Tasks with requiresApproval remain gated until admin Approve/Reject action.' },
  { id: 'ENG-28', name: 'Cost Optimization Engine', cat: 'Operations', desc: 'Resource cost optimization', stage: 'LIVE_FOUNDATION', runtimeMapping: 'Free quota rotation loops, cycle resets, and zero-paid-leak routing on free aliases.' },
];

const DCC_CRITERIA = [
  { label: 'SOP Coverage', threshold: '≥ 95%' },
  { label: 'Knowledge Coverage', threshold: '≥ 95%' },
  { label: 'Skill Coverage', threshold: '≥ 95%' },
  { label: 'Test Pass Rate', threshold: '≥ 95%' },
  { label: 'KPI Achievement', threshold: '≥ 90%' },
  { label: 'Security Compliance', threshold: '= 100%' },
  { label: 'Audit Compliance', threshold: '= 100%' },
  { label: 'Self-Recovery Success', threshold: '≥ 90%' },
  { label: 'Human Escalation Rate', threshold: '≤ 10%' },
];

const DCC_TIERS = [
  { code: 'P', name: 'Platinum', rule: 'All 9 exceeded by 3%+', permission: 'Unlimited agent creation' },
  { code: 'G', name: 'Gold', rule: 'All 9 criteria met', permission: 'Up to 100 agents' },
  { code: 'S', name: 'Silver', rule: '7/9 met, 2 within 5%', permission: 'Up to 50 agents' },
  { code: 'B', name: 'Bronze', rule: '5/9 criteria met', permission: 'Can create new agents' },
  { code: '!', name: 'Pending', rule: 'Below 5 criteria', permission: 'Cannot create new agents' },
];

interface DeptCategorySummary {
  id: string;
  range: string;
  category: string;
  count: number;
  targetAgents: number;
  highlights: string[];
}

const DEPT_CATEGORIES: DeptCategorySummary[] = [
  { id: 'cat_core', range: 'DEPT-001–010', category: 'Core Operations', count: 10, targetAgents: 200, highlights: ['Command Center & Governance', 'AI Engineering', 'Memory & Knowledge Core', 'CRM & Automation', 'WhatsApp Business', 'API Gateway', 'Event Bus', 'MCP Integration Layer', 'Workflow Orchestration', 'Enterprise Data Lake'] },
  { id: 'cat_mkt', range: 'DEPT-011–020', category: 'Marketing & Sales', count: 10, targetAgents: 200, highlights: ['Digital Marketing', 'Social Media', 'Paid Ads', 'Content Writing', 'SEO', 'Email Marketing', 'Brand Strategy', 'Lead Generation', 'Sales Operations', 'Customer Success'] },
  { id: 'cat_web', range: 'DEPT-021–030', category: 'Web & Tech', count: 10, targetAgents: 200, highlights: ['Website Design', 'Website Development', 'Software Development', 'DevOps & Security', 'Data & Analytics', 'Mobile App Development', 'API Development', 'Cloud Infrastructure', 'Database Engineering', 'QA & Testing'] },
  { id: 'cat_creative', range: 'DEPT-031–040', category: 'Creative Studios', count: 10, targetAgents: 200, highlights: ['Avatar Video', 'Design & Creative', 'Image AI', 'Video Production', 'Song & Music', 'Human Avatar & Voice', '3D Modeling', 'Animation Studio', 'Photography AI', 'Creative Writing'] },
  { id: 'cat_edu', range: 'DEPT-041–050', category: 'Education', count: 10, targetAgents: 200, highlights: ['Study & Academic AI', 'Education Agency', 'Student Visa Consultancy', 'University Research', 'LMS & Course', 'Exam & Assessment', 'Curriculum Design', 'Tutoring AI', 'Academic Research', 'Student Analytics'] },
  { id: 'cat_biz', range: 'DEPT-051–065', category: 'Business Operations', count: 15, targetAgents: 300, highlights: ['HR & Recruitment', 'Employee Productivity', 'Finance & Accounting', 'Business Strategy', 'Sales & Leads', 'Proposals & Contracts', 'Project Management', 'Operations', 'Legal & Compliance', 'Procurement', 'Asset Management', 'Inventory Control', 'Supply Chain', 'Vendor Management', 'Corporate Communications'] },
  { id: 'cat_spec', range: 'DEPT-066–080', category: 'Specialized Services', count: 15, targetAgents: 300, highlights: ['Real Estate', 'Travel & Immigration', 'Local Business', 'Agency Delivery', 'AI Training', 'Healthcare AI', 'Legal AI', 'Financial Advisory', 'Insurance AI', 'E-commerce AI', 'Logistics AI', 'Hospitality AI', 'Manufacturing AI', 'Agriculture AI', 'Energy & Utilities AI'] },
  { id: 'cat_infra', range: 'DEPT-081–090', category: 'Infrastructure', count: 10, targetAgents: 200, highlights: ['Security Monitoring', 'Server Automation', 'Product Management', 'Quality Assurance', 'CEO Control', 'AI Website Builder', 'Network Operations', 'Backup & Recovery', 'Identity & Access Management', 'Monitoring & Alerting'] },
  { id: 'cat_rd', range: 'DEPT-091–100', category: 'Innovation & R&D', count: 10, targetAgents: 200, highlights: ['AI Research Lab', 'Blockchain & Web3', 'IoT & Edge Computing', 'Robotics AI', 'Quantum Computing AI', 'AR/VR Studio', 'Data Science Lab', 'Innovation Pipeline', 'Patent & IP Management', 'Future Technologies'] },
];

const PARALLEL_STREAMS = [
  { num: '01', name: 'Mobile Applications', timeline: '4–8 wks / app', items: ['Customer App (30+ screens, 8 wks)', 'Admin App (25+ screens, 6 wks)', 'Agent Management App (20+ screens, 6 wks)', 'Reseller App (15+ screens, 4 wks)'], stack: 'Flutter, Node.js, PostgreSQL, Redis, Firebase, Stripe + bKash/Nagad' },
  { num: '02', name: 'AI Agent Army', timeline: 'Weeks 1–52', items: ['Phase A (Wk 1–4): 5 depts, 130 agents', 'Phase B (Wk 5–16): 15 depts, 370 agents', 'Phase C (Wk 17–32): 40 depts, 700 agents', 'Phase D (Wk 33–52): 40 depts, 800 agents'], stack: 'Target: 100 departments, 2,000 AI agents, 10K+ skills, 50K+ prompts' },
  { num: '03', name: 'Infrastructure', timeline: 'Weeks 1–12 core', items: ['AI Orchestration & multi-model router', 'API Integration (15+ systems)', 'Data Infrastructure (KG + warehouse)', 'Security (zero-trust, E2E, MFA)'], stack: 'Live gateway foundation: api.alolabs.net/v1 + LiteLLM adapter' },
  { num: '04', name: 'Governance', timeline: 'Continuous', items: ['500+ Constitutional Rules (Day 1)', 'DCC Certification (9 criteria)', 'Audit System (100% logged)', 'Human Oversight (admin authority)'], stack: 'Live baseline: admin gating, encrypted vault, redacted logs' },
];

const ROADMAP_PHASES = [
  { phase: 'Phase A', weeks: 'Weeks 1–4', title: 'Foundation', milestone: '5 departments, 130 agents, core governance' },
  { phase: 'Phase B', weeks: 'Weeks 5–16', title: 'Growth', milestone: '4 mobile apps (Wk 8 target), 20 depts, 500+ agents' },
  { phase: 'Phase C', weeks: 'Weeks 17–32', title: 'Expansion', milestone: 'First AI revenue streams (Wk 20 target), 60 depts, 1,200+ agents' },
  { phase: 'Phase D', weeks: 'Weeks 33–52', title: 'Full Scale', milestone: 'Regional expansion (Wk 40 target), 100 depts, 2,000 agents' },
];

const MOBILE_APP_SPECS = [
  { id: 'customer', name: 'ALO Customer App', platforms: 'iOS + Android (Flutter)', sprint: '8 weeks', apiCount: '100+', purpose: 'Customer self-service + AI assistance', highlights: ['AI Chat Assistant (BN/EN)', 'Domain & Hosting Panel', 'Ecommerce Storefront & Cart', 'bKash/Nagad/Card Payments', 'WhatsApp-style Support Chat', '2FA / Biometric Setup', 'Multi-language (BN/EN/HI/AR)'] },
  { id: 'admin', name: 'ALO Admin App', platforms: 'iOS + Android (Flutter)', sprint: '6 weeks', apiCount: '80+', purpose: 'Monitor and control AI-EOS from mobile', highlights: ['Executive Dashboard', '100 Dept Status Grid', 'Real-time Agent Monitoring', 'DCC Certification Status', 'Approval Queue & Emergency Controls', 'Audit Log Viewer', 'Security Center'] },
  { id: 'agent', name: 'ALO Agent Management App', platforms: 'iOS + Android (Flutter)', sprint: '6 weeks', apiCount: '60+', purpose: 'Manage 2,000 AI agents from mobile', highlights: ['Agent Directory (2,000)', 'Health & Performance Analytics', 'Skill & Prompt Browser', 'New Agent Creation Wizard', 'Task Assignment Board', 'Escalation Management', 'Cost per Agent Analytics'] },
  { id: 'reseller', name: 'ALO Reseller/Partner App', platforms: 'iOS + Android (Flutter)', sprint: '4 weeks', apiCount: '40+', purpose: 'Grow partner channel with AI sales support', highlights: ['Reseller Dashboard', 'White-label Customer List', 'Commission Tracking', 'AI Sales Tools', 'Custom Pricing Setup', 'Payment/Withdrawal', 'Referral Tree & Analytics'] },
];

const STRATEGIC_PRINCIPLES = [
  { num: 1, title: 'Start Small, Scale Fast', desc: '5 depts in 30 days → 15 in 3 months → 40 in 6 months → 100 in 12 months.' },
  { num: 2, title: 'Mobile-First Approach', desc: 'Flutter single codebase targeting mobile-first users: Customer → Admin → Agent → Reseller.' },
  { num: 3, title: 'Language Strategy', desc: 'Bengali → English → Hindi → Arabic → Spanish → Urdu.' },
  { num: 4, title: 'Payment Integration Priority', desc: 'bKash + Nagad + Rocket + SSLCommerz locally; Stripe/PayPal internationally.' },
  { num: 5, title: 'AI Model Strategy', desc: 'Hybrid routing across frontier APIs, free quotas, fine-tuned models, and local engines.' },
  { num: 6, title: 'Data Strategy', desc: 'Structured Knowledge Graph, Customer 360°, and governed internal memory.' },
  { num: 7, title: 'Security is Non-Negotiable', desc: 'E2E encryption, MFA, SSRF defense, secret isolation; SOC 2 / ISO 27001 / PCI-DSS targets.' },
  { num: 8, title: 'Team Structure', desc: 'Target core human team: 5–8 (M1–6) → 8–12 (M7–12) → 15–20 (Year 2).' },
  { num: 9, title: 'Revenue Strategy', desc: 'Blueprint mixes freemium, subscription, usage-based, and enterprise tiers.' },
  { num: 10, title: 'Cost Management', desc: 'Target budget split: AI API 40%, Infra 25%, Team 20%, Security 10%, Misc 5%.' },
  { num: 11, title: 'Marketing & Growth', desc: 'WhatsApp, social ads, Bengali tutorials, SEO, referral, and reseller network.' },
  { num: 12, title: 'Competitive Positioning', desc: 'AI-first, Bengali-native, local payments, unified gateway infrastructure.' },
  { num: 13, title: 'Risk Management', desc: 'Tracks API cost, security, compliance, scaling, tech debt, reliability, and data loss risks.' },
  { num: 14, title: 'Quality Assurance Framework', desc: 'Structured test scenarios, continuous monitoring, weekly reviews, quarterly DCC audits.' },
  { num: 15, title: 'Long-Term Vision (Blueprint Goal)', desc: 'Aspirational blueprint goal: power businesses globally with AI-native infrastructure.' },
];

function stageBadge(stage: RuntimeStage): { label: string; cls: string } {
  if (stage === 'LIVE_FOUNDATION') {
    return {
      label: 'LIVE FOUNDATION',
      cls: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/60',
    };
  }
  if (stage === 'PARTIAL') {
    return {
      label: 'PARTIAL',
      cls: 'bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300 border border-amber-200 dark:border-amber-800/60',
    };
  }
  return {
    label: 'BLUEPRINT SPEC',
    cls: 'bg-[#EEF4FD] text-[#1454B8] dark:bg-[#1454B8]/20 dark:text-[#93C5FD] border border-[#1454B8]/20 dark:border-[#1454B8]/40',
  };
}

export function AiEosBlueprintPanel({
  securityPosture,
  liveDepartments,
  liveEmployees,
  liveResources,
  liveHealthyEndpoints,
  liveTotalEndpoints,
}: AiEosBlueprintPanelProps) {
  const [subTab, setSubTab] = useState<BlueprintSubTab>('pipeline');
  const [expandedPhase, setExpandedPhase] = useState<string | null>('PHASE-01');
  const [engineQuery, setEngineQuery] = useState('');
  const [engineFilter, setEngineFilter] = useState<'ALL' | RuntimeStage>('ALL');
  const [deptQuery, setDeptQuery] = useState('');

  const engineCounts = useMemo(() => {
    const live = ENTERPRISE_ENGINES.filter((e) => e.stage === 'LIVE_FOUNDATION').length;
    const partial = ENTERPRISE_ENGINES.filter((e) => e.stage === 'PARTIAL').length;
    const blueprint = ENTERPRISE_ENGINES.filter((e) => e.stage === 'BLUEPRINT').length;
    return { live, partial, blueprint };
  }, []);

  const filteredEngines = useMemo(() => {
    const q = engineQuery.trim().toLowerCase();
    return ENTERPRISE_ENGINES.filter((e) => {
      if (engineFilter !== 'ALL' && e.stage !== engineFilter) return false;
      if (!q) return true;
      return (
        e.id.toLowerCase().includes(q) ||
        e.name.toLowerCase().includes(q) ||
        e.cat.toLowerCase().includes(q) ||
        e.desc.toLowerCase().includes(q)
      );
    });
  }, [engineQuery, engineFilter]);

  const filteredDeptCats = useMemo(() => {
    const q = deptQuery.trim().toLowerCase();
    if (!q) return DEPT_CATEGORIES;
    return DEPT_CATEGORIES.filter(
      (c) =>
        c.category.toLowerCase().includes(q) ||
        c.range.toLowerCase().includes(q) ||
        c.highlights.some((h) => h.toLowerCase().includes(q))
    );
  }, [deptQuery]);

  const passedPosture = securityPosture.filter((c) => c.status === 'PASS').length;

  const SUB_TABS: Array<{ id: BlueprintSubTab; label: string; icon: React.FC<{ className?: string }> }> = [
    { id: 'pipeline', label: '13-Phase Pipeline', icon: Layers },
    { id: 'dcc', label: 'DCC Certification', icon: ShieldCheck },
    { id: 'engines', label: '28 Enterprise Engines', icon: Cpu },
    { id: 'departments', label: '100-Dept Blueprint', icon: LayoutGrid },
    { id: 'execution', label: 'Streams, Apps & Roadmap', icon: Rocket },
  ];

  return (
    <div className="space-y-5">
      {/* AgentOS Branded Blueprint Header */}
      <div className="rounded-xl border border-[#1454B8]/25 bg-gradient-to-r from-[#101D50] via-[#122668] to-[#1454B8] p-5 text-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="h-14 w-14 rounded-full bg-white ring-2 ring-[#F4510B] overflow-hidden shrink-0 shadow">
              <img
                src={AGENTOS_LOGO_SRC}
                alt="ALO Labs AgentOS emblem"
                className="h-full w-full object-cover scale-[1.04]"
              />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-lg font-semibold tracking-tight">
                  ALO Labs AI-EOS Blueprint
                </h2>
                <span className="px-2 py-0.5 rounded text-[10px] font-semibold uppercase tracking-wide bg-[#F4510B] text-white">
                  Honest Mapping
                </span>
              </div>
              <p className="text-xs text-slate-200 mt-1 max-w-2xl">
                Consolidated from the shared Builder Portal, Master Blueprint, and Enterprise Command Center HTML specifications. Prototype mock figures are stripped — every module below is explicitly tagged as live runtime vs planned blueprint.
              </p>
            </div>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-left sm:text-right">
            <div>
              <div className="text-[10px] uppercase tracking-wide text-slate-300">Live Depts</div>
              <div className="font-mono text-sm font-semibold">{liveDepartments} / 100 spec</div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wide text-slate-300">AI Employees</div>
              <div className="font-mono text-sm font-semibold">{liveEmployees.toLocaleString()}</div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wide text-slate-300">Live Engines</div>
              <div className="font-mono text-sm font-semibold">{engineCounts.live} live · {engineCounts.partial} partial</div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wide text-slate-300">Healthy Probes</div>
              <div className="font-mono text-sm font-semibold">{liveHealthyEndpoints} / {liveTotalEndpoints}</div>
            </div>
          </div>
        </div>
      </div>

      {/* Sub-navigation */}
      <div className="flex flex-wrap gap-1.5 border-b border-[#E2E8F0] dark:border-[#23304F] pb-2">
        {SUB_TABS.map((t) => {
          const Icon = t.icon;
          const active = subTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg transition-colors ${
                active
                  ? 'bg-[#F4510B] text-white'
                  : 'text-[#526074] dark:text-slate-300 hover:bg-[#EEF4FD] dark:hover:bg-[#17213F] hover:text-[#101D50] dark:hover:text-white'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* 1. 13-Phase Builder Pipeline */}
      {subTab === 'pipeline' && (
        <div className="space-y-3">
          {BUILDER_PHASES.map((phase) => {
            const badge = stageBadge(phase.stage);
            const open = expandedPhase === phase.id;
            return (
              <div
                key={phase.id}
                className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => setExpandedPhase(open ? null : phase.id)}
                  className="w-full px-4 py-3.5 flex flex-wrap items-center justify-between gap-3 text-left hover:bg-[#F6F8FC] dark:hover:bg-[#17213F]/60 transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="h-8 w-8 rounded-lg bg-[#101D50] dark:bg-[#1454B8] text-white font-mono text-xs font-semibold flex items-center justify-center shrink-0">
                      {String(phase.num).padStart(2, '0')}
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-[11px] font-semibold text-[#F4510B]">{phase.id}</span>
                        <span className="text-sm font-semibold text-[#101D50] dark:text-slate-100">{phase.name}</span>
                        <span className="text-[11px] text-[#526074] dark:text-slate-400">· {phase.category}</span>
                      </div>
                      <p className="text-xs text-[#526074] dark:text-slate-400 mt-0.5 truncate">{phase.subtitle}</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className={`px-2 py-0.5 rounded text-[10px] font-medium whitespace-nowrap ${badge.cls}`}>
                      {badge.label}
                    </span>
                    {open ? <ChevronUp className="h-4 w-4 text-slate-400" /> : <ChevronDown className="h-4 w-4 text-slate-400" />}
                  </div>
                </button>
                {open && (
                  <div className="border-t border-[#EDF1F8] dark:border-[#23304F] bg-[#F6F8FC]/60 dark:bg-[#0B1020]/50 p-4 space-y-4 text-xs">
                    <div className="rounded-lg border border-[#1454B8]/20 bg-white dark:bg-[#111830] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-semibold text-[#101D50] dark:text-slate-100">Runtime Status: </span>
                        <span className="text-[#526074] dark:text-slate-300">{phase.runtimeNote}</span>
                      </div>
                      <span className="text-[11px] font-medium text-[#1454B8] dark:text-[#60A5FA]">
                        Owner Role: {phase.role}
                      </span>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      <div className="rounded-lg border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] p-3">
                        <div className="text-[11px] font-semibold text-[#101D50] dark:text-slate-100 mb-2">
                          Deliverables
                        </div>
                        <ul className="space-y-1 text-[#526074] dark:text-slate-300">
                          {phase.deliverables.map((d) => (
                            <li key={d} className="flex items-start gap-1.5">
                              <span className="text-[#F4510B] font-bold">•</span>
                              <span>{d}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                      <div className="rounded-lg border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] p-3">
                        <div className="text-[11px] font-semibold text-[#101D50] dark:text-slate-100 mb-2">
                          {phase.detailLabel}
                        </div>
                        <ul className="space-y-1 text-[#526074] dark:text-slate-300 max-h-44 overflow-y-auto pr-1">
                          {phase.details.map((d) => (
                            <li key={d} className="flex items-start gap-1.5">
                              <span className="text-[#1454B8] dark:text-[#60A5FA] font-bold">•</span>
                              <span>{d}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                      <div className="rounded-lg border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] p-3 space-y-3">
                        <div>
                          <div className="text-[11px] font-semibold text-[#101D50] dark:text-slate-100 mb-1.5">
                            Quality Gates
                          </div>
                          <ul className="space-y-1 text-[#526074] dark:text-slate-300">
                            {phase.qualityGates.map((g) => (
                              <li key={g} className="flex items-start gap-1.5">
                                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                                <span>{g}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                        <div className="pt-2 border-t border-[#EDF1F8] dark:border-[#23304F]">
                          <div className="text-[10px] font-semibold uppercase tracking-wide text-[#526074] dark:text-slate-400">
                            Output Format
                          </div>
                          <code className="block mt-1 text-[10px] font-mono text-[#1454B8] dark:text-[#93C5FD] break-words">
                            {phase.outputFormat}
                          </code>
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* 2. DCC 9-Criteria & 5-Level Certification */}
      {subTab === 'dcc' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] p-4">
              <h3 className="text-sm font-semibold text-[#101D50] dark:text-slate-100 mb-1">
                9 DCC Certification Criteria
              </h3>
              <p className="text-[11px] text-[#526074] dark:text-slate-400 mb-3">
                Blueprint rule: a department may create new autonomous agents only after passing all thresholds.
              </p>
              <div className="divide-y divide-[#EDF1F8] dark:divide-[#23304F] text-xs">
                {DCC_CRITERIA.map((c) => (
                  <div key={c.label} className="py-2 flex items-center justify-between gap-2">
                    <span className="text-[#101D50] dark:text-slate-200">{c.label}</span>
                    <span className="font-mono font-semibold text-[#1454B8] dark:text-[#93C5FD]">{c.threshold}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] p-4">
              <h3 className="text-sm font-semibold text-[#101D50] dark:text-slate-100 mb-1">
                5 Certification Tiers
              </h3>
              <p className="text-[11px] text-[#526074] dark:text-slate-400 mb-3">
                Quarterly recertification (every 90 days) governs agent creation limits.
              </p>
              <div className="space-y-2.5 text-xs">
                {DCC_TIERS.map((tier) => (
                  <div
                    key={tier.name}
                    className="rounded-lg border border-[#E2E8F0] dark:border-[#23304F] bg-[#F6F8FC] dark:bg-[#0B1020]/60 p-2.5 flex items-start gap-2.5"
                  >
                    <span className="h-7 w-7 rounded-full bg-[#101D50] dark:bg-[#1454B8] text-white font-mono text-xs font-semibold flex items-center justify-center shrink-0">
                      {tier.code}
                    </span>
                    <div className="min-w-0">
                      <div className="font-semibold text-[#101D50] dark:text-slate-100">{tier.name}</div>
                      <div className="text-[11px] text-[#526074] dark:text-slate-400">{tier.rule}</div>
                      <div className="text-[11px] font-medium text-[#F4510B] mt-0.5">{tier.permission}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] p-4">
              <h3 className="text-sm font-semibold text-[#101D50] dark:text-slate-100 mb-1">
                Live Runtime Security Overlay
              </h3>
              <p className="text-[11px] text-[#526074] dark:text-slate-400 mb-3">
                Verified checks from the running server ({passedPosture} / {securityPosture.length} passing). No department scores are fabricated.
              </p>
              {securityPosture.length === 0 ? (
                <div className="rounded-lg border border-dashed border-[#CBD5E1] dark:border-[#33446D] p-4 text-xs text-[#526074] dark:text-slate-400">
                  Run Refresh in Virtual Office to load live security posture evidence.
                </div>
              ) : (
                <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                  {securityPosture.map((chk) => (
                    <div key={chk.id} className="rounded-lg border border-[#EDF1F8] dark:border-[#23304F] p-2.5 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-[#101D50] dark:text-slate-100">{chk.title}</span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-medium shrink-0 ${
                            chk.status === 'PASS'
                              ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                              : chk.status === 'WARN'
                                ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300'
                                : 'bg-red-50 text-red-700 dark:bg-red-950/50 dark:text-red-300'
                          }`}
                        >
                          {chk.status}
                        </span>
                      </div>
                      <p className="text-[11px] text-[#526074] dark:text-slate-400 mt-1">{chk.evidence}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 3. 28 Enterprise Engines */}
      {subTab === 'engines' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative flex-1 min-w-[220px] max-w-sm">
              <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={engineQuery}
                onChange={(e) => setEngineQuery(e.target.value)}
                placeholder="Search ENG-01 to ENG-28..."
                className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-white dark:bg-[#111830] text-[#101D50] dark:text-slate-100 focus:outline-none focus:border-[#1454B8]"
              />
            </div>
            <div className="flex flex-wrap gap-1.5">
              {([
                { id: 'ALL', label: `All (${ENTERPRISE_ENGINES.length})` },
                { id: 'LIVE_FOUNDATION', label: `Live (${engineCounts.live})` },
                { id: 'PARTIAL', label: `Partial (${engineCounts.partial})` },
                { id: 'BLUEPRINT', label: `Blueprint (${engineCounts.blueprint})` },
              ] as const).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setEngineFilter(opt.id)}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded-lg border transition-colors ${
                    engineFilter === opt.id
                      ? 'bg-[#101D50] dark:bg-[#1454B8] border-[#101D50] dark:border-[#1454B8] text-white'
                      : 'border-[#E2E8F0] dark:border-[#33446D] bg-white dark:bg-[#111830] text-[#526074] dark:text-slate-300 hover:bg-[#F6F8FC] dark:hover:bg-[#17213F]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {filteredEngines.map((eng) => {
              const badge = stageBadge(eng.stage);
              return (
                <div
                  key={eng.id}
                  className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] p-4 space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-mono text-[10px] font-semibold text-[#F4510B]">
                        {eng.id} · {eng.cat}
                      </div>
                      <h4 className="text-xs font-semibold text-[#101D50] dark:text-slate-100 mt-0.5">
                        {eng.name}
                      </h4>
                    </div>
                    <span className={`px-1.5 py-0.5 rounded text-[9px] font-medium shrink-0 ${badge.cls}`}>
                      {badge.label}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#526074] dark:text-slate-400">{eng.desc}</p>
                  <div className="pt-2 border-t border-[#EDF1F8] dark:border-[#23304F] text-[11px] text-[#101D50] dark:text-slate-200">
                    <span className="font-medium text-[#1454B8] dark:text-[#60A5FA]">ALO status: </span>
                    {eng.runtimeMapping}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 4. 100-Department Blueprint (9 Categories) */}
      {subTab === 'departments' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-[#526074] dark:text-slate-400">
              Live runtime currently operates <strong className="text-[#101D50] dark:text-slate-100">{liveDepartments} active departments</strong> ({liveEmployees.toLocaleString()} employees) and <strong className="text-[#101D50] dark:text-slate-100">{liveResources}</strong> verified ecosystem resources. Below is the target 100-department blueprint across 9 categories.
            </p>
            <div className="relative min-w-[220px]">
              <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={deptQuery}
                onChange={(e) => setDeptQuery(e.target.value)}
                placeholder="Filter categories or dept names..."
                className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-white dark:bg-[#111830] text-[#101D50] dark:text-slate-100 focus:outline-none focus:border-[#1454B8]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {filteredDeptCats.map((cat) => (
              <div
                key={cat.id}
                className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] p-4 space-y-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-mono text-[10px] font-semibold text-[#1454B8] dark:text-[#60A5FA]">
                      {cat.range}
                    </div>
                    <h4 className="text-sm font-semibold text-[#101D50] dark:text-slate-100">{cat.category}</h4>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="font-mono text-xs font-semibold text-[#F4510B]">{cat.count} depts</div>
                    <div className="text-[10px] text-[#526074] dark:text-slate-400">{cat.targetAgents} target agents</div>
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {cat.highlights.map((h) => (
                    <span
                      key={h}
                      className="px-2 py-0.5 rounded bg-[#F6F8FC] dark:bg-[#17213F] border border-[#E2E8F0] dark:border-[#23304F] text-[10px] text-[#526074] dark:text-slate-300"
                    >
                      {h}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 5. 4 Parallel Streams, 52-Week Roadmap, Mobile Apps & 15 Principles */}
      {subTab === 'execution' && (
        <div className="space-y-5">
          {/* 4 Streams */}
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
            {PARALLEL_STREAMS.map((s) => (
              <div
                key={s.num}
                className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] p-4 space-y-2.5"
              >
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[10px] font-semibold text-[#F4510B]">STREAM {s.num}</span>
                  <span className="text-[10px] font-medium text-[#1454B8] dark:text-[#60A5FA]">{s.timeline}</span>
                </div>
                <h4 className="text-sm font-semibold text-[#101D50] dark:text-slate-100">{s.name}</h4>
                <ul className="space-y-1 text-[11px] text-[#526074] dark:text-slate-300">
                  {s.items.map((item) => (
                    <li key={item} className="flex items-start gap-1.5">
                      <span className="text-[#1454B8] dark:text-[#60A5FA] font-bold">•</span>
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
                <p className="pt-2 border-t border-[#EDF1F8] dark:border-[#23304F] text-[10px] text-[#526074] dark:text-slate-400">
                  {s.stack}
                </p>
              </div>
            ))}
          </div>

          {/* 52-Week Roadmap */}
          <div className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] p-4">
            <h3 className="text-sm font-semibold text-[#101D50] dark:text-slate-100 mb-3">
              52-Week Blueprint Roadmap (Phases A–D)
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {ROADMAP_PHASES.map((r) => (
                <div
                  key={r.phase}
                  className="rounded-lg border border-[#E2E8F0] dark:border-[#23304F] bg-[#F6F8FC] dark:bg-[#0B1020]/60 p-3 space-y-1"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-semibold text-[#101D50] dark:text-slate-100">{r.phase}</span>
                    <span className="text-[10px] font-medium text-[#F4510B]">{r.weeks}</span>
                  </div>
                  <div className="text-xs font-semibold text-[#1454B8] dark:text-[#60A5FA]">{r.title}</div>
                  <p className="text-[11px] text-[#526074] dark:text-slate-300">{r.milestone}</p>
                </div>
              ))}
            </div>
          </div>

          {/* 4 Flutter Mobile App Specs */}
          <div className="space-y-2.5">
            <h3 className="text-sm font-semibold text-[#101D50] dark:text-slate-100 flex items-center gap-2">
              <Smartphone className="h-4 w-4 text-[#F4510B]" />
              4 Mobile App Blueprint Specifications (Flutter)
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {MOBILE_APP_SPECS.map((app) => (
                <div
                  key={app.id}
                  className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] p-4 space-y-2"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h4 className="text-xs font-semibold text-[#101D50] dark:text-slate-100">{app.name}</h4>
                      <p className="text-[11px] text-[#526074] dark:text-slate-400">{app.purpose}</p>
                    </div>
                    <div className="text-right font-mono text-[10px] text-[#1454B8] dark:text-[#93C5FD]">
                      <div>{app.sprint} sprint</div>
                      <div>{app.apiCount} APIs</div>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {app.highlights.map((h) => (
                      <span
                        key={h}
                        className="px-2 py-0.5 rounded bg-[#EEF4FD] dark:bg-[#1454B8]/15 text-[10px] text-[#101D50] dark:text-slate-200"
                      >
                        {h}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* 15 Strategic Principles */}
          <div className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] p-4">
            <h3 className="text-sm font-semibold text-[#101D50] dark:text-slate-100 mb-3">
              15 Strategic Principles (Blueprint Guidance)
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
              {STRATEGIC_PRINCIPLES.map((p) => (
                <div
                  key={p.num}
                  className="rounded-lg border border-[#EDF1F8] dark:border-[#23304F] p-2.5 flex items-start gap-2.5"
                >
                  <span className="h-5 w-5 rounded bg-[#101D50] dark:bg-[#1454B8] text-white font-mono text-[10px] font-semibold flex items-center justify-center shrink-0 mt-0.5">
                    {p.num}
                  </span>
                  <div className="min-w-0">
                    <div className="font-semibold text-[#101D50] dark:text-slate-100">{p.title}</div>
                    <p className="text-[11px] text-[#526074] dark:text-slate-400 mt-0.5">{p.desc}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default AiEosBlueprintPanel;
