import crypto from 'node:crypto';
import type http from 'node:http';

/**
 * Redacts likely credentials from diagnostic strings before logging or returning.
 */
export function redactSecrets(input: string): string {
  return input
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
    .replace(/\b(sk-[A-Za-z0-9_-]{10,}|AIza[0-9A-Za-z_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,})\b/g, '[REDACTED]')
    .replace(/bot\d+:[A-Za-z0-9_-]{20,}/g, 'bot[REDACTED]');
}

/**
 * Constant-time Bearer token comparison against a required server-side secret.
 * Fails closed: returns 503 if server token is unset, 401 if caller header is invalid.
 */
export function checkBearerAuth(
  req: http.IncomingMessage,
  expectedToken: string | undefined,
): { ok: true } | { ok: false; status: 401 | 503; error: string } {
  const configured = (expectedToken || '').trim();
  if (!configured || configured === 'CHANGEME') {
    return {
      ok: false,
      status: 503,
      error: 'INTERNAL_AUTH_TOKEN is not configured securely on the server.',
    };
  }

  const header = req.headers.authorization || '';
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  if (!match) {
    return { ok: false, status: 401, error: 'Missing Authorization: Bearer token.' };
  }

  const providedBuf = Buffer.from(match[1], 'utf8');
  const expectedBuf = Buffer.from(configured, 'utf8');
  if (
    providedBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(providedBuf, expectedBuf)
  ) {
    return { ok: false, status: 401, error: 'Invalid Bearer token.' };
  }

  return { ok: true };
}
