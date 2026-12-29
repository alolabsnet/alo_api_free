import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildExportFilename,
  escapeCsvCell,
  formatAuditEventsCsv,
  formatExportJson,
  formatRequestLogsCsv,
} from '../../src/lib/logExport.ts';
import type { AuditEventItem, RequestLogItem } from '../../src/types.ts';

describe('logExport utilities', () => {
  it('escapes RFC 4180 delimiters and quotes safely', () => {
    assert.equal(escapeCsvCell('simple'), 'simple');
    assert.equal(escapeCsvCell('a,b'), '"a,b"');
    assert.equal(escapeCsvCell('say "hi"'), '"say ""hi"""');
    assert.equal(escapeCsvCell('line1\nline2'), '"line1\nline2"');
    assert.equal(escapeCsvCell(null), '');
    assert.equal(escapeCsvCell(undefined), '');
    assert.equal(escapeCsvCell(42), '42');
    assert.equal(escapeCsvCell(true), 'true');
  });

  it('neutralizes spreadsheet formula injection prefixes', () => {
    assert.equal(escapeCsvCell('=SUM(A1:A2)'), "'=SUM(A1:A2)");
    assert.equal(escapeCsvCell('+cmd'), "'+cmd");
    assert.equal(escapeCsvCell('-1+1'), "'-1+1");
    assert.equal(escapeCsvCell('@IMPORTXML()'), "'@IMPORTXML()");
    assert.equal(escapeCsvCell('  =1+1'), "'  =1+1");
    assert.equal(escapeCsvCell('\t=bad'), "'\t=bad");
  });

  it('formats gateway request logs CSV with accurate totals and fallback count', () => {
    const sample: RequestLogItem[] = [
      {
        id: 'log_1',
        requestId: 'req_abc',
        timestamp: '2026-12-29T00:00:00.000Z',
        protocol: 'openai',
        keyId: 'key_1',
        keyPrefix: 'alo_live_ab',
        requestedModel: 'alo-auto',
        resolvedAlias: 'alo-free',
        selectedProviderId: 'prov_gemini',
        selectedModelId: 'gemini:gemini-2.5-flash',
        selectedCredentialLabel: 'primary',
        routingDecision: 'primary_selected',
        fallbackAttempts: [{ providerId: 'p1', modelId: 'm1', reason: '429', status: 429 }],
        fallbackReason: 'rate_limit',
        classification: 'free_hosted',
        isLocal: false,
        streamed: true,
        httpStatus: 200,
        latencyMs: 312,
        inputTokens: 100,
        outputTokens: 25,
        tokenAccounting: 'provider_reported',
        estimatedCostUsd: 0,
        stopReason: 'stop',
        diagnosticCategory: 'none',
        errorMessage: null,
      },
    ];
    const csv = formatRequestLogsCsv(sample);
    const lines = csv.split('\r\n');
    assert.equal(lines.length, 2);
    assert.ok(lines[0].startsWith('id,requestId,timestamp,'));
    assert.ok(lines[0].includes('totalTokens'));
    assert.ok(lines[1].includes(',100,25,125,provider_reported,'));
    assert.ok(lines[1].includes(',1,rate_limit,'));
  });

  it('formats audit events CSV with formula neutralization on detail column', () => {
    const events: AuditEventItem[] = [
      {
        id: 'aud_1',
        timestamp: '2026-12-29T00:05:00.000Z',
        actor: 'admin',
        action: 'key_created',
        target: 'key_1',
        detail: '=HYPERLINK("https://evil.example"), created',
      },
    ];
    const csv = formatAuditEventsCsv(events);
    const lines = csv.split('\r\n');
    assert.equal(lines[0], 'id,timestamp,actor,action,target,detail');
    assert.equal(lines.length, 2);
    assert.ok(lines[1].includes('"\'=HYPERLINK(""https://evil.example""), created"'));
  });

  it('formats JSON export envelope and sanitized filenames', () => {
    const raw = formatExportJson('audit_events', [{ id: 'a1' }], { statusFilter: 'all' });
    const parsed = JSON.parse(raw) as { exportType: string; count: number; items: unknown[]; exportedAt: string };
    assert.equal(parsed.exportType, 'audit_events');
    assert.equal(parsed.count, 1);
    assert.equal(parsed.items.length, 1);
    assert.ok(parsed.exportedAt.length > 0);

    const fn = buildExportFilename('request-logs', 'csv', 'errors');
    assert.match(fn, /^alo-ai-request-logs-errors-\d{4}-\d{2}-\d{2}\.csv$/);
  });
});
