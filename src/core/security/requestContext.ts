import crypto from "crypto";

/**
 * Request correlation IDs.
 *
 * An inbound X-Request-Id is accepted only when it is short and made of safe
 * characters, so a client cannot inject newlines, markup or log-forging text
 * into our logs and response headers. Anything else is replaced by a
 * server-generated ID.
 */
const SAFE_REQUEST_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

export function sanitizeRequestId(raw: unknown): string | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return SAFE_REQUEST_ID.test(trimmed) ? trimmed : null;
}

export function newRequestId(): string {
  return `req_${crypto.randomBytes(12).toString("hex")}`;
}

/** Accept a safe inbound ID (for cross-service tracing) or mint a new one. */
export function resolveRequestId(rawHeader: unknown): string {
  return sanitizeRequestId(rawHeader) ?? newRequestId();
}
