/**
 * Transport-security headers.
 *
 * HSTS tells browsers to use HTTPS only. Browsers ignore it over plain HTTP,
 * so it is always safe to send. It is enabled in production, where the
 * gateway is expected to sit behind TLS. Development is left unchanged so a
 * local http://localhost run is not pinned to HTTPS by a browser cache.
 */
export const HSTS_MAX_AGE_SECONDS = 31_536_000; // one year

export function strictTransportSecurityValue(isProduction: boolean): string | null {
  if (!isProduction) return null;
  return `max-age=${HSTS_MAX_AGE_SECONDS}; includeSubDomains`;
}
