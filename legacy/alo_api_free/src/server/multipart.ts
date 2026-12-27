import type { Readable } from 'node:stream';

/**
 * Minimal, dependency-free multipart/form-data parser and serializer.
 *
 * Used by POST /v1/audio/transcriptions, which (per the OpenAI-compatible
 * contract) receives an audio file as multipart/form-data. We parse the
 * inbound multipart body so we can (a) substitute the gateway-resolved
 * provider model id into the `model` field and (b) re-serialize a clean
 * multipart body to forward to the upstream STT provider.
 *
 * The parser is deliberately defensive: it tolerates CRLF-only boundaries,
 * ignores stray text, and never re-interprets binary audio payloads as text.
 */

export interface MultipartPart {
  name: string;
  filename?: string;
  contentType?: string;
  data: Buffer;
}

function bufIndexOf(haystack: Buffer, needle: Buffer, from = 0): number {
  return haystack.indexOf(needle, from);
}

/**
 * Parse a multipart/form-data body. Returns an empty array if the content
 * type is missing/invalid or no boundary is present.
 */
export function parseMultipart(body: Buffer, contentType?: string): MultipartPart[] {
  if (!contentType) return [];
  const bm = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType);
  if (!bm) return [];
  const boundary = (bm[1] ?? bm[2]).trim();
  if (!boundary) return [];
  const boundaryBuf = Buffer.from(`--${boundary}`);
  const parts: MultipartPart[] = [];
  let searchFrom = 0;
  let bIdx = bufIndexOf(body, boundaryBuf, searchFrom);
  if (bIdx === -1) return [];
  searchFrom = bIdx + boundaryBuf.length;

  while (searchFrom < body.length) {
    // Closing boundary is "--BOUNDARY--".
    if (body[searchFrom] === 0x2d && body[searchFrom + 1] === 0x2d) break;

    // Each part begins with \r\n then a header block terminated by \r\n\r\n.
    if (body[searchFrom] !== 0x0d) {
      searchFrom += 1;
      continue;
    }
    const headerStart = searchFrom + 2;
    const headerEnd = bufIndexOf(body, Buffer.from('\r\n\r\n'), headerStart);
    if (headerEnd === -1) break;
    const headerStr = body.subarray(headerStart, headerEnd).toString('utf8');
    const contentStart = headerEnd + 4;

    const nextB = bufIndexOf(body, boundaryBuf, contentStart);
    if (nextB === -1) break;

    let content = body.subarray(contentStart, nextB);
    // Strip the trailing CRLF that precedes every boundary delimiter.
    if (
      content.length >= 2 &&
      content[content.length - 2] === 0x0d &&
      content[content.length - 1] === 0x0a
    ) {
      content = content.subarray(0, content.length - 2);
    }

    const name = /name="([^"]*)"/i.exec(headerStr)?.[1] ?? '';
    const filename = /filename="([^"]*)"/i.exec(headerStr)?.[1];
    const contentTypeMatch = /content-type:\s*([^\r\n]+)/i.exec(headerStr);
    parts.push({
      name,
      filename,
      contentType: contentTypeMatch ? contentTypeMatch[1].trim() : undefined,
      data: Buffer.from(content),
    });

    searchFrom = nextB + boundaryBuf.length;
  }
  return parts;
}

/**
 * Re-serialize parts into a multipart/form-data body with a given boundary.
 * Returns the raw body buffer and the matching content-type header value.
 */
export function buildMultipart(
  parts: MultipartPart[],
  boundary: string
): { body: Buffer; contentType: string } {
  const delimiter = Buffer.from(`--${boundary}\r\n`);
  const close = Buffer.from(`--${boundary}--\r\n`);
  const chunks: Buffer[] = [];
  for (const p of parts) {
    chunks.push(delimiter);
    let header = `Content-Disposition: form-data; name="${p.name}"`;
    if (p.filename) header += `; filename="${p.filename}"`;
    header += '\r\n';
    if (p.contentType) header += `Content-Type: ${p.contentType}\r\n`;
    header += '\r\n';
    chunks.push(Buffer.from(header));
    chunks.push(Buffer.from(p.data));
    chunks.push(Buffer.from('\r\n'));
  }
  chunks.push(close);
  return {
    body: Buffer.concat(chunks),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}

/**
 * Read a request stream into a Buffer, enforcing a hard byte cap to prevent
 * request-size abuse. Rejects if the cap is exceeded and destroys the socket.
 */
export function readRawBodyCapped(
  req: Readable,
  maxBytes: number
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    const onData = (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        // Stop buffering. The caller answers 413 with Connection: close, so the
        // client is not left with a reset socket before it can read the status.
        req.pause();
        req.removeListener('data', onData);
        reject(new Error('Request body exceeds the maximum allowed size.'));
        return;
      }
      chunks.push(chunk);
    };
    const onEnd = () => resolve(Buffer.concat(chunks));
    const onError = (err: Error) => reject(err);
    req.on('data', onData);
    req.on('end', onEnd);
    req.on('error', onError);
  });
}
