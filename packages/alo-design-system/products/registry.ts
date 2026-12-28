/**
 * ALO Labs Product Ecosystem Visual Identity Registry
 *
 * Every product inherits the ALO Labs parent palette (#F4510B, #1454B8, #101D50).
 * Product identities are expressed via short labels, domain labels, icons, and
 * controlled emphasis between ALO Blue (intelligence/infra) and ALO Orange (action/craft).
 */

export type AloProductGroup =
  | 'Core Platforms'
  | 'Engineering & Intelligence'
  | 'AI Applications';

export type AloProductId =
  | 'alo-website'
  | 'alo-ai'
  | 'alo-control-center'
  | 'alo-agentos'
  | 'alo-developer'
  | 'urece'
  | 'rea'
  | 'rvm'
  | 'alo-security'
  | 'alo-coder'
  | 'digital-human'
  | 'alo-voice'
  | 'alo-image-studio'
  | 'alo-media'
  | 'alo-workspace';

export interface AloProductConfig {
  id: AloProductId;
  name: string;
  shortName: string;
  group: AloProductGroup;
  domain: string;
  tagline: string;
  primaryRole: 'blue' | 'orange' | 'navy';
  workspaceStatus: 'IMPLEMENTED' | 'PARTIAL' | 'MISSING' | 'BLOCKED';
  notes: string;
}

export const ALO_PRODUCTS: Record<AloProductId, AloProductConfig> = {
  'alo-website': {
    id: 'alo-website',
    name: 'ALO Labs',
    shortName: 'Labs',
    group: 'Core Platforms',
    domain: 'https://alolabs.net',
    tagline: 'Intelligence. Engineered.',
    primaryRole: 'navy',
    workspaceStatus: 'BLOCKED',
    notes: 'Repository not mounted in this workspace.',
  },
  'alo-ai': {
    id: 'alo-ai',
    name: 'ALO AI Gateway',
    shortName: 'AI',
    group: 'Core Platforms',
    domain: 'https://api.alolabs.net',
    tagline: 'Unified multi-provider inference and free-first routing.',
    primaryRole: 'blue',
    workspaceStatus: 'IMPLEMENTED',
    notes: 'Active repository in workspace; integrated with @alolabs/design-system.',
  },
  'alo-control-center': {
    id: 'alo-control-center',
    name: 'ALO Control Center',
    shortName: 'Control',
    group: 'Core Platforms',
    domain: 'https://alolabs.net',
    tagline: 'Enterprise administration, health, governance, and org controls.',
    primaryRole: 'navy',
    workspaceStatus: 'BLOCKED',
    notes: 'Repository not mounted in this workspace.',
  },
  'alo-agentos': {
    id: 'alo-agentos',
    name: 'ALO AgentOS',
    shortName: 'AgentOS',
    group: 'Core Platforms',
    domain: 'https://alolabs.net',
    tagline: 'Agent orchestration, workflows, permissions, and execution.',
    primaryRole: 'orange',
    workspaceStatus: 'BLOCKED',
    notes: 'Repository not mounted in this workspace.',
  },
  'alo-developer': {
    id: 'alo-developer',
    name: 'ALO Developer Platform',
    shortName: 'Developers',
    group: 'Core Platforms',
    domain: 'https://api.alolabs.net',
    tagline: 'SDKs, API documentation, keys, and integration guides.',
    primaryRole: 'blue',
    workspaceStatus: 'PARTIAL',
    notes: 'API docs and key management live inside ALO AI Gateway; standalone portal repo unavailable.',
  },
  urece: {
    id: 'urece',
    name: 'URECE',
    shortName: 'URECE',
    group: 'Engineering & Intelligence',
    domain: 'https://alolabs.net',
    tagline: 'Engineering workspace for inspection, blueprints, and verification.',
    primaryRole: 'navy',
    workspaceStatus: 'BLOCKED',
    notes: 'Repository not mounted in this workspace.',
  },
  rea: {
    id: 'rea',
    name: 'REA',
    shortName: 'REA',
    group: 'Engineering & Intelligence',
    domain: 'https://alolabs.net',
    tagline: 'Investigation workspace for evidence and reverse engineering.',
    primaryRole: 'blue',
    workspaceStatus: 'BLOCKED',
    notes: 'Repository not mounted in this workspace.',
  },
  rvm: {
    id: 'rvm',
    name: 'RVM',
    shortName: 'RVM',
    group: 'Engineering & Intelligence',
    domain: 'https://alolabs.net',
    tagline: 'Verification, testing, validation, and evidence reporting.',
    primaryRole: 'blue',
    workspaceStatus: 'BLOCKED',
    notes: 'Repository not mounted in this workspace.',
  },
  'alo-security': {
    id: 'alo-security',
    name: 'ALO Security & Governance',
    shortName: 'Security',
    group: 'Engineering & Intelligence',
    domain: 'https://alolabs.net',
    tagline: 'Access governance, credential hygiene, and compliance controls.',
    primaryRole: 'navy',
    workspaceStatus: 'PARTIAL',
    notes: 'Gateway-scoped AES-256-GCM pool, audit trail, and RBAC live inside ALO AI Gateway; org-wide suite unavailable.',
  },
  'alo-coder': {
    id: 'alo-coder',
    name: 'Autonomous Coding Agent',
    shortName: 'Coder',
    group: 'Engineering & Intelligence',
    domain: 'https://alolabs.net',
    tagline: 'Automated engineering synthesis and code review workflows.',
    primaryRole: 'orange',
    workspaceStatus: 'BLOCKED',
    notes: 'Repository not mounted in this workspace.',
  },
  'digital-human': {
    id: 'digital-human',
    name: 'Digital Human',
    shortName: 'Human',
    group: 'AI Applications',
    domain: 'https://alolabs.net',
    tagline: 'Interactive embodied AI interface.',
    primaryRole: 'orange',
    workspaceStatus: 'BLOCKED',
    notes: 'Repository not mounted in this workspace.',
  },
  'alo-voice': {
    id: 'alo-voice',
    name: 'ALO Voice',
    shortName: 'Voice',
    group: 'AI Applications',
    domain: 'https://alolabs.net',
    tagline: 'Real-time speech synthesis and transcription tools.',
    primaryRole: 'orange',
    workspaceStatus: 'BLOCKED',
    notes: 'Repository not mounted in this workspace.',
  },
  'alo-image-studio': {
    id: 'alo-image-studio',
    name: 'ALO Image Studio',
    shortName: 'Image',
    group: 'AI Applications',
    domain: 'https://alolabs.net',
    tagline: 'Visual generation and asset editing workspace.',
    primaryRole: 'orange',
    workspaceStatus: 'BLOCKED',
    notes: 'Repository not mounted in this workspace.',
  },
  'alo-media': {
    id: 'alo-media',
    name: 'Video & Media Tools',
    shortName: 'Media',
    group: 'AI Applications',
    domain: 'https://alolabs.net',
    tagline: 'Multimodal media processing and production utilities.',
    primaryRole: 'blue',
    workspaceStatus: 'BLOCKED',
    notes: 'Repository not mounted in this workspace.',
  },
  'alo-workspace': {
    id: 'alo-workspace',
    name: 'Knowledge & Workspace',
    shortName: 'Workspace',
    group: 'AI Applications',
    domain: 'https://alolabs.net',
    tagline: 'Document analysis, knowledge curation, and team collaboration.',
    primaryRole: 'navy',
    workspaceStatus: 'BLOCKED',
    notes: 'Document analyzer lives inside ALO AI Gateway Playground; standalone app unavailable.',
  },
};
