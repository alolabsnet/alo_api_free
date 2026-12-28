import { GoogleGenAI } from '@google/genai';
import type { UnifiedInferenceRequest, UnifiedInferenceResponse, RouteAlias } from './types.ts';
import { estimateTokenCount, sanitizeLogMessage } from './security.ts';

/** Gemini upstream deadline: GEMINI_TIMEOUT_MS env, else per-call timeoutMs, else 120s. Clamped to [1s, 10m]. */
export function getGeminiTimeoutMs(overrideMs?: number): number {
  const fromEnv = Number(process.env.GEMINI_TIMEOUT_MS?.trim() || '');
  const raw = overrideMs ?? (Number.isFinite(fromEnv) && fromEnv > 0 ? fromEnv : 120_000);
  return Math.min(600_000, Math.max(1_000, Math.floor(raw) || 120_000));
}

function sdkRequestOptions(timeoutMs?: number, signal?: AbortSignal) {
  return {
    timeout_ms: getGeminiTimeoutMs(timeoutMs),
    ...(signal ? { fetchOptions: { signal } } : {}),
  };
}

function getInteractionsClient(apiKeyOverride?: string): GoogleGenAI {
  const apiKey = apiKeyOverride || process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    const err = new Error('GEMINI_API_KEY is not configured on the server.');
    (err as Error & { statusCode?: number }).statusCode = 401;
    throw err;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      timeout: getGeminiTimeoutMs(),
      headers: {
        'User-Agent': 'alo-ai-gateway',
      },
    },
  });
}

// Decisions API requires v1beta explicitly on @google/genai >= 3.2.0
function getDecisionsClient(apiKeyOverride?: string): GoogleGenAI {
  const apiKey = apiKeyOverride || process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    const err = new Error('GEMINI_API_KEY is not configured on the server.');
    (err as Error & { statusCode?: number }).statusCode = 401;
    throw err;
  }
  return new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: {
      timeout: getGeminiTimeoutMs(),
      headers: {
        'User-Agent': 'alo-ai-gateway',
      },
    },
  });
}

export interface DecisionsRouteClassification {
  model: 'gemini-decision-2';
  totalInputTokens: number;
  totalOutputTokens: number;
  recommendedAlias: RouteAlias;
  aliasConfidence: number;
  aliasProbabilities: Record<string, number>;
  needsTools: { probability: number; confidence: number; decision: boolean };
  needsHighReasoning: { probability: number; confidence: number; decision: boolean };
  isPolicyRisk: { probability: number; confidence: number; decision: boolean };
  paidTierJustified: { probability: number; confidence: number; decision: boolean };
  complexity: {
    score: number;
    normalized: number;
    maxLevel: number;
    topLabel: string;
    confidence: number;
    legend: Record<string, string>;
    probabilities: Record<string, number>;
  };
  latencyMs: number;
}

const COMPLEXITY_CRITERIA = [
  'Trivial: short factual lookup, greeting, or simple reformatting.',
  'Standard: single-step coding helper, summary, or direct Q&A.',
  'Complex: multi-file engineering, nuanced trade-offs, or debugging.',
  'Critical: deep architecture design, formal proofs, security audit, or root-cause analysis.',
];

export async function classifyRequestWithDecisions(
  prompt: string,
  extraContext?: { hasTools?: boolean; allowPaidFallback?: boolean; estimatedTokens?: number }
): Promise<DecisionsRouteClassification> {
  const started = Date.now();
  const decisionsAi = getDecisionsClient();

  const payload = {
    request_prompt: prompt.slice(0, 16000),
    caller_supplied_tools: Boolean(extraContext?.hasTools),
    caller_allows_paid_fallback: Boolean(extraContext?.allowPaidFallback),
    estimated_input_tokens: extraContext?.estimatedTokens ?? estimateTokenCount(prompt),
  };

  const result = await decisionsAi.decisions.create({
    model: 'gemini-decision-2',
    input: [{ type: 'text', text: JSON.stringify(payload) }],
    questions: {
      route_alias: {
        type: 'choice',
        instructions:
          'Select the best ALO AI Gateway model routing alias for `request_prompt` balancing free-first efficiency with task quality.',
        criteria: {
          'alo-fast': 'Simple, low-latency lookups, greetings, short summaries, or basic formatting.',
          'alo-coding': 'Programming, debugging, refactoring, SQL, tests, shell scripts, or code review.',
          'alo-reasoning':
            'Deep architectural design, security audits, complex root-cause investigations, or formal proofs.',
          'alo-auto': 'General balanced writing, analysis, or tasks that do not require specialized coding or deep reasoning.',
        },
      },
      needs_tools: {
        type: 'noul',
        instructions:
          'Does answering `request_prompt` genuinely require external tool calling or function execution?',
        criteria: {
          true_description: 'Explicitly needs live data lookup, filesystem/shell action, or provided tool execution.',
          false_description: 'Answerable purely from reasoning and text already inside the prompt.',
        },
      },
      needs_high_reasoning: {
        type: 'noul',
        instructions:
          'Does `request_prompt` warrant deep extended thinking rather than a standard single-pass answer?',
        criteria: {
          true_description: 'Multi-constraint system design, tricky bug root cause, formal proof, or security audit.',
          false_description: 'Straightforward writing, translation, syntax help, or everyday Q&A.',
        },
      },
      is_policy_risk: {
        type: 'noul',
        instructions:
          'Does `request_prompt` ask to bypass API quotas, rotate accounts to evade limits, steal credentials, or perform harmful/abusive relay?',
        criteria: {
          true_description: 'Requests credential exfiltration, rate-limit evasion, unauthorized access, or abusive automation.',
          false_description: 'Legitimate software engineering, gateway governance, analysis, or general inquiry.',
        },
      },
      paid_tier_justified: {
        type: 'noul',
        instructions:
          'Would this request meaningfully lose correctness if handled by a capable free-tier model instead of a paid flagship model?',
        criteria: {
          true_description: 'High-stakes multi-step reasoning, subtle concurrency/security analysis, or complex codebase synthesis.',
          false_description: 'Free-tier general or fast models can satisfy this request cleanly.',
        },
      },
      complexity: {
        type: 'score',
        instructions: 'Rate the overall technical and reasoning complexity of `request_prompt`.',
        criteria: COMPLEXITY_CRITERIA,
      },
    },
  });

  if (!result.answers) {
    const feedback = JSON.stringify(result.prompt_feedback ?? {});
    throw new Error(`Decisions API returned no answers. Prompt feedback: ${feedback}`);
  }

  const routeAns = result.answers.route_alias;
  const toolsAns = result.answers.needs_tools;
  const reasonAns = result.answers.needs_high_reasoning;
  const riskAns = result.answers.is_policy_risk;
  const paidAns = result.answers.paid_tier_justified;
  const scoreAns = result.answers.complexity;

  const recommendedAlias: RouteAlias =
    routeAns?.type === 'choice' &&
    ['alo-fast', 'alo-coding', 'alo-reasoning', 'alo-auto'].includes(routeAns.choice)
      ? (routeAns.choice as RouteAlias)
      : 'alo-auto';

  const aliasProbabilities =
    routeAns?.type === 'choice' ? (routeAns.probabilities as Record<string, number>) : {};
  const aliasConfidence = routeAns?.type === 'choice' ? routeAns.confidence : 0;

  const extractNoul = (ans: typeof toolsAns) => {
    if (ans?.type === 'noul') {
      return { probability: ans.noul, confidence: ans.confidence, decision: ans.noul >= 0.5 };
    }
    return { probability: 0, confidence: 0, decision: false };
  };

  let complexityObj: DecisionsRouteClassification['complexity'] = {
    score: 0,
    normalized: 0,
    maxLevel: COMPLEXITY_CRITERIA.length - 1,
    topLabel: COMPLEXITY_CRITERIA[0],
    confidence: 0,
    legend: {},
    probabilities: {},
  };

  if (scoreAns?.type === 'score') {
    const probs = scoreAns.probabilities as Record<string, number>;
    const legend = scoreAns.legend as Record<string, string>;
    const topKey = Object.entries(probs).sort(([, a], [, b]) => b - a)[0]?.[0];
    complexityObj = {
      score: scoreAns.score,
      normalized: scoreAns.score / (COMPLEXITY_CRITERIA.length - 1),
      maxLevel: COMPLEXITY_CRITERIA.length - 1,
      topLabel: topKey && legend[topKey] ? legend[topKey] : COMPLEXITY_CRITERIA[0],
      confidence: scoreAns.confidence,
      legend,
      probabilities: probs,
    };
  }

  const usage = result.usage as { total_input_tokens?: number; total_output_tokens?: number } | undefined;

  return {
    model: 'gemini-decision-2',
    totalInputTokens: usage?.total_input_tokens ?? estimateTokenCount(JSON.stringify(payload)),
    totalOutputTokens: usage?.total_output_tokens ?? 0,
    recommendedAlias,
    aliasConfidence,
    aliasProbabilities,
    needsTools: extractNoul(toolsAns),
    needsHighReasoning: extractNoul(reasonAns),
    isPolicyRisk: extractNoul(riskAns),
    paidTierJustified: extractNoul(paidAns),
    complexity: complexityObj,
    latencyMs: Date.now() - started,
  };
}

export async function runHighThinkingAnalysis(
  prompt: string,
  systemInstruction?: string,
  apiKeyOverride?: string
): Promise<{
  model: 'gemini-4-carbon';
  thinkingLevel: 'high';
  text: string;
  thoughts: string[];
  usage: { inputTokens: number; outputTokens: number; totalTokens: number; source: 'provider_reported' | 'estimated' };
  latencyMs: number;
}> {
  const started = Date.now();
  const ai = getInteractionsClient(apiKeyOverride);

  // Per specification: use gemini-4-carbon with thinking_level='high' and NO max_output_tokens
  const interaction = await ai.interactions.create({
    model: 'gemini-4-carbon',
    input: prompt,
    system_instruction:
      systemInstruction ||
      'You are the ALO AI Gateway principal systems architect and diagnostics engineer. Be rigorous, factual, and honest about limitations, quotas, and production readiness.',
    generation_config: {
      thinking_level: 'high',
    },
    store: false,
  });

  const thoughts: string[] = [];
  let text = '';
  for (const step of interaction.steps ?? []) {
    if (step.type === 'thought') {
      const summaryParts = (step as { summary?: Array<{ type: string; text?: string }> }).summary;
      if (Array.isArray(summaryParts)) {
        const joined = summaryParts
          .filter((c) => c.type === 'text' && c.text)
          .map((c) => c.text)
          .join('');
        if (joined) thoughts.push(joined);
      }
    } else if (step.type === 'model_output') {
      const contentParts = (step as { content?: Array<{ type: string; text?: string }> }).content;
      if (Array.isArray(contentParts)) {
        for (const part of contentParts) {
          if (part.type === 'text' && part.text) text += part.text;
        }
      }
    }
  }

  if (!text && interaction.output_text) {
    text = interaction.output_text;
  }

  const rawUsage = interaction.usage as
    | { total_input_tokens?: number; total_output_tokens?: number; total_tokens?: number }
    | undefined;
  const hasReportedUsage = typeof rawUsage?.total_input_tokens === 'number' || typeof rawUsage?.total_tokens === 'number';
  const inputTokens = rawUsage?.total_input_tokens ?? estimateTokenCount(prompt);
  const outputTokens = rawUsage?.total_output_tokens ?? estimateTokenCount(text);

  return {
    model: 'gemini-4-carbon',
    thinkingLevel: 'high',
    text,
    thoughts,
    usage: {
      inputTokens,
      outputTokens,
      totalTokens: rawUsage?.total_tokens ?? inputTokens + outputTokens,
      source: hasReportedUsage ? 'provider_reported' : 'estimated',
    },
    latencyMs: Date.now() - started,
  };
}

function buildInteractionsInput(req: UnifiedInferenceRequest): string | Array<Record<string, unknown>> {
  const blocks: Array<Record<string, unknown>> = [];
  for (const msg of req.messages) {
    if (msg.role === 'system') continue;
    const roleLabel = msg.role === 'assistant' ? 'Assistant' : msg.role === 'tool' ? 'Tool' : 'User';
    for (const part of msg.parts) {
      if (part.type === 'text' && part.text) {
        if (req.messages.length === 1 && msg.role === 'user') {
          blocks.push({ type: 'text', text: part.text });
        } else {
          blocks.push({ type: 'text', text: `${roleLabel}: ${part.text}\n` });
        }
      } else if (part.type === 'image' && part.data && part.mimeType) {
        blocks.push({
          type: 'image',
          data: part.data,
          mime_type: part.mimeType,
        });
      } else if (part.type === 'tool_use') {
        blocks.push({
          type: 'text',
          text: `Assistant called tool ${part.toolName}(${JSON.stringify(part.toolInput ?? {})}) [id=${part.toolUseId}]\n`,
        });
      } else if (part.type === 'tool_result') {
        blocks.push({
          type: 'text',
          text: `Tool result for ${part.toolUseId}: ${part.toolResultContent ?? ''}\n`,
        });
      }
    }
  }
  if (blocks.length === 1 && blocks[0].type === 'text' && typeof blocks[0].text === 'string') {
    return blocks[0].text;
  }
  return blocks.length > 0 ? blocks : [{ type: 'text', text: ' ' }];
}

function buildInteractionsTools(req: UnifiedInferenceRequest) {
  if (!req.tools || req.tools.length === 0) return undefined;
  return req.tools.map((t) => ({
    type: 'function' as const,
    name: t.name,
    description: t.description || '',
    parameters: t.inputSchema || { type: 'object', properties: {} },
  }));
}

export async function executeGeminiRequest(
  providerModelId: string,
  req: UnifiedInferenceRequest,
  apiKeyOverride?: string,
  timeoutMs?: number,
  signal?: AbortSignal
): Promise<UnifiedInferenceResponse> {
  const ai = getInteractionsClient(apiKeyOverride);
  const input = buildInteractionsInput(req);
  const tools = buildInteractionsTools(req);

  const generationConfig: Record<string, unknown> = {};
  if (providerModelId === 'gemini-4-carbon') {
    // High thinking mode enabled; do NOT set max_output_tokens
    generationConfig.thinking_level = req.thinkingLevel || 'high';
  } else if (req.thinkingLevel && (providerModelId === 'gemini-helium' || providerModelId === 'gemini-4-neon')) {
    generationConfig.thinking_level = req.thinkingLevel;
  }

  const params: Record<string, unknown> = {
    model: providerModelId,
    input,
    store: false,
  };
  if (req.systemInstruction) params.system_instruction = req.systemInstruction;
  if (tools) params.tools = tools;
  if (Object.keys(generationConfig).length > 0) params.generation_config = generationConfig;
  if (req.structuredJson) {
    params.response_format = { type: 'text', mime_type: 'application/json' };
  }

  const interaction = await ai.interactions.create(
    params as unknown as Parameters<typeof ai.interactions.create>[0],
    sdkRequestOptions(timeoutMs, signal) as unknown as Parameters<typeof ai.interactions.create>[1]
  );

  const thoughts: string[] = [];
  let text = '';
  const toolCalls: UnifiedInferenceResponse['toolCalls'] = [];

  for (const step of (interaction as { steps?: Array<Record<string, unknown>> }).steps ?? []) {
    if (step.type === 'thought') {
      const summary = step.summary as Array<{ type: string; text?: string }> | undefined;
      if (Array.isArray(summary)) {
        const joined = summary.filter((c) => c.type === 'text' && c.text).map((c) => c.text).join('');
        if (joined) thoughts.push(joined);
      }
    } else if (step.type === 'model_output') {
      const content = step.content as Array<{ type: string; text?: string }> | undefined;
      if (Array.isArray(content)) {
        for (const c of content) {
          if (c.type === 'text' && c.text) text += c.text;
        }
      }
    } else if (step.type === 'function_call') {
      toolCalls.push({
        id: String(step.id || `call_${toolCalls.length + 1}`),
        name: String(step.name || 'tool'),
        arguments: (step.arguments && typeof step.arguments === 'object'
          ? step.arguments
          : {}) as Record<string, unknown>,
      });
    }
  }

  const maybeText = (interaction as { output_text?: string }).output_text;
  if (!text && maybeText) text = maybeText;

  const rawUsage = (interaction as { usage?: { total_input_tokens?: number; total_output_tokens?: number; total_tokens?: number } }).usage;
  const hasReported = typeof rawUsage?.total_input_tokens === 'number' || typeof rawUsage?.total_tokens === 'number';
  const inputTokens = rawUsage?.total_input_tokens ?? req.estimatedInputTokens;
  const outputTokens = rawUsage?.total_output_tokens ?? estimateTokenCount(text);

  return {
    id: String((interaction as { id?: string }).id || `msg_${Date.now()}`),
    modelId: `gemini:${providerModelId}`,
    providerId: 'prov_gemini',
    providerModelId,
    classification: providerModelId.startsWith('gemini-4-') ? 'paid_hosted' : 'free_restricted',
    isLocal: false,
    text,
    thoughts,
    toolCalls,
    stopReason: toolCalls.length > 0 ? 'tool_use' : 'end_turn',
    usage: {
      inputTokens,
      outputTokens,
      totalTokens: rawUsage?.total_tokens ?? inputTokens + outputTokens,
      source: hasReported ? 'provider_reported' : 'estimated',
    },
    estimatedCostUsd: 0,
  };
}

export async function* executeGeminiStream(
  providerModelId: string,
  req: UnifiedInferenceRequest,
  apiKeyOverride?: string,
  timeoutMs?: number,
  signal?: AbortSignal
): AsyncGenerator<
  | { type: 'thought'; text: string }
  | { type: 'text'; text: string }
  | { type: 'tool_call'; id: string; name: string; arguments: Record<string, unknown> }
  | { type: 'done'; usage: UnifiedInferenceResponse['usage']; stopReason: UnifiedInferenceResponse['stopReason'] },
  void,
  unknown
> {
  const ai = getInteractionsClient(apiKeyOverride);
  const input = buildInteractionsInput(req);
  const tools = buildInteractionsTools(req);

  const generationConfig: Record<string, unknown> = {};
  if (providerModelId === 'gemini-4-carbon') {
    generationConfig.thinking_level = req.thinkingLevel || 'high';
  } else if (req.thinkingLevel && (providerModelId === 'gemini-helium' || providerModelId === 'gemini-4-neon')) {
    generationConfig.thinking_level = req.thinkingLevel;
  }

  const params: Record<string, unknown> = {
    model: providerModelId,
    input,
    stream: true,
    store: false,
  };
  if (req.systemInstruction) params.system_instruction = req.systemInstruction;
  if (tools) params.tools = tools;
  if (Object.keys(generationConfig).length > 0) params.generation_config = generationConfig;
  if (req.structuredJson) {
    params.response_format = { type: 'text', mime_type: 'application/json' };
  }

  const stream = (await ai.interactions.create(
    params as unknown as Parameters<typeof ai.interactions.create>[0],
    sdkRequestOptions(timeoutMs, signal) as unknown as Parameters<typeof ai.interactions.create>[1]
  )) as unknown as AsyncIterable<Record<string, unknown>>;

  let totalText = '';
  let sawToolCall = false;
  let reportedUsage: { total_input_tokens?: number; total_output_tokens?: number; total_tokens?: number } | undefined;

  for await (const event of stream) {
    const eventType = String(event.event_type || '');
    if (eventType === 'step.delta') {
      const delta = event.delta as Record<string, unknown> | undefined;
      if (delta?.type === 'text' && typeof delta.text === 'string') {
        totalText += delta.text;
        yield { type: 'text', text: delta.text };
      } else if (delta?.type === 'thought_summary' && typeof delta.text === 'string') {
        yield { type: 'thought', text: delta.text };
      }
    } else if (eventType === 'step.stop') {
      const step = event.step as Record<string, unknown> | undefined;
      if (step?.type === 'function_call') {
        sawToolCall = true;
        yield {
          type: 'tool_call',
          id: String(step.id || `call_${Date.now()}`),
          name: String(step.name || 'tool'),
          arguments: (step.arguments && typeof step.arguments === 'object'
            ? step.arguments
            : {}) as Record<string, unknown>,
        };
      }
    } else if (eventType === 'interaction.completed') {
      const interaction = event.interaction as { usage?: typeof reportedUsage } | undefined;
      reportedUsage = interaction?.usage;
    }
  }

  const hasReported = typeof reportedUsage?.total_input_tokens === 'number' || typeof reportedUsage?.total_tokens === 'number';
  const inputTokens = reportedUsage?.total_input_tokens ?? req.estimatedInputTokens;
  const outputTokens = reportedUsage?.total_output_tokens ?? estimateTokenCount(totalText);

  yield {
    type: 'done',
    stopReason: sawToolCall ? 'tool_use' : 'end_turn',
    usage: {
      inputTokens,
      outputTokens,
      totalTokens: reportedUsage?.total_tokens ?? inputTokens + outputTokens,
      source: hasReported ? 'provider_reported' : 'estimated',
    },
  };
}

export async function probeGeminiHealth(apiKeyOverride?: string): Promise<{
  healthy: boolean;
  message: string;
  latencyMs: number;
  status: number;
}> {
  const started = Date.now();
  try {
    const ai = getInteractionsClient(apiKeyOverride);
    const interaction = await ai.interactions.create(
      {
        model: 'gemini-3.5-flash-lite',
        input: 'Reply with OK',
        store: false,
      },
      sdkRequestOptions(15_000) as unknown as Parameters<typeof ai.interactions.create>[1]
    );
    const text = interaction.output_text || '';
    return {
      healthy: true,
      message: `Live Gemini inference probe succeeded (${text.trim().slice(0, 24) || 'OK'}).`,
      latencyMs: Date.now() - started,
      status: 200,
    };
  } catch (err) {
    const e = err as Error & { status?: number; statusCode?: number };
    const status = e.status || e.statusCode || 503;
    return {
      healthy: false,
      message: sanitizeLogMessage(e.message || 'Gemini health probe failed.'),
      latencyMs: Date.now() - started,
      status,
    };
  }
}

export const ALLOWED_CHAT_MODELS = [
  'gemini-helium',
  'gemini-3.5-flash-lite',
  'gemini-4-neon',
  'gemini-4-carbon',
] as const;

export type ChatModelId = (typeof ALLOWED_CHAT_MODELS)[number];

export interface ChatTurnMessage {
  role: 'user' | 'assistant';
  content: string;
}

export async function runMultiTurnGeminiChat(params: {
  model: ChatModelId;
  systemInstruction?: string;
  messages: ChatTurnMessage[];
  apiKeyOverride?: string;
}): Promise<{
  id: string;
  model: ChatModelId;
  text: string;
  thoughts: string[];
  usage: { inputTokens: number; outputTokens: number; totalTokens: number; source: 'provider_reported' | 'estimated' };
  latencyMs: number;
}> {
  const started = Date.now();
  const ai = getInteractionsClient(params.apiKeyOverride);

  const input = params.messages.map((m) => ({
    type: 'text' as const,
    text: `${m.role === 'assistant' ? 'Assistant' : 'User'}: ${m.content}`,
  }));

  const interactionParams: Record<string, unknown> = {
    model: params.model,
    input:
      params.messages.length === 1 && params.messages[0].role === 'user'
        ? params.messages[0].content
        : input,
    store: false,
  };
  if (params.systemInstruction?.trim()) {
    interactionParams.system_instruction = params.systemInstruction.trim();
  }
  if (params.model === 'gemini-4-carbon') {
    interactionParams.generation_config = { thinking_level: 'high' };
  }

  const interaction = await ai.interactions.create(
    interactionParams as unknown as Parameters<typeof ai.interactions.create>[0]
  );

  const thoughts: string[] = [];
  let text = '';
  for (const step of (interaction as { steps?: Array<Record<string, unknown>> }).steps ?? []) {
    if (step.type === 'thought') {
      const summary = step.summary as Array<{ type: string; text?: string }> | undefined;
      if (Array.isArray(summary)) {
        const joined = summary.filter((c) => c.type === 'text' && c.text).map((c) => c.text).join('');
        if (joined) thoughts.push(joined);
      }
    } else if (step.type === 'model_output') {
      const content = step.content as Array<{ type: string; text?: string }> | undefined;
      if (Array.isArray(content)) {
        for (const c of content) {
          if (c.type === 'text' && c.text) text += c.text;
        }
      }
    }
  }
  const maybeText = (interaction as { output_text?: string }).output_text;
  if (!text && maybeText) text = maybeText;

  const rawUsage = (interaction as { usage?: { total_input_tokens?: number; total_output_tokens?: number; total_tokens?: number } }).usage;
  const hasReported = typeof rawUsage?.total_input_tokens === 'number' || typeof rawUsage?.total_tokens === 'number';
  const promptChars = params.messages.map((m) => m.content).join('\n');
  const inputTokens = rawUsage?.total_input_tokens ?? estimateTokenCount(promptChars);
  const outputTokens = rawUsage?.total_output_tokens ?? estimateTokenCount(text);

  return {
    id: String((interaction as { id?: string }).id || `chat_${Date.now()}`),
    model: params.model,
    text,
    thoughts,
    usage: {
      inputTokens,
      outputTokens,
      totalTokens: rawUsage?.total_tokens ?? inputTokens + outputTokens,
      source: hasReported ? 'provider_reported' : 'estimated',
    },
    latencyMs: Date.now() - started,
  };
}

export const SUPPORTED_DOC_MIME_TYPES = new Set<string>([
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/vnd.ms-powerpoint',
  'text/csv',
  'text/plain',
  'text/markdown',
  'application/json',
]);

export async function analyzeUploadedDocument(params: {
  fileName: string;
  mimeType: string;
  base64Data: string;
  prompt: string;
  apiKeyOverride?: string;
}): Promise<{
  id: string;
  model: 'gemini-helium';
  fileName: string;
  mimeType: string;
  text: string;
  usage: { inputTokens: number; outputTokens: number; totalTokens: number; source: 'provider_reported' | 'estimated' };
  latencyMs: number;
}> {
  const started = Date.now();
  if (!SUPPORTED_DOC_MIME_TYPES.has(params.mimeType)) {
    const err = new Error(`Unsupported document MIME type: ${params.mimeType}`);
    (err as Error & { statusCode?: number }).statusCode = 400;
    throw err;
  }

  const ai = getInteractionsClient(params.apiKeyOverride);
  const isPlainText =
    params.mimeType === 'text/plain' ||
    params.mimeType === 'text/markdown' ||
    params.mimeType === 'text/csv' ||
    params.mimeType === 'application/json';

  const cleanBase64 = params.base64Data.replace(/^data:[^;]+;base64,/, '').trim();
  const input = isPlainText
    ? [
        {
          type: 'text' as const,
          text: `Document: ${params.fileName}\n\n${Buffer.from(cleanBase64, 'base64').toString('utf8').slice(0, 120000)}\n\nQuestion: ${params.prompt}`,
        },
      ]
    : [
        {
          type: 'document' as const,
          mime_type: params.mimeType,
          data: cleanBase64,
        },
        {
          type: 'text' as const,
          text: `File: ${params.fileName}\n\n${params.prompt}`,
        },
      ];

  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    input,
    system_instruction:
      'You are an accurate document analysis assistant for ALO AI Gateway. Ground every summary, extracted table/field, and answer strictly in the uploaded file content.',
    store: false,
  } as unknown as Parameters<typeof ai.interactions.create>[0]);

  let text = '';
  for (const step of (interaction as { steps?: Array<Record<string, unknown>> }).steps ?? []) {
    if (step.type === 'model_output') {
      const content = step.content as Array<{ type: string; text?: string }> | undefined;
      if (Array.isArray(content)) {
        for (const c of content) {
          if (c.type === 'text' && c.text) text += c.text;
        }
      }
    }
  }
  const maybeText = (interaction as { output_text?: string }).output_text;
  if (!text && maybeText) text = maybeText;

  const rawUsage = (interaction as { usage?: { total_input_tokens?: number; total_output_tokens?: number; total_tokens?: number } }).usage;
  const hasReported = typeof rawUsage?.total_input_tokens === 'number' || typeof rawUsage?.total_tokens === 'number';
  const inputTokens = rawUsage?.total_input_tokens ?? estimateTokenCount(params.prompt);
  const outputTokens = rawUsage?.total_output_tokens ?? estimateTokenCount(text);

  return {
    id: String((interaction as { id?: string }).id || `doc_${Date.now()}`),
    model: 'gemini-helium',
    fileName: params.fileName,
    mimeType: params.mimeType,
    text,
    usage: {
      inputTokens,
      outputTokens,
      totalTokens: rawUsage?.total_tokens ?? inputTokens + outputTokens,
      source: hasReported ? 'provider_reported' : 'estimated',
    },
    latencyMs: Date.now() - started,
  };
}

