import type { AuditEventItem, RequestLogItem } from '../types';

const FORMULA_PREFIX_RE = /^[=+\-@\t\r]/;
const TRIMMED_FORMULA_RE = /^\s+[=+\-@]/;

/**
 * Escapes a single cell according to RFC 4180 and neutralizes spreadsheet
 * formula injection by prefixing risky leading characters with a single quote.
 */
export function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : '';
  }
  if (typeof value === 'boolean') {
    return value ? 'true' : 'false';
  }
  let text = typeof value === 'string' ? value : JSON.stringify(value);
  if (FORMULA_PREFIX_RE.test(text) || TRIMMED_FORMULA_RE.test(text)) {
    text = `'${text}`;
  }
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

function toCsv(headers: readonly string[], rows: readonly unknown[][]): string {
  const headerLine = headers.map((h) => escapeCsvCell(h)).join(',');
  const dataLines = rows.map((row) => row.map((cell) => escapeCsvCell(cell)).join(','));
  return [headerLine, ...dataLines].join('\r\n');
}

export const REQUEST_LOG_CSV_HEADERS = [
  'id',
  'requestId',
  'timestamp',
  'protocol',
  'keyId',
  'keyPrefix',
  'requestedModel',
  'resolvedAlias',
  'selectedProviderId',
  'selectedModelId',
  'selectedCredentialLabel',
  'routingDecision',
  'fallbackAttemptsCount',
  'fallbackReason',
  'classification',
  'isLocal',
  'streamed',
  'httpStatus',
  'latencyMs',
  'inputTokens',
  'outputTokens',
  'totalTokens',
  'tokenAccounting',
  'estimatedCostUsd',
  'stopReason',
  'diagnosticCategory',
  'errorMessage',
] as const;

export function formatRequestLogsCsv(logs: readonly RequestLogItem[]): string {
  const rows = logs.map((l) => [
    l.id,
    l.requestId,
    l.timestamp,
    l.protocol,
    l.keyId,
    l.keyPrefix,
    l.requestedModel,
    l.resolvedAlias,
    l.selectedProviderId,
    l.selectedModelId,
    l.selectedCredentialLabel || l.selectedCredentialId || '',
    l.routingDecision,
    Array.isArray(l.fallbackAttempts) ? l.fallbackAttempts.length : 0,
    l.fallbackReason,
    l.classification,
    l.isLocal,
    l.streamed,
    l.httpStatus,
    l.latencyMs,
    l.inputTokens,
    l.outputTokens,
    l.inputTokens + l.outputTokens,
    l.tokenAccounting,
    l.estimatedCostUsd,
    l.stopReason,
    l.diagnosticCategory,
    l.errorMessage,
  ]);
  return toCsv(REQUEST_LOG_CSV_HEADERS, rows);
}

export const AUDIT_EVENT_CSV_HEADERS = [
  'id',
  'timestamp',
  'actor',
  'action',
  'target',
  'detail',
] as const;

export function formatAuditEventsCsv(events: readonly AuditEventItem[]): string {
  const rows = events.map((ev) => [
    ev.id,
    ev.timestamp,
    ev.actor,
    ev.action,
    ev.target,
    ev.detail,
  ]);
  return toCsv(AUDIT_EVENT_CSV_HEADERS, rows);
}

export function formatExportJson<T>(
  exportType: 'request_logs' | 'audit_events',
  items: readonly T[],
  meta?: Record<string, unknown>
): string {
  return JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      exportType,
      count: items.length,
      ...(meta || {}),
      items,
    },
    null,
    2
  );
}

export function buildExportFilename(
  kind: 'request-logs' | 'audit-events',
  ext: 'csv' | 'json',
  filterSuffix?: string
): string {
  const date = new Date().toISOString().slice(0, 10);
  const safeSuffix = filterSuffix
    ? `-${filterSuffix.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`
    : '';
  return `alo-ai-${kind}${safeSuffix}-${date}.${ext}`;
}

export function triggerBlobDownload(content: string, filename: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
