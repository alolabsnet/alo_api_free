import React, { useState } from 'react';
import { Send, ChevronDown, ChevronRight } from 'lucide-react';
import type { ModelItem, ThinkingAnalysisResult, RouteAlias } from '../types';
import { apiFetch, getAdminToken } from '../api';

interface PlaygroundViewProps {
  models: ModelItem[];
  onUpdated: () => Promise<void>;
  isAdmin?: boolean;
  onRequireAdmin?: () => void;
}

type Mode = 'anthropic' | 'openai' | 'thinking';

export function PlaygroundView({ models, onUpdated, isAdmin = false, onRequireAdmin }: PlaygroundViewProps) {
  const [mode, setMode] = useState<Mode>('anthropic');
  const [selectedModel, setSelectedModel] = useState<string>('alo-auto');
  const [systemPrompt, setSystemPrompt] = useState('You are a concise, precise engineering assistant.');
  const [userPrompt, setUserPrompt] = useState('Explain in three bullet points how circuit breakers protect an AI inference gateway during upstream HTTP 429 bursts.');
  const [includeSnapshot, setIncludeSnapshot] = useState(true);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rawResponse, setRawResponse] = useState<string | null>(null);
  const [thinkingResult, setThinkingResult] = useState<ThinkingAnalysisResult | null>(null);
  const [showThoughts, setShowThoughts] = useState(true);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [streamEnabled, setStreamEnabled] = useState(true);
  const [ttfbMs, setTtfbMs] = useState<number | null>(null);
  const [chunkCount, setChunkCount] = useState<number>(0);
  const [requestId, setRequestId] = useState<string | null>(null);
  const [streamedText, setStreamedText] = useState<string>('');

  const aliases: RouteAlias[] = ['alo-auto', 'alo-free', 'alo-free-coding', 'alo-coding', 'alo-fast', 'alo-local', 'alo-reasoning'];

  async function handleRun(e: React.FormEvent) {
    e.preventDefault();
    if (!userPrompt.trim()) return;
    setRunning(true);
    setError(null);
    setRawResponse(null);
    setThinkingResult(null);
    setLatencyMs(null);
    setTtfbMs(null);
    setChunkCount(0);
    setRequestId(null);
    setStreamedText('');
    const started = Date.now();

    try {
      if (mode === 'thinking') {
        const res = await apiFetch<ThinkingAnalysisResult>('/api/thinking/analyze', {
          method: 'POST',
          requireAdmin: true,
          timeoutMs: 300_000,
          body: JSON.stringify({
            prompt: userPrompt.trim(),
            includeGatewaySnapshot: includeSnapshot,
          }),
        });
        setThinkingResult(res);
        setLatencyMs(res.latencyMs);
      } else {
        const payload =
          mode === 'anthropic'
            ? {
                model: selectedModel,
                system: systemPrompt,
                messages: [{ role: 'user', content: userPrompt.trim() }],
                stream: streamEnabled,
              }
            : {
                model: selectedModel,
                messages: [
                  { role: 'system', content: systemPrompt },
                  { role: 'user', content: userPrompt.trim() },
                ],
                stream: streamEnabled,
              };

        if (streamEnabled) {
          const adminToken = getAdminToken();
          const resp = await fetch('/api/playground/run', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(adminToken ? { Authorization: `Bearer ${adminToken}` } : {}),
            },
            body: JSON.stringify({ protocol: mode, payload }),
          });
          setRequestId(resp.headers.get('x-alo-request-id'));
          if (!resp.ok || !resp.body) {
            const errBody = await resp.text().catch(() => '');
            throw new Error(errBody || `HTTP ${resp.status}`);
          }

          const contentType = resp.headers.get('content-type') || '';
          if (!contentType.includes('text/event-stream')) {
            const json = await resp.json();
            setRawResponse(JSON.stringify(json, null, 2));
            setLatencyMs(Date.now() - started);
          } else {
            const reader = resp.body.getReader();
            const decoder = new TextDecoder();
            let buffer = '';
            let assembled = '';
            let chunks = 0;
            let firstMs: number | null = null;
            const rawEvents: string[] = [];

            while (true) {
              const { value, done } = await reader.read();
              if (done) break;
              if (firstMs === null) {
                firstMs = Date.now() - started;
                setTtfbMs(firstMs);
              }
              chunks += 1;
              setChunkCount(chunks);
              buffer += decoder.decode(value, { stream: true });
              const lines = buffer.split('\n');
              buffer = lines.pop() || '';
              for (const line of lines) {
                const trimmed = line.trim();
                if (!trimmed.startsWith('data:')) continue;
                const dataStr = trimmed.slice(5).trim();
                if (!dataStr || dataStr === '[DONE]') {
                  if (dataStr === '[DONE]') rawEvents.push('data: [DONE]');
                  continue;
                }
                if (rawEvents.length < 12) rawEvents.push(`data: ${dataStr}`);
                try {
                  const parsed = JSON.parse(dataStr) as {
                    choices?: Array<{ delta?: { content?: string } }>;
                    delta?: { text?: string; type?: string };
                    error?: { message?: string };
                  };
                  if (parsed.error?.message) {
                    throw new Error(parsed.error.message);
                  }
                  const delta =
                    mode === 'openai'
                      ? parsed.choices?.[0]?.delta?.content || ''
                      : parsed.delta?.type === 'text_delta'
                        ? parsed.delta?.text || ''
                        : '';
                  if (delta) {
                    assembled += delta;
                    setStreamedText(assembled);
                  }
                } catch (parseErr) {
                  if (parseErr instanceof Error && !(parseErr instanceof SyntaxError)) {
                    throw parseErr;
                  }
                }
              }
            }
            setRawResponse(rawEvents.join('\n'));
            setLatencyMs(Date.now() - started);
          }
        } else {
          const res = await apiFetch<unknown>('/api/playground/run', {
            method: 'POST',
            requireAdmin: true,
            timeoutMs: 300_000,
            body: JSON.stringify({ protocol: mode, payload }),
          });
          setRawResponse(JSON.stringify(res, null, 2));
          setLatencyMs(Date.now() - started);
        }
      }
      await onUpdated();
    } catch (err) {
      setError((err as Error).message);
      setLatencyMs(Date.now() - started);
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="space-y-6">
      {!isAdmin && (
        <div className="rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 p-4 text-sm text-amber-800 dark:text-amber-200 flex flex-wrap items-center gap-3">
          <span>Playground, Decisions, and Thinking calls spend server provider quota, so they require an admin session.</span>
          {onRequireAdmin && (
            <button type="button" onClick={onRequireAdmin} className="px-3 py-1.5 text-xs font-medium rounded-lg bg-amber-600 text-white hover:bg-amber-500">
              Unlock Admin Access
            </button>
          )}
        </div>
      )}
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-5">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Protocol Playground & High Thinking
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Verify live Anthropic Messages, OpenAI Chat Completions, and deep architectural reasoning with Gemini 4 Carbon (<span className="font-mono text-xs">thinking_level: high</span>).
          </p>
        </div>

        <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 self-start">
          {(
            [
              ['anthropic', '/v1/messages'],
              ['openai', '/v1/chat/completions'],
              ['thinking', 'High Thinking'],
            ] as [Mode, string][]
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => {
                setMode(key);
                setError(null);
                setRawResponse(null);
                setThinkingResult(null);
                if (key === 'thinking') {
                  setUserPrompt(
                    'Audit this gateway state for potential failure modes, free-tier exhaustion traps, and Claude Code compatibility gaps. Recommend concrete next engineering actions.'
                  );
                }
              }}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                mode === key
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <form
        onSubmit={handleRun}
        className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4"
      >
        {mode !== 'thinking' ? (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Model or Alias
              </label>
              <select
                value={selectedModel}
                onChange={(e) => setSelectedModel(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
              >
                <optgroup label="Routing Aliases">
                  {aliases.map((a) => (
                    <option key={a} value={a}>{a}</option>
                  ))}
                </optgroup>
                <optgroup label="Registered Models">
                  {models
                    .filter((m) => m.providerModelId !== 'gemini-decision-2')
                    .map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.providerModelId} ({m.classification})
                      </option>
                    ))}
                </optgroup>
              </select>
            </div>
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                System Instruction
              </label>
              <input
                type="text"
                value={systemPrompt}
                onChange={(e) => setSystemPrompt(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3 pb-2 border-b border-slate-100 dark:border-slate-800">
            <div className="text-xs text-slate-600 dark:text-slate-400">
              Engine: <span className="font-mono text-slate-900 dark:text-slate-100">gemini-4-carbon</span> · Thinking Level: <span className="font-mono text-slate-900 dark:text-slate-100">high</span> · Output token cap: <span className="font-mono text-slate-900 dark:text-slate-100">unset</span>
            </div>
            <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={includeSnapshot}
                onChange={(e) => setIncludeSnapshot(e.target.checked)}
                className="rounded border-slate-300 dark:border-slate-700 text-teal-600"
              />
              Attach live gateway snapshot (non-sensitive)
            </label>
          </div>
        )}

        <div>
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
            {mode === 'thinking' ? 'Complex Diagnostic or Architectural Query' : 'User Message'}
          </label>
          <textarea
            rows={4}
            value={userPrompt}
            onChange={(e) => setUserPrompt(e.target.value)}
            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600/30"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-4">
            {mode !== 'thinking' && (
              <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={streamEnabled}
                  onChange={(e) => setStreamEnabled(e.target.checked)}
                  className="rounded border-slate-300 dark:border-slate-700 text-teal-600"
                />
                Stream SSE
              </label>
            )}
            <span className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              {ttfbMs != null
                ? `TTFB: ${ttfbMs} ms · Total: ${latencyMs ?? '...'} ms · Chunks: ${chunkCount}${requestId ? ` · ${requestId}` : ''}`
                : latencyMs != null
                  ? `Elapsed: ${latencyMs} ms${requestId ? ` · ${requestId}` : ''}`
                  : 'Live server-side execution'}
            </span>
          </div>
          <button
            type="submit"
            disabled={running}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-slate-900 dark:bg-teal-600 hover:bg-slate-800 dark:hover:bg-teal-500 rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap"
          >
            <Send className="h-3.5 w-3.5" />
            {running ? (streamEnabled && mode !== 'thinking' ? 'Streaming...' : 'Running...') : mode === 'thinking' ? 'Run High Thinking' : streamEnabled ? 'Send Stream' : 'Send Request'}
          </button>
        </div>
      </form>

      {error && (
        <div className="rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 p-4 text-xs text-red-700 dark:text-red-300 font-mono whitespace-pre-wrap">
          {error}
        </div>
      )}

      {thinkingResult && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400">
            <span className="font-mono font-medium text-slate-900 dark:text-slate-100">
              {thinkingResult.model} · thinking_level={thinkingResult.thinkingLevel}
            </span>
            <span className="font-mono tabular-nums">
              {thinkingResult.usage.inputTokens} in · {thinkingResult.usage.outputTokens} out ({thinkingResult.usage.source}) · {thinkingResult.latencyMs} ms
            </span>
          </div>

          {thinkingResult.thoughts.length > 0 && (
            <div className="border-b border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setShowThoughts((v) => !v)}
                className="w-full px-5 py-2.5 flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/40"
              >
                {showThoughts ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                Reasoning Thought Summary ({thinkingResult.thoughts.length} step{thinkingResult.thoughts.length === 1 ? '' : 's'})
              </button>
              {showThoughts && (
                <div className="px-5 pb-4 text-xs text-slate-600 dark:text-slate-400 whitespace-pre-wrap leading-relaxed font-mono bg-slate-50/70 dark:bg-slate-950/50">
                  {thinkingResult.thoughts.join('\n\n')}
                </div>
              )}
            </div>
          )}

          <div className="p-5 text-sm text-slate-800 dark:text-slate-200 whitespace-pre-wrap leading-relaxed">
            {thinkingResult.text}
          </div>
        </div>
      )}

      {streamedText && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-700 dark:text-slate-300">
            <span className="font-medium">Live Streamed Output ({selectedModel})</span>
            <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {ttfbMs != null ? `TTFB ${ttfbMs} ms` : ''}{latencyMs != null ? ` · Total ${latencyMs} ms` : ''}{chunkCount > 0 ? ` · ${chunkCount} chunks` : ''}
            </span>
          </div>
          <div className="p-5 text-sm text-slate-800 dark:text-slate-200 whitespace-pre-wrap leading-relaxed">
            {streamedText}
          </div>
        </div>
      )}

      {rawResponse && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-300">
            {streamEnabled && streamedText
              ? 'Raw SSE Frame Sample'
              : `Normalized ${mode === 'anthropic' ? 'Anthropic Messages API' : 'OpenAI Chat Completions'} Response`}
          </div>
          <pre className="p-5 text-xs font-mono text-slate-800 dark:text-slate-200 overflow-x-auto leading-relaxed">
            {rawResponse}
          </pre>
        </div>
      )}
    </div>
  );
}
