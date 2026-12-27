// Product identity registry. Each product inherits the parent system: label, icon, and tag tone only.
// `inWorkspace` is false where the product is named in the brand directive but its code is not in this repository.
import { Bot, Clapperboard, Code2, LayoutDashboard, Mic, Network, ShieldCheck } from 'lucide-react';
import type { ComponentType } from 'react';

export type ProductTone = 'primary' | 'accent' | 'info' | 'neutral';

export interface ProductIdentity {
  id: string;
  name: string;
  tagline: string;
  icon: ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
  tone: ProductTone;
  inWorkspace: boolean;
}

export const PRODUCTS: Record<string, ProductIdentity> = {
  'ai-gateway': { id: 'ai-gateway', name: 'ALO AI Gateway', tagline: 'One API for every model provider', icon: Bot, tone: 'primary', inWorkspace: true },
  'control-center': { id: 'control-center', name: 'ALO Control Center', tagline: 'Health, security and governance', icon: LayoutDashboard, tone: 'primary', inWorkspace: true },
  agentos: { id: 'agentos', name: 'AgentOS', tagline: 'Agents, workflows and permissions', icon: Network, tone: 'accent', inWorkspace: true },
  'coding-agent': { id: 'coding-agent', name: 'Coding Agent', tagline: 'Sandboxed engineering tasks', icon: Code2, tone: 'info', inWorkspace: false },
  'alo-voice': { id: 'alo-voice', name: 'ALO Voice', tagline: 'Bangla-first voice systems', icon: Mic, tone: 'accent', inWorkspace: true },
  'video-factory': { id: 'video-factory', name: 'Video Factory', tagline: 'Generated media production', icon: Clapperboard, tone: 'info', inWorkspace: true },
  rvm: { id: 'rvm', name: 'RVM', tagline: 'Verification and review', icon: ShieldCheck, tone: 'neutral', inWorkspace: false },
};
