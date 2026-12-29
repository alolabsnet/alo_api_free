import type { GatewayDatabaseState, ModelRecord, ProviderCapabilityKind } from './types.ts';

export interface CapabilityGroupDefinition {
  id: string;
  label: string;
  description: string;
  aliases: string[];
  requiredCapabilities?: Array<keyof ModelRecord['capabilities']>;
  classification?: ModelRecord['classification'];
  kind?: ProviderCapabilityKind;
}

export const CAPABILITY_GROUPS: CapabilityGroupDefinition[] = [
  { id: 'chat', label: 'Unified chat', description: 'OpenAI/Anthropic-compatible text chat and fallback routing.', aliases: ['alo-auto', 'alo-free'] },
  { id: 'coding', label: 'Coding and tools', description: 'Chat models with declared tool-calling support.', aliases: ['alo-coding', 'alo-free-coding'], requiredCapabilities: ['toolCalling'] },
  { id: 'vision', label: 'Vision input', description: 'Models with declared image-input support; never silently downgraded.', aliases: ['alo-vision'], requiredCapabilities: ['vision'] },
  { id: 'streaming', label: 'Streaming', description: 'Models with declared streaming support.', aliases: ['alo-fast'], requiredCapabilities: ['streaming'] },
  { id: 'reasoning', label: 'Reasoning', description: 'Models that explicitly advertise reasoning support.', aliases: ['alo-reasoning'], requiredCapabilities: ['reasoning'] },
  { id: 'structured_output', label: 'Structured output', description: 'Models with declared structured JSON output support.', aliases: [], requiredCapabilities: ['structuredOutput'] },
  { id: 'local', label: 'Local inference', description: 'Local engines only; hosted fallback is not implied.', aliases: ['alo-local'], classification: 'local' },
  { id: 'embeddings', label: 'Embeddings', description: 'Dedicated embedding endpoint models.', aliases: ['alo-embedding'], kind: 'embeddings' },
  { id: 'image_generation', label: 'Image generation', description: 'Dedicated image-generation endpoint models.', aliases: ['alo-image'], kind: 'image-generation' },
  { id: 'audio_speech', label: 'Audio speech', description: 'Dedicated text-to-speech endpoint models.', aliases: ['alo-audio'], kind: 'tts' },
  { id: 'video_generation', label: 'Video generation', description: 'Dedicated video-generation endpoint models.', aliases: ['alo-video'], kind: 'video-generation' },
];

export interface CapabilityGroupView {
  id: string;
  label: string;
  description: string;
  aliases: string[];
  requiredCapabilities: string[];
  modelCount: number;
  readyCount: number;
  models: Array<{ id: string; providerId: string; validationStatus: string; availability: string }>;
  verificationStatus: 'registry_only' | 'live_verified';
}

function matches(model: ModelRecord, definition: CapabilityGroupDefinition): boolean {
  if (!model.enabled || model.classification === 'disabled') return false;
  if (definition.classification && model.classification !== definition.classification) return false;
  if (definition.kind && model.kind !== definition.kind) return false;
  if (!definition.kind && model.kind && model.kind !== 'chat') return false;
  return (definition.requiredCapabilities || []).every((capability) => model.capabilities[capability]);
}

/**
 * Project registry capabilities without claiming live availability. A model is
 * ready only when its own validation/availability and parent provider health
 * are both positive; unknown health remains visible but is not ready.
 */
export function buildCapabilityGroups(state: GatewayDatabaseState): CapabilityGroupView[] {
  const providers = state.providers || [];
  const aliasBindings = state.routingPolicy?.aliasBindings || {};
  return CAPABILITY_GROUPS.map((definition) => {
    const models = (state.models || []).filter((model) => matches(model, definition));
    const views = models.map((model) => {
      const provider = providers.find((candidate) => candidate.id === model.providerId);
      const ready = model.validationStatus === 'validated'
        && model.availability === 'available'
        && provider?.enabled === true
        && provider.healthStatus === 'healthy';
      return {
        id: model.id,
        providerId: model.providerId,
        validationStatus: model.validationStatus,
        availability: model.availability,
        ready,
      };
    });
    return {
      id: definition.id,
      label: definition.label,
      description: definition.description,
      aliases: definition.aliases.filter((alias) => ((aliasBindings as Record<string, string[]>)[alias] || []).length > 0 || alias === 'alo-auto'),
      requiredCapabilities: definition.requiredCapabilities || [],
      modelCount: views.length,
      readyCount: views.filter((model) => model.ready).length,
      models: views.map(({ ready: _ready, ...model }) => model),
      // Health/validation fields are registry signals, not a fresh inference
      // test. Keep the projection explicitly registry-only.
      verificationStatus: 'registry_only',
    };
  });
}
