import type { Response } from 'express';
import type {
  UnifiedInferenceRequest,
  UnifiedInferenceResponse,
  UnifiedMessage,
  UnifiedMessagePart,
  UnifiedToolDefinition,
} from './types.ts';
import { estimateTokenCount } from './security.ts';

// --- Anthropic Messages API (/v1/messages) Translation ---

export interface AnthropicMessagesBody {
  model?: string;
  system?: string | Array<{ type?: string; text?: string }>;
  messages?: Array<{
    role?: string;
    content?: string | Array<Record<string, unknown>>;
  }>;
  tools?: Array<{
    name: string;
    description?: string;
    input_schema?: Record<string, unknown>;
  }>;
  stream?: boolean;
  max_tokens?: number;
  thinking?: { type?: string; budget_tokens?: number };
}

export function parseAnthropicRequest(body: AnthropicMessagesBody): UnifiedInferenceRequest {
  const systemInstruction =
    typeof body.system === 'string'
      ? body.system
      : Array.isArray(body.system)
        ? body.system.map((b) => b.text || '').join('\n').trim() || undefined
        : undefined;

  let needsVision = false;
  let totalText = systemInstruction || '';

  const messages: UnifiedMessage[] = (body.messages || []).map((msg) => {
    const role: UnifiedMessage['role'] =
      msg.role === 'assistant' ? 'assistant' : msg.role === 'system' ? 'system' : 'user';
    const parts: UnifiedMessagePart[] = [];

    if (typeof msg.content === 'string') {
      totalText += msg.content;
      parts.push({ type: 'text', text: msg.content });
    } else if (Array.isArray(msg.content)) {
      for (const block of msg.content) {
        if (block.type === 'text' && typeof block.text === 'string') {
          totalText += block.text;
          parts.push({ type: 'text', text: block.text });
        } else if (block.type === 'image') {
          needsVision = true;
          const src = block.source as { media_type?: string; data?: string; url?: string } | undefined;
          parts.push({
            type: 'image',
            mimeType: src?.media_type || 'image/png',
            data: src?.data,
            url: src?.url,
          });
        } else if (block.type === 'tool_use') {
          parts.push({
            type: 'tool_use',
            toolUseId: String(block.id || ''),
            toolName: String(block.name || ''),
            toolInput: (block.input as Record<string, unknown>) || {},
          });
        } else if (block.type === 'tool_result') {
          const rawContent = block.content;
          const serialized =
            typeof rawContent === 'string' ? rawContent : JSON.stringify(rawContent ?? '');
          totalText += serialized;
          parts.push({
            type: 'tool_result',
            toolUseId: String(block.tool_use_id || ''),
            toolResultContent: serialized,
            isError: Boolean(block.is_error),
          });
        }
      }
    }
    return { role, parts };
  });

  const tools: UnifiedToolDefinition[] = (body.tools || []).map((t) => ({
    name: t.name,
    description: t.description || '',
    inputSchema: t.input_schema || { type: 'object', properties: {} },
  }));

  return {
    protocol: 'anthropic',
    requestedModel: body.model || 'alo-auto',
    systemInstruction,
    messages,
    tools: tools.length > 0 ? tools : undefined,
    stream: Boolean(body.stream),
    maxTokens: body.max_tokens,
    thinkingLevel: body.thinking?.type === 'enabled' ? 'high' : undefined,
    estimatedInputTokens: estimateTokenCount(totalText) + (needsVision ? 512 : 0),
    requiredCapabilities: {
      toolCalling: tools.length > 0,
      vision: needsVision,
      streaming: Boolean(body.stream),
      reasoning: body.thinking?.type === 'enabled',
      structuredOutput: false,
    },
  };
}

export function formatAnthropicResponse(
  res: UnifiedInferenceResponse,
  requestedModel: string
) {
  const content: Array<Record<string, unknown>> = [];
  if (res.thoughts.length > 0) {
    content.push({
      type: 'thinking',
      thinking: res.thoughts.join('\n'),
    });
  }
  if (res.text) {
    content.push({
      type: 'text',
      text: res.text,
    });
  }
  for (const tc of res.toolCalls) {
    content.push({
      type: 'tool_use',
      id: tc.id,
      name: tc.name,
      input: tc.arguments,
    });
  }
  if (content.length === 0) {
    content.push({ type: 'text', text: '' });
  }

  return {
    id: res.id,
    type: 'message',
    role: 'assistant',
    model: requestedModel,
    content,
    stop_reason: res.stopReason,
    stop_sequence: null,
    usage: {
      input_tokens: res.usage.inputTokens,
      output_tokens: res.usage.outputTokens,
    },
    alo_meta: {
      selected_model: res.modelId,
      provider: res.providerId,
      classification: res.classification,
      is_local: res.isLocal,
      token_accounting: res.usage.source,
    },
  };
}

export function writeAnthropicSseStart(res: Response, id: string, requestedModel: string): void {
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();

  const send = (event: string, data: unknown) => {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  send('message_start', {
    type: 'message_start',
    message: {
      id,
      type: 'message',
      role: 'assistant',
      model: requestedModel,
      content: [],
      stop_reason: null,
      stop_sequence: null,
      usage: { input_tokens: 0, output_tokens: 0 },
    },
  });
  send('content_block_start', {
    type: 'content_block_start',
    index: 0,
    content_block: { type: 'text', text: '' },
  });
}

export function writeAnthropicSseDelta(res: Response, text: string): void {
  res.write(
    `event: content_block_delta\ndata: ${JSON.stringify({
      type: 'content_block_delta',
      index: 0,
      delta: { type: 'text_delta', text },
    })}\n\n`
  );
}

export function writeAnthropicSseEnd(
  res: Response,
  stopReason: string,
  outputTokens: number
): void {
  res.write(
    `event: content_block_stop\ndata: ${JSON.stringify({
      type: 'content_block_stop',
      index: 0,
    })}\n\n`
  );
  res.write(
    `event: message_delta\ndata: ${JSON.stringify({
      type: 'message_delta',
      delta: { stop_reason: stopReason, stop_sequence: null },
      usage: { output_tokens: outputTokens },
    })}\n\n`
  );
  res.write(`event: message_stop\ndata: ${JSON.stringify({ type: 'message_stop' })}\n\n`);
  res.end();
}

export function writeAnthropicSseError(res: Response, message: string): void {
  res.write(
    `event: error\ndata: ${JSON.stringify({
      type: 'error',
      error: { type: 'api_error', message },
    })}\n\n`
  );
  res.end();
}

// --- OpenAI Chat Completions API (/v1/chat/completions) Translation ---

export interface OpenAIChatBody {
  model?: string;
  messages?: Array<{
    role?: string;
    content?: string | Array<Record<string, unknown>> | null;
    tool_call_id?: string;
    tool_calls?: Array<{
      id?: string;
      function?: { name?: string; arguments?: string };
    }>;
  }>;
  tools?: Array<{
    type?: string;
    function?: {
      name: string;
      description?: string;
      parameters?: Record<string, unknown>;
    };
  }>;
  stream?: boolean;
  max_tokens?: number;
  response_format?: { type?: string };
}

export function parseOpenAIRequest(body: OpenAIChatBody): UnifiedInferenceRequest {
  let systemInstruction: string | undefined;
  let needsVision = false;
  let totalText = '';

  const messages: UnifiedMessage[] = [];
  for (const msg of body.messages || []) {
    if (msg.role === 'system') {
      const sysText =
        typeof msg.content === 'string'
          ? msg.content
          : Array.isArray(msg.content)
            ? msg.content.map((c) => String(c.text || '')).join('\n')
            : '';
      systemInstruction = systemInstruction ? `${systemInstruction}\n${sysText}` : sysText;
      totalText += sysText;
      continue;
    }

    if (msg.role === 'tool') {
      const contentStr = typeof msg.content === 'string' ? msg.content : JSON.stringify(msg.content ?? '');
      totalText += contentStr;
      messages.push({
        role: 'tool',
        parts: [
          {
            type: 'tool_result',
            toolUseId: msg.tool_call_id || '',
            toolResultContent: contentStr,
          },
        ],
      });
      continue;
    }

    const parts: UnifiedMessagePart[] = [];
    if (typeof msg.content === 'string') {
      totalText += msg.content;
      parts.push({ type: 'text', text: msg.content });
    } else if (Array.isArray(msg.content)) {
      for (const part of msg.content) {
        if (part.type === 'text' && typeof part.text === 'string') {
          totalText += part.text;
          parts.push({ type: 'text', text: part.text });
        } else if (part.type === 'image_url') {
          needsVision = true;
          const imgUrl = (part.image_url as { url?: string })?.url || '';
          if (imgUrl.startsWith('data:')) {
            const match = imgUrl.match(/^data:([^;]+);base64,(.+)$/);
            if (match) {
              parts.push({ type: 'image', mimeType: match[1], data: match[2] });
            }
          } else {
            parts.push({ type: 'image', url: imgUrl });
          }
        }
      }
    }

    if (Array.isArray(msg.tool_calls)) {
      for (const tc of msg.tool_calls) {
        let parsed: Record<string, unknown> = {};
        try {
          parsed = JSON.parse(tc.function?.arguments || '{}');
        } catch {
          parsed = {};
        }
        parts.push({
          type: 'tool_use',
          toolUseId: tc.id || '',
          toolName: tc.function?.name || '',
          toolInput: parsed,
        });
      }
    }

    messages.push({
      role: msg.role === 'assistant' ? 'assistant' : 'user',
      parts,
    });
  }

  const tools: UnifiedToolDefinition[] = (body.tools || [])
    .filter((t) => t.function?.name)
    .map((t) => ({
      name: t.function!.name,
      description: t.function!.description || '',
      inputSchema: t.function!.parameters || { type: 'object', properties: {} },
    }));

  const structuredJson = body.response_format?.type === 'json_object';

  return {
    protocol: 'responses',
    requestedModel: body.model || 'alo-auto',
    systemInstruction,
    messages,
    tools: tools.length > 0 ? tools : undefined,
    stream: Boolean(body.stream),
    maxTokens: body.max_tokens,
    structuredJson,
    estimatedInputTokens: estimateTokenCount(totalText) + (needsVision ? 512 : 0),
    requiredCapabilities: {
      toolCalling: tools.length > 0,
      vision: needsVision,
      streaming: Boolean(body.stream),
      reasoning: false,
      structuredOutput: structuredJson,
    },
  };
}

export function formatOpenAIResponse(res: UnifiedInferenceResponse, requestedModel: string) {
  const toolCalls =
    res.toolCalls.length > 0
      ? res.toolCalls.map((tc) => ({
          id: tc.id,
          type: 'function',
          function: {
            name: tc.name,
            arguments: JSON.stringify(tc.arguments),
          },
        }))
      : undefined;

  return {
    id: res.id,
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model: requestedModel,
    choices: [
      {
        index: 0,
        message: {
          role: 'assistant',
          content: res.text || (toolCalls ? null : ''),
          ...(toolCalls ? { tool_calls: toolCalls } : {}),
        },
        finish_reason: res.stopReason === 'tool_use' ? 'tool_calls' : 'stop',
      },
    ],
    usage: {
      prompt_tokens: res.usage.inputTokens,
      completion_tokens: res.usage.outputTokens,
      total_tokens: res.usage.totalTokens,
    },
    alo_meta: {
      selected_model: res.modelId,
      provider: res.providerId,
      classification: res.classification,
      is_local: res.isLocal,
      token_accounting: res.usage.source,
    },
  };
}

export function writeOpenAISseStart(res: Response): void {
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();
}

export function writeOpenAISseDelta(
  res: Response,
  id: string,
  requestedModel: string,
  content: string
): void {
  res.write(
    `data: ${JSON.stringify({
      id,
      object: 'chat.completion.chunk',
      created: Math.floor(Date.now() / 1000),
      model: requestedModel,
      choices: [{ index: 0, delta: { content }, finish_reason: null }],
    })}\n\n`
  );
}

export function writeOpenAISseEnd(
  res: Response,
  id: string,
  requestedModel: string,
  finishReason: string
): void {
  res.write(
    `data: ${JSON.stringify({
      id,
      object: 'chat.completion.chunk',
      created: Math.floor(Date.now() / 1000),
      model: requestedModel,
      choices: [{ index: 0, delta: {}, finish_reason: finishReason }],
    })}\n\n`
  );
  res.write('data: [DONE]\n\n');
  res.end();
}

// --- OpenAI Responses API (/v1/responses) Translation ---

export interface OpenAIResponsesBody {
  model?: string;
  instructions?: string;
  input?:
    | string
    | Array<{
        role?: string;
        content?: string | Array<Record<string, unknown>>;
      }>;
  tools?: Array<{
    type?: string;
    name?: string;
    description?: string;
    parameters?: Record<string, unknown>;
    function?: {
      name: string;
      description?: string;
      parameters?: Record<string, unknown>;
    };
  }>;
  stream?: boolean;
  max_output_tokens?: number;
  text?: {
    format?: { type?: string };
  };
}

export function parseResponsesRequest(body: OpenAIResponsesBody): UnifiedInferenceRequest {
  const systemInstruction = typeof body.instructions === 'string' && body.instructions.trim()
    ? body.instructions.trim()
    : undefined;
  let needsVision = false;
  let totalText = systemInstruction || '';
  const messages: UnifiedMessage[] = [];

  if (typeof body.input === 'string') {
    totalText += body.input;
    messages.push({ role: 'user', parts: [{ type: 'text', text: body.input }] });
  } else if (Array.isArray(body.input)) {
    for (const item of body.input) {
      const role: UnifiedMessage['role'] =
        item.role === 'assistant' ? 'assistant' : item.role === 'system' ? 'system' : 'user';
      const parts: UnifiedMessagePart[] = [];
      if (typeof item.content === 'string') {
        totalText += item.content;
        parts.push({ type: 'text', text: item.content });
      } else if (Array.isArray(item.content)) {
        for (const block of item.content) {
          if ((block.type === 'input_text' || block.type === 'output_text' || block.type === 'text') && typeof block.text === 'string') {
            totalText += block.text;
            parts.push({ type: 'text', text: block.text });
          } else if (block.type === 'input_image') {
            needsVision = true;
            const imgUrl = typeof block.image_url === 'string'
              ? block.image_url
              : (block.image_url as { url?: string } | undefined)?.url || '';
            if (imgUrl.startsWith('data:')) {
              const match = imgUrl.match(/^data:([^;]+);base64,(.+)$/);
              if (match) {
                parts.push({ type: 'image', mimeType: match[1], data: match[2] });
              }
            } else if (imgUrl) {
              parts.push({ type: 'image', url: imgUrl });
            }
          }
        }
      }
      if (parts.length > 0) {
        messages.push({ role, parts });
      }
    }
  }

  const tools: UnifiedToolDefinition[] = (body.tools || [])
    .map((t) => {
      const name = t.name || t.function?.name;
      if (!name) return null;
      return {
        name,
        description: t.description || t.function?.description || '',
        inputSchema: t.parameters || t.function?.parameters || { type: 'object', properties: {} },
      };
    })
    .filter((t): t is UnifiedToolDefinition => Boolean(t));

  const structuredJson =
    body.text?.format?.type === 'json_object' || body.text?.format?.type === 'json_schema';

  return {
    protocol: 'openai',
    requestedModel: body.model || 'alo-auto',
    systemInstruction,
    messages,
    tools: tools.length > 0 ? tools : undefined,
    stream: Boolean(body.stream),
    maxTokens: body.max_output_tokens,
    structuredJson,
    estimatedInputTokens: estimateTokenCount(totalText) + (needsVision ? 512 : 0),
    requiredCapabilities: {
      toolCalling: tools.length > 0,
      vision: needsVision,
      streaming: Boolean(body.stream),
      reasoning: false,
      structuredOutput: structuredJson,
    },
  };
}

export function formatResponsesOutput(res: UnifiedInferenceResponse, requestedModel: string) {
  const output: Array<Record<string, unknown>> = [];
  if (res.thoughts.length > 0) {
    output.push({
      id: `rs_${res.id}`,
      type: 'reasoning',
      summary: res.thoughts.map((text) => ({ type: 'summary_text', text })),
    });
  }
  if (res.text || res.toolCalls.length === 0) {
    output.push({
      id: `msg_${res.id}`,
      type: 'message',
      status: 'completed',
      role: 'assistant',
      content: [
        {
          type: 'output_text',
          text: res.text || '',
          annotations: [],
        },
      ],
    });
  }
  for (const tc of res.toolCalls) {
    output.push({
      id: tc.id,
      type: 'function_call',
      call_id: tc.id,
      name: tc.name,
      arguments: JSON.stringify(tc.arguments),
      status: 'completed',
    });
  }

  return {
    id: `resp_${res.id.replace(/^resp_/, '')}`,
    object: 'response',
    created_at: Math.floor(Date.now() / 1000),
    status: 'completed',
    model: requestedModel,
    output,
    output_text: res.text || '',
    usage: {
      input_tokens: res.usage.inputTokens,
      output_tokens: res.usage.outputTokens,
      total_tokens: res.usage.totalTokens,
    },
    alo_meta: {
      selected_model: res.modelId,
      provider: res.providerId,
      classification: res.classification,
      is_local: res.isLocal,
      token_accounting: res.usage.source,
    },
  };
}

export function writeResponsesSseStart(res: Response, responseId: string, requestedModel: string): void {
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();

  const send = (event: string, data: unknown) => {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  send('response.created', {
    type: 'response.created',
    response: {
      id: responseId,
      object: 'response',
      status: 'in_progress',
      model: requestedModel,
      output: [],
    },
  });
}

export function writeResponsesSseDelta(res: Response, responseId: string, delta: string): void {
  res.write(
    `event: response.output_text.delta\ndata: ${JSON.stringify({
      type: 'response.output_text.delta',
      response_id: responseId,
      output_index: 0,
      content_index: 0,
      delta,
    })}\n\n`
  );
}

export function writeResponsesSseEnd(
  res: Response,
  responseId: string,
  requestedModel: string,
  fullText: string,
  usage: { inputTokens: number; outputTokens: number }
): void {
  res.write(
    `event: response.completed\ndata: ${JSON.stringify({
      type: 'response.completed',
      response: {
        id: responseId,
        object: 'response',
        status: 'completed',
        model: requestedModel,
        output: [
          {
            type: 'message',
            status: 'completed',
            role: 'assistant',
            content: [{ type: 'output_text', text: fullText, annotations: [] }],
          },
        ],
        usage: {
          input_tokens: usage.inputTokens,
          output_tokens: usage.outputTokens,
          total_tokens: usage.inputTokens + usage.outputTokens,
        },
      },
    })}\n\n`
  );
  res.write('data: [DONE]\n\n');
  res.end();
}

