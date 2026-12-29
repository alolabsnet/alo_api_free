#!/usr/bin/env tsx
/**
 * Dynamic Free Provider Health & Model Sync Script for `alo_api_free`.
 * Probes Layer 1 (Daily Reset), Layer 2 (Trial/Throughput), and Layer 3
 * (OVHcloud Keyless + Local Ollama on 127.0.0.1:11434), writing sanitized
 * health/latency metadata to `data/provider-sync-status.json`.
 * NEVER prints or writes secrets.
 *
 * Usage:
 *   npx tsx scripts/sync-free-providers.ts [--dry-run] [--env path] [--out path]
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  FREE_LOOP_PROVIDERS,
  parseEnvFile,
  resolveProviderBaseUrl,
  type ProviderLayerDef,
} from './setup-free-loop.ts';

const OLLAMA_LAYER_DEF: ProviderLayerDef = {
  id: 'ollama_local',
  name: 'Ollama Local Engine (127.0.0.1:11434)',
  layer: 3,
  strategy: 'fallback',
  baseUrl: 'http://127.0.0.1:11434/v1',
  envKeys: [],
  keyless: true,
  quotaNote: 'Zero-cost local inference on host GPU/CPU',
  recommendedModels: [],
};

function getArg(flag: string): string | null {
  const idx = process.argv.indexOf(flag);
  return idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1] : null;
}

async function sync() {
  const dryRun = process.argv.includes('--dry-run');
  const envPath = getArg('--env') || (fs.existsSync('.env') ? '.env' : '.env.alo');
  const outPath = getArg('--out') || 'data/provider-sync-status.json';

  const fileEnv = parseEnvFile(envPath);
  const env: Record<string, string> = { ...fileEnv };
  for (const [k, v] of Object.entries(process.env)) {
    if (typeof v === 'string' && v.trim() !== '') env[k] = v;
  }

  const allDefs = [...FREE_LOOP_PROVIDERS, OLLAMA_LAYER_DEF];
  const entries = [];

  for (const def of allDefs) {
    const hasKeys = def.keyless || def.envKeys.every((k) => Boolean((env[k] || '').trim()));
    const baseUrl =
      def.id === 'ollama_local'
        ? `${(env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434').replace(/\/+$/, '')}/v1`
        : resolveProviderBaseUrl(def, env);

    if (!hasKeys || !baseUrl) {
      entries.push({
        id: def.id,
        name: def.name,
        layer: def.layer,
        status: 'skipped_no_key',
        active: false,
        httpStatus: null,
        latencyMs: null,
        modelCount: 0,
      });
      continue;
    }

    if (dryRun) {
      entries.push({
        id: def.id,
        name: def.name,
        layer: def.layer,
        status: 'dry_run_ready',
        active: true,
        httpStatus: null,
        latencyMs: null,
        modelCount: 0,
      });
      continue;
    }

    const token = def.envKeys[0] ? (env[def.envKeys[0]] || '').trim() : '';
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;

    const started = Date.now();
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      const res = await fetch(`${baseUrl}/models`, { headers, signal: controller.signal });
      clearTimeout(timer);
      const latencyMs = Date.now() - started;
      let modelCount = 0;
      if (res.ok) {
        try {
          const json = (await res.json()) as { data?: unknown[]; models?: unknown[] };
          modelCount = Array.isArray(json.data)
            ? json.data.length
            : Array.isArray(json.models)
              ? json.models.length
              : 0;
        } catch {
          modelCount = 0;
        }
      }
      entries.push({
        id: def.id,
        name: def.name,
        layer: def.layer,
        status: res.ok ? 'healthy' : res.status === 429 || res.status === 401 ? 'degraded' : 'offline',
        active: res.ok,
        httpStatus: res.status,
        latencyMs,
        modelCount,
      });
    } catch {
      entries.push({
        id: def.id,
        name: def.name,
        layer: def.layer,
        status: 'offline',
        active: false,
        httpStatus: null,
        latencyMs: Date.now() - started,
        modelCount: 0,
      });
    }
  }

  const report = {
    syncedAt: new Date().toISOString(),
    dryRun,
    totalProviders: entries.length,
    activeProviders: entries.filter((e) => e.active).length,
    entries,
  };

  const resolvedOut = path.resolve(outPath);
  fs.mkdirSync(path.dirname(resolvedOut), { recursive: true, mode: 0o700 });
  fs.writeFileSync(resolvedOut, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 });

  if (!dryRun && process.argv.includes('--update-ledger')) {
    const ledgerPath = path.resolve(getArg('--ledger') || 'data/quota-ledger.json');
    if (fs.existsSync(ledgerPath)) {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const backupDir = path.resolve('backups');
      fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });
      const backupPath = path.join(backupDir, `quota-ledger.${stamp}.json`);
      fs.copyFileSync(ledgerPath, backupPath);
      fs.chmodSync(backupPath, 0o600);

      const ledger = JSON.parse(fs.readFileSync(ledgerPath, 'utf8')) as {
        accounts?: Array<{
          providerId?: string;
          status?: string;
          latencyMs?: number | null;
          verifiedAt?: string | null;
        }>;
      };
      const byId = new Map(entries.map((e) => [e.id, e]));
      let updated = 0;
      for (const acc of ledger.accounts || []) {
        const pid = String(acc.providerId || '').toLowerCase();
        const hit =
          byId.get(pid) ||
          (pid.includes('gemini') ? byId.get('google_ai_studio') : undefined) ||
          (pid.includes('openrouter') ? byId.get('openrouter_free') : undefined) ||
          (pid.includes('groq') ? byId.get('groq_free') : undefined) ||
          (pid.includes('ollama') ? byId.get('ollama_local') : undefined);
        if (!hit || hit.status === 'skipped_no_key') continue;
        acc.status = hit.active ? 'ACTIVE' : hit.status === 'degraded' ? 'RATE_LIMITED' : 'OFFLINE';
        if (hit.latencyMs !== null) acc.latencyMs = hit.latencyMs;
        acc.verifiedAt = report.syncedAt;
        updated += 1;
      }
      const tmp = `${ledgerPath}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, `${JSON.stringify(ledger, null, 2)}\n`, { mode: 0o600 });
      fs.renameSync(tmp, ledgerPath);
      console.log(`[sync-free-providers] ledger backup: ${backupPath}; updated accounts: ${updated}`);
    } else {
      console.log(`[sync-free-providers] --update-ledger skipped (not found: ${ledgerPath})`);
    }
  }

  for (const e of entries) {
    console.log(
      `  L${e.layer} [${e.status.padEnd(14)}] ${e.name}${e.httpStatus ? ` HTTP ${e.httpStatus}` : ''}${e.latencyMs != null ? ` ${e.latencyMs}ms` : ''}${e.modelCount ? ` (${e.modelCount} models)` : ''}`,
    );
  }
  console.log(`[sync-free-providers] active: ${report.activeProviders}/${report.totalProviders} -> ${outPath}`);
}

sync().catch((err) => {
  console.error('[sync-free-providers] failed:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
