import React, { useState, useEffect } from 'react';
import { Copy, Check, Download } from 'lucide-react';
import { apiFetch } from '../api';

interface DocsViewProps {
  gatewayUrl: string;
}

const DOC_TABS = [
  { id: 'guides', label: 'Client Guides' },
  { id: 'finalreport', label: 'Final Completion Report' },
  { id: 'matrix', label: 'Feature Matrix' },
  { id: 'audit', label: 'Phase 0 Audit' },
  { id: 'refaudit', label: 'OSS Reference Audit' },
  { id: 'oauth', label: 'OAuth Architecture' },
  { id: 'pool', label: 'Credential Pool' },
  { id: 'quota', label: 'Quota Engine' },
  { id: 'rotation', label: 'Auto Rotation' },
  { id: 'compliance', label: 'Compliance' },
  { id: 'authtests', label: 'Auth Acceptance' },
  { id: 'architecture', label: 'Architecture' },
  { id: 'api', label: 'API Reference' },
  { id: 'security', label: 'Security' },
  { id: 'deployment', label: 'Deployment' },
  { id: 'tests', label: 'Test Report' },
  { id: 'readiness', label: 'Readiness' },
  { id: 'runbook', label: 'Operations Runbook' },
  { id: 'handover', label: 'Final Handover' },
] as const;

type DocTab = (typeof DOC_TABS)[number]['id'];

function CodeSnippet({ title, code }: { title: string; code: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    await navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }
  return (
    <div className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] overflow-hidden">
      <div className="px-4 py-2.5 border-b border-[#E2E8F0] dark:border-[#23304F] flex items-center justify-between text-xs">
        <span className="font-medium text-slate-800 dark:text-slate-200">{title}</span>
        <button
          type="button"
          onClick={copy}
          className="inline-flex items-center gap-1 text-slate-500 hover:text-[#101D50] dark:hover:text-slate-100 transition-colors"
        >
          {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre className="p-4 text-xs font-mono text-slate-800 dark:text-slate-200 overflow-x-auto leading-relaxed">
        {code}
      </pre>
    </div>
  );
}

export function DocsView({ gatewayUrl }: DocsViewProps) {
  const [active, setActive] = useState<DocTab>('guides');
  const [docContent, setDocContent] = useState<string>('');
  const [docFileName, setDocFileName] = useState<string>('');
  const [docError, setDocError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const cleanUrl = gatewayUrl.replace(/\/$/, '');

  useEffect(() => {
    if (active === 'guides') return;
    setLoading(true);
    setDocError(null);
    apiFetch<{ fileName: string; content: string }>(`/api/docs/${active}`)
      .then((res) => {
        setDocFileName(res.fileName);
        setDocContent(res.content);
      })
      .catch((err) => setDocError((err as Error).message))
      .finally(() => setLoading(false));
  }, [active]);

  function handleDownloadActive() {
    if (!docContent || !docFileName) return;
    const blob = new Blob([docContent], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = docFileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#E2E8F0] dark:border-[#23304F] pb-5">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight text-[#101D50] dark:text-slate-100">
            Documentation & Client Guides
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Verified integration snippets for Claude Code, Claude Desktop, OpenAI-compatible SDKs, plus downloadable engineering reports.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <a
            href="/api/docs/finalreport/download"
            download="ALO_AI_FINAL_COMPLETION_REPORT.md"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#E2E8F0] dark:border-[#33446D] bg-white dark:bg-[#111830] text-slate-700 dark:text-slate-200 hover:bg-[#F6F8FC] dark:hover:bg-[#17213F] transition-colors"
          >
            <Download className="h-3.5 w-3.5" />
            Final Report (.md)
          </a>
          <a
            href="/api/docs/matrix/download"
            download="FEATURE_COMPLETION_MATRIX.md"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-[#101D50] dark:bg-[#3B82F6] text-white hover:bg-[#17286A] dark:hover:bg-[#2563EB] transition-colors"
          >
            <Download className="h-3.5 w-3.5" />
            Feature Matrix (.md)
          </a>
        </div>
      </div>

      <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#111830] border border-[#E2E8F0] dark:border-[#23304F] overflow-x-auto">
        {DOC_TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setActive(t.id)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              active === t.id
                ? 'bg-white dark:bg-[#17213F] text-[#101D50] dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-[#101D50] dark:hover:text-slate-100'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {active === 'guides' ? (
        <div className="space-y-5">
          <CodeSnippet
            title="Claude Code CLI (Bearer Authentication)"
            code={`export ANTHROPIC_BASE_URL="${cleanUrl}"
export ANTHROPIC_AUTH_TOKEN="YOUR_ALO_API_KEY"
export ANTHROPIC_MODEL="alo-auto"

claude`}
          />
          <CodeSnippet
            title="Anthropic Messages API Test (x-api-key header)"
            code={`curl -X POST "${cleanUrl}/v1/messages" \\
  -H "Content-Type: application/json" \\
  -H "x-api-key: YOUR_ALO_API_KEY" \\
  -H "anthropic-version: 2023-06-01" \\
  -d '{
    "model": "alo-free",
    "max_tokens": 512,
    "messages": [{ "role": "user", "content": "Hello from ALO AI Gateway" }]
  }'`}
          />
          <CodeSnippet
            title="OpenAI-Compatible Client (cURL)"
            code={`curl -X POST "${cleanUrl}/v1/chat/completions" \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer YOUR_ALO_API_KEY" \\
  -d '{
    "model": "alo-fast",
    "stream": true,
    "messages": [{ "role": "user", "content": "Summarize free-first routing." }]
  }'`}
          />
          <CodeSnippet
            title="OpenCode Custom Provider (opencode.json)"
            code={`{
  "$schema": "https://opencode.ai/config.json",
  "provider": {
    "alo-gateway": {
      "npm": "@ai-sdk/openai-compatible",
      "name": "ALO AI Gateway",
      "options": {
        "baseURL": "${cleanUrl}/v1",
        "apiKey": "{env:ALO_API_KEY}"
      },
      "models": {
        "alo-auto": { "name": "ALO Auto (Free-First)" },
        "alo-coding": { "name": "ALO Coding" },
        "alo-free": { "name": "ALO Free Tier Only" }
      }
    }
  }
}`}
          />
          <CodeSnippet
            title="OpenAI SDK (TypeScript / Node.js)"
            code={`import OpenAI from 'openai';

const client = new OpenAI({
  baseURL: '${cleanUrl}/v1',
  apiKey: process.env.ALO_API_KEY,
});

const res = await client.chat.completions.create({
  model: 'alo-auto',
  messages: [{ role: 'user', content: 'Review this routing policy.' }],
});
console.log(res.choices[0].message.content);`}
          />
          <CodeSnippet
            title="OpenAI SDK (Python)"
            code={`from openai import OpenAI
import os

client = OpenAI(
    base_url="${cleanUrl}/v1",
    api_key=os.environ["ALO_API_KEY"],
)

resp = client.chat.completions.create(
    model="alo-coding",
    messages=[{"role": "user", "content": "Write a TypeScript health check."}],
)
print(resp.choices[0].message.content)`}
          />
          <div className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] p-5 space-y-2 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            <h3 className="text-sm font-semibold text-[#101D50] dark:text-slate-100">Client Compatibility Honesty Notes</h3>
            <p>
              <strong>Claude Desktop:</strong> Do not confuse MCP server entries inside <span className="font-mono">claude_desktop_config.json</span> with inference gateway endpoints. When configuring a compatible Anthropic gateway proxy, point the base URL to <span className="font-mono">{cleanUrl}</span>, supply your <span className="font-mono">sk-alo-ai-...</span> key via <span className="font-mono">Authorization: Bearer</span> or <span className="font-mono">x-api-key</span>, fetch models from <span className="font-mono">GET /v1/models</span>, and allow a 120s streaming timeout. Actual Claude Desktop binary verification remains <span className="font-medium text-amber-700 dark:text-amber-400">NOT TESTED</span> inside this Linux container.
            </p>
            <p>
              <strong>Antigravity & Custom Agents:</strong> Any agent supporting custom OpenAI-compatible (<span className="font-mono">{cleanUrl}/v1/chat/completions</span>) or Anthropic-compatible (<span className="font-mono">{cleanUrl}/v1/messages</span>) base URLs can connect directly using a virtual <span className="font-mono">sk-alo-ai-...</span> key and route alias (<span className="font-mono">alo-auto</span>, <span className="font-mono">alo-free</span>, <span className="font-mono">alo-free-coding</span>, <span className="font-mono">alo-coding</span>, <span className="font-mono">alo-local</span>, <span className="font-mono">alo-fast</span>, <span className="font-mono">alo-reasoning</span>). Native closed-binary client verification is marked <span className="font-medium text-amber-700 dark:text-amber-400">NOT TESTED</span> until run on your workstation.
            </p>
          </div>
        </div>
      ) : (
        <div className="rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] overflow-hidden">
          {!loading && !docError && docFileName && (
            <div className="px-5 py-3 border-b border-[#E2E8F0] dark:border-[#23304F] flex items-center justify-between gap-3 bg-[#F6F8FC] dark:bg-[#17213F]/50">
              <span className="text-xs font-mono font-medium text-slate-700 dark:text-slate-200">{docFileName}</span>
              <button
                type="button"
                onClick={handleDownloadActive}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md border border-[#E2E8F0] dark:border-[#33446D] bg-white dark:bg-[#111830] text-slate-700 dark:text-slate-200 hover:bg-[#F6F8FC] dark:hover:bg-[#17213F] transition-colors"
              >
                <Download className="h-3.5 w-3.5" />
                Download .md
              </button>
            </div>
          )}
          <div className="p-6">
            {loading ? (
              <p className="text-xs text-slate-500">Loading document...</p>
            ) : docError ? (
              <p className="text-xs text-red-600 dark:text-red-400">{docError}</p>
            ) : (
              <pre className="text-xs font-mono text-slate-800 dark:text-slate-200 whitespace-pre-wrap leading-relaxed overflow-x-auto">
                {docContent}
              </pre>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
