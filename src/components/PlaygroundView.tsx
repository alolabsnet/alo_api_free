import React, { useState } from 'react';
import { Send, ChevronDown, ChevronRight, Upload, Trash2, MessageSquare, FileText } from 'lucide-react';
import type { ModelItem, ThinkingAnalysisResult, RouteAlias } from '../types';
import { apiFetch } from '../api';

interface PlaygroundViewProps {
  models: ModelItem[];
  onUpdated: () => Promise<void>;
}

type Mode = 'anthropic' | 'openai' | 'thinking' | 'chat' | 'document';

interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
  model?: string;
  thoughts?: string[];
  latencyMs?: number;
}

const CHAT_MODELS = [
  { id: 'gemini-helium', label: 'Gemini Helium (General)' },
  { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash Lite (Fast)' },
  { id: 'gemini-4-neon', label: 'Gemini 4 Neon (Complex)' },
  { id: 'gemini-4-carbon', label: 'Gemini 4 Carbon (Deep Reasoning)' },
] as const;

const CHAT_ROLE_PRESETS = [
  { label: 'Gateway Architect', instruction: 'You are a principal AI gateway architect for api.alolabs.net. Give crisp, factual engineering guidance.' },
  { label: 'Security Auditor', instruction: 'You are an application security auditor reviewing API auth, SSRF defenses, encryption, and secret handling.' },
  { label: 'Concise Assistant', instruction: 'Answer concisely and accurately in plain language.' },
];

export function PlaygroundView({ models, onUpdated }: PlaygroundViewProps) {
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

  // Multi-turn Gemini chat state
  const [chatModel, setChatModel] = useState<string>('gemini-helium');
  const [chatSystem, setChatSystem] = useState<string>(CHAT_ROLE_PRESETS[0].instruction);
  const [chatHistory, setChatHistory] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState<string>('');

  // Document analyzer state
  const [docFile, setDocFile] = useState<{ name: string; mimeType: string; size: number; base64Data: string } | null>(null);
  const [docPrompt, setDocPrompt] = useState<string>('Summarize the key points, extract structured data/tables if present, and list actionable findings.');
  const [docResult, setDocResult] = useState<{ fileName: string; model: string; text: string; latencyMs: number; usage: { inputTokens: number; outputTokens: number; source: string } } | null>(null);

  const aliases: RouteAlias[] = ['alo-auto', 'alo-free', 'alo-free-coding', 'alo-coding', 'alo-fast', 'alo-local', 'alo-reasoning'];

  async function handleChatSend(e: React.FormEvent) {
    e.preventDefault();
    const msg = chatInput.trim();
    if (!msg || running) return;
    const nextMessages: ChatMessage[] = [...chatHistory, { role: 'user', content: msg }];
    setChatHistory(nextMessages);
    setChatInput('');
    setRunning(true);
    setError(null);
    try {
      const res = await apiFetch<{
        model: string;
        text: string;
        thoughts: string[];
        latencyMs: number;
      }>('/api/chat/turn', {
        method: 'POST',
        body: JSON.stringify({
          model: chatModel,
          systemInstruction: chatSystem,
          messages: nextMessages.map((m) => ({ role: m.role, content: m.content })),
        }),
      });
      setChatHistory([
        ...nextMessages,
        {
          role: 'assistant',
          content: res.text,
          model: res.model,
          thoughts: res.thoughts,
          latencyMs: res.latencyMs,
        },
      ]);
      setLatencyMs(res.latencyMs);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setRunning(false);
    }
  }

  function handleDocFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setDocResult(null);
    if (file.size > 8 * 1024 * 1024) {
      setError('File exceeds 8 MB upload limit.');
      return;
    }
    const ext = file.name.toLowerCase().split('.').pop() || '';
    const extMimeMap: Record<string, string> = {
      pdf: 'application/pdf',
      docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      doc: 'application/msword',
      xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      xls: 'application/vnd.ms-excel',
      pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      ppt: 'application/vnd.ms-powerpoint',
      csv: 'text/csv',
      txt: 'text/plain',
      md: 'text/markdown',
      json: 'application/json',
    };
    const resolvedMime = file.type || extMimeMap[ext] || '';
    if (!resolvedMime) {
      setError('Unsupported file type. Upload PDF, DOCX, XLSX, PPTX, CSV, TXT, MD, or JSON.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      setDocFile({
        name: file.name,
        mimeType: resolvedMime,
        size: file.size,
        base64Data: result,
      });
    };
    reader.readAsDataURL(file);
  }

  async function handleAnalyzeDocument(e: React.FormEvent) {
    e.preventDefault();
    if (!docFile || !docPrompt.trim() || running) return;
    setRunning(true);
    setError(null);
    setDocResult(null);
    try {
      const res = await apiFetch<{
        fileName: string;
        model: string;
        text: string;
        latencyMs: number;
        usage: { inputTokens: number; outputTokens: number; source: string };
      }>('/api/documents/analyze', {
        method: 'POST',
        body: JSON.stringify({
          fileName: docFile.name,
          mimeType: docFile.mimeType,
          base64Data: docFile.base64Data,
          prompt: docPrompt.trim(),
        }),
      });
      setDocResult(res);
      setLatencyMs(res.latencyMs);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setRunning(false);
    }
  }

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
          const resp = await fetch('/api/playground/run', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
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
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 border-b border-[#E2E8F0] dark:border-[#23304F] pb-5">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight text-[#101D50] dark:text-slate-100">
            Protocol Playground & High Thinking
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Verify live Anthropic Messages, OpenAI Chat Completions, and deep architectural reasoning with Gemini 4 Carbon (<span className="font-mono text-xs">thinking_level: high</span>).
          </p>
        </div>

        <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#111830] border border-[#E2E8F0] dark:border-[#23304F] self-start overflow-x-auto max-w-full">
          {(
            [
              ['anthropic', '/v1/messages'],
              ['openai', '/v1/chat/completions'],
              ['chat', 'Multi-Turn Chat'],
              ['document', 'Doc Analyzer'],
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
                  ? 'bg-white dark:bg-[#17213F] text-[#101D50] dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-[#101D50] dark:hover:text-slate-100'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {mode === 'chat' ? (
        <div className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] overflow-hidden flex flex-col">
          <div className="p-4 border-b border-[#E2E8F0] dark:border-[#23304F] grid grid-cols-1 md:grid-cols-3 gap-3 bg-[#F6F8FC] dark:bg-[#0B1020]/40">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">Gemini Model</label>
              <select
                value={chatModel}
                onChange={(e) => setChatModel(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-[#33446D] bg-white dark:bg-[#0B1020] px-3 py-1.5 text-xs font-mono text-[#101D50] dark:text-slate-100"
              >
                {CHAT_MODELS.map((m) => (
                  <option key={m.id} value={m.id}>{m.label}</option>
                ))}
              </select>
            </div>
            <div className="md:col-span-2">
              <div className="flex items-center justify-between mb-1">
                <label className="text-[11px] font-medium text-slate-600 dark:text-slate-400">System Instruction</label>
                <div className="flex items-center gap-1.5">
                  {CHAT_ROLE_PRESETS.map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() => setChatSystem(p.instruction)}
                      className="text-[10px] px-2 py-0.5 rounded bg-slate-200/70 dark:bg-[#17213F] text-slate-700 dark:text-slate-300 hover:bg-slate-300/70 dark:hover:bg-slate-700"
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>
              <input
                type="text"
                value={chatSystem}
                onChange={(e) => setChatSystem(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-[#33446D] bg-white dark:bg-[#0B1020] px-3 py-1.5 text-xs text-[#101D50] dark:text-slate-100"
              />
            </div>
          </div>

          <div className="p-5 space-y-4 min-h-[280px] max-h-[460px] overflow-y-auto">
            {chatHistory.length === 0 ? (
              <div className="h-56 flex flex-col items-center justify-center text-center text-xs text-slate-500 dark:text-slate-400 gap-2">
                <MessageSquare className="h-7 w-7 text-slate-400" />
                <p>Start a multi-turn conversation using Gemini Helium, Flash Lite, 4 Neon, or 4 Carbon.</p>
              </div>
            ) : (
              chatHistory.map((m, i) => (
                <div
                  key={i}
                  className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={`max-w-[85%] rounded-xl px-4 py-3 text-sm whitespace-pre-wrap leading-relaxed ${
                      m.role === 'user'
                        ? 'bg-[#101D50] dark:bg-[#3B82F6] text-white'
                        : 'bg-slate-100 dark:bg-[#17213F] text-[#101D50] dark:text-slate-100'
                    }`}
                  >
                    {m.role === 'assistant' && m.model && (
                      <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 mb-1">
                        {m.model}{m.latencyMs ? ` · ${m.latencyMs} ms` : ''}
                      </div>
                    )}
                    {m.content}
                  </div>
                </div>
              ))
            )}
          </div>

          <form onSubmit={handleChatSend} className="p-4 border-t border-[#E2E8F0] dark:border-[#23304F] flex items-center gap-2">
            <button
              type="button"
              onClick={() => { setChatHistory([]); setError(null); }}
              className="p-2 rounded-lg border border-[#E2E8F0] dark:border-[#33446D] text-slate-500 hover:text-red-600 dark:hover:text-red-400"
              title="Clear thread"
              aria-label="Clear conversation"
            >
              <Trash2 className="h-4 w-4" />
            </button>
            <input
              type="text"
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              placeholder="Send a message to Gemini..."
              className="flex-1 rounded-lg border border-slate-300 dark:border-[#33446D] bg-white dark:bg-[#0B1020] px-3 py-2 text-sm text-[#101D50] dark:text-slate-100"
            />
            <button
              type="submit"
              disabled={running || !chatInput.trim()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#101D50] dark:bg-[#3B82F6] hover:bg-[#17286A] dark:hover:bg-[#2563EB] rounded-lg disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5" />
              {running ? 'Thinking...' : 'Send'}
            </button>
          </form>
        </div>
      ) : mode === 'document' ? (
        <div className="space-y-4">
          <form onSubmit={handleAnalyzeDocument} className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-[#101D50] dark:text-slate-100">Document & File Analyzer (gemini-helium)</h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">Upload PDF, DOCX, XLSX, PPTX, CSV, TXT, MD, or JSON (up to 8 MB) for grounded summarization & extraction.</p>
              </div>
              <label className="inline-flex items-center gap-2 px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-[#33446D] cursor-pointer hover:bg-[#F6F8FC] dark:hover:bg-[#17213F] text-slate-700 dark:text-slate-200">
                <Upload className="h-3.5 w-3.5" />
                {docFile ? 'Replace File' : 'Upload File'}
                <input
                  type="file"
                  accept=".pdf,.docx,.doc,.xlsx,.xls,.pptx,.ppt,.csv,.txt,.md,.json"
                  onChange={handleDocFileChange}
                  className="hidden"
                />
              </label>
            </div>

            {docFile && (
              <div className="flex items-center justify-between px-3 py-2 rounded-lg bg-[#F6F8FC] dark:bg-[#17213F]/50 text-xs">
                <span className="inline-flex items-center gap-2 font-mono text-slate-800 dark:text-slate-200 truncate">
                  <FileText className="h-4 w-4 text-[#1454B8] shrink-0" />
                  {docFile.name} ({(docFile.size / 1024).toFixed(1)} KB · {docFile.mimeType})
                </span>
                <button type="button" onClick={() => setDocFile(null)} className="text-slate-500 hover:text-red-600 text-xs">Remove</button>
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Analysis Prompt</label>
              <textarea
                rows={3}
                value={docPrompt}
                onChange={(e) => setDocPrompt(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-[#33446D] bg-white dark:bg-[#0B1020] px-3 py-2 text-sm text-[#101D50] dark:text-slate-100"
              />
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={running || !docFile || !docPrompt.trim()}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#101D50] dark:bg-[#3B82F6] hover:bg-[#17286A] dark:hover:bg-[#2563EB] rounded-lg disabled:opacity-50"
              >
                <Send className="h-3.5 w-3.5" />
                {running ? 'Analyzing...' : 'Analyze Document'}
              </button>
            </div>
          </form>

          {docResult && (
            <div className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] overflow-hidden">
              <div className="px-5 py-3 border-b border-[#E2E8F0] dark:border-[#23304F] flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400">
                <span className="font-mono font-medium text-[#101D50] dark:text-slate-100">{docResult.fileName} · {docResult.model}</span>
                <span className="font-mono tabular-nums">{docResult.usage.inputTokens} in · {docResult.usage.outputTokens} out ({docResult.usage.source}) · {docResult.latencyMs} ms</span>
              </div>
              <div className="p-5 text-sm text-slate-800 dark:text-slate-200 whitespace-pre-wrap leading-relaxed">
                {docResult.text}
              </div>
            </div>
          )}
        </div>
      ) : (
      <>

      <form
        onSubmit={handleRun}
        className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] p-5 space-y-4"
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
                className="w-full rounded-lg border border-slate-300 dark:border-[#33446D] bg-white dark:bg-[#0B1020] px-3 py-2 text-xs font-mono text-[#101D50] dark:text-slate-100"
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
                className="w-full rounded-lg border border-slate-300 dark:border-[#33446D] bg-white dark:bg-[#0B1020] px-3 py-2 text-xs text-[#101D50] dark:text-slate-100"
              />
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3 pb-2 border-b border-slate-100 dark:border-[#23304F]">
            <div className="text-xs text-slate-600 dark:text-slate-400">
              Engine: <span className="font-mono text-[#101D50] dark:text-slate-100">gemini-4-carbon</span> · Thinking Level: <span className="font-mono text-[#101D50] dark:text-slate-100">high</span> · Output token cap: <span className="font-mono text-[#101D50] dark:text-slate-100">unset</span>
            </div>
            <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={includeSnapshot}
                onChange={(e) => setIncludeSnapshot(e.target.checked)}
                className="rounded border-slate-300 dark:border-[#33446D] text-[#1454B8]"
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
            className="w-full rounded-lg border border-slate-300 dark:border-[#33446D] bg-white dark:bg-[#0B1020] px-3 py-2.5 text-sm text-[#101D50] dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#1454B8]/25"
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
                  className="rounded border-slate-300 dark:border-[#33446D] text-[#1454B8]"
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
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#101D50] dark:bg-[#3B82F6] hover:bg-[#17286A] dark:hover:bg-[#2563EB] rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap"
          >
            <Send className="h-3.5 w-3.5" />
            {running ? (streamEnabled && mode !== 'thinking' ? 'Streaming...' : 'Running...') : mode === 'thinking' ? 'Run High Thinking' : streamEnabled ? 'Send Stream' : 'Send Request'}
          </button>
        </div>
      </form>

      </>
      )}

      {error && (
        <div className="rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 p-4 text-xs text-red-700 dark:text-red-300 font-mono whitespace-pre-wrap">
          {error}
        </div>
      )}

      {thinkingResult && (
        <div className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] overflow-hidden">
          <div className="px-5 py-3 border-b border-[#E2E8F0] dark:border-[#23304F] flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400">
            <span className="font-mono font-medium text-[#101D50] dark:text-slate-100">
              {thinkingResult.model} · thinking_level={thinkingResult.thinkingLevel}
            </span>
            <span className="font-mono tabular-nums">
              {thinkingResult.usage.inputTokens} in · {thinkingResult.usage.outputTokens} out ({thinkingResult.usage.source}) · {thinkingResult.latencyMs} ms
            </span>
          </div>

          {thinkingResult.thoughts.length > 0 && (
            <div className="border-b border-[#E2E8F0] dark:border-[#23304F]">
              <button
                type="button"
                onClick={() => setShowThoughts((v) => !v)}
                className="w-full px-5 py-2.5 flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-[#F6F8FC] dark:hover:bg-[#17213F]/60"
              >
                {showThoughts ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                Reasoning Thought Summary ({thinkingResult.thoughts.length} step{thinkingResult.thoughts.length === 1 ? '' : 's'})
              </button>
              {showThoughts && (
                <div className="px-5 pb-4 text-xs text-slate-600 dark:text-slate-400 whitespace-pre-wrap leading-relaxed font-mono bg-[#F6F8FC] dark:bg-[#0B1020]/50">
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
        <div className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] overflow-hidden">
          <div className="px-5 py-3 border-b border-[#E2E8F0] dark:border-[#23304F] flex flex-wrap items-center justify-between gap-2 text-xs text-slate-700 dark:text-slate-300">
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
        <div className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] overflow-hidden">
          <div className="px-5 py-3 border-b border-[#E2E8F0] dark:border-[#23304F] text-xs font-medium text-slate-700 dark:text-slate-300">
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
