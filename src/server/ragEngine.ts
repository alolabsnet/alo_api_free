/**
 * Zero-Token Local Hybrid RAG Engine for ALO Labs.
 *
 * - Persists chunks cleanly to `data/rag-store.json` (never alters gateway-state.json).
 * - Redacts likely credentials before indexing (never stores secrets in memory).
 * - Uses local Ollama embeddings (`http://127.0.0.1:11434/api/embeddings`) when
 *   available (0 paid API tokens) + BM25-style keyword ranking for hybrid recall.
 * - Gracefully degrades to honest `bm25_keyword_only` ranking when Ollama is offline.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export interface RagChunk {
  id: string;
  docId: string;
  room: string;
  title: string;
  content: string;
  tags: string[];
  embedding: number[] | null;
  createdAt: string;
}

export interface RagStoreFile {
  version: 1;
  chunks: RagChunk[];
}

export interface RagSearchHit {
  chunkId: string;
  docId: string;
  room: string;
  title: string;
  content: string;
  tags: string[];
  score: number;
  bm25Score: number;
  vectorScore: number | null;
  embeddingMode: 'ollama_local' | 'bm25_keyword_only';
  createdAt: string;
}

const DEFAULT_STORE_PATH = () =>
  path.resolve(process.env.ALO_RAG_STORE_PATH || path.join(process.cwd(), 'data', 'rag-store.json'));

const ROOM_PATTERN = /^[a-z0-9][a-z0-9:_-]{1,63}$/i;

export function redactForMemory(text: string): string {
  return text
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
    .replace(/\b(sk-[A-Za-z0-9_-]{10,}|AIza[0-9A-Za-z_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,})\b/g, '[REDACTED]')
    .replace(/bot\d+:[A-Za-z0-9_-]{20,}/g, 'bot[REDACTED]');
}

export function normalizeRoom(room: string): string {
  const cleaned = (room || 'room:alolabs-code').trim();
  if (!ROOM_PATTERN.test(cleaned)) {
    throw new Error(`Invalid RAG room "${cleaned}"`);
  }
  return cleaned;
}

export function chunkText(text: string, chunkSize = 700, overlap = 120): string[] {
  const clean = text.replace(/\r\n/g, '\n').trim();
  if (!clean) return [];
  if (clean.length <= chunkSize) return [clean];

  const chunks: string[] = [];
  let start = 0;
  const safeOverlap = Math.max(0, Math.min(overlap, Math.floor(chunkSize / 2)));
  while (start < clean.length) {
    const end = Math.min(clean.length, start + chunkSize);
    chunks.push(clean.slice(start, end).trim());
    if (end >= clean.length) break;
    start = end - safeOverlap;
  }
  return chunks.filter(Boolean);
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2);
}

function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

async function fetchOllamaEmbedding(text: string): Promise<number[] | null> {
  if (process.env.ALO_RAG_DISABLE_OLLAMA === 'true') return null;
  const baseUrl = (process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434').replace(/\/+$/, '');
  const model = (process.env.OLLAMA_EMBED_MODEL || 'nomic-embed-text').trim();
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1800);
    const res = await fetch(`${baseUrl}/api/embeddings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, prompt: text.slice(0, 4000) }),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    const data = (await res.json()) as { embedding?: unknown };
    if (Array.isArray(data.embedding) && data.embedding.every((n) => typeof n === 'number')) {
      return data.embedding as number[];
    }
    return null;
  } catch {
    return null;
  }
}

export function loadRagStore(storePath = DEFAULT_STORE_PATH()): RagStoreFile {
  if (!fs.existsSync(storePath)) return { version: 1, chunks: [] };
  try {
    const parsed = JSON.parse(fs.readFileSync(storePath, 'utf8')) as RagStoreFile;
    if (parsed && Array.isArray(parsed.chunks)) {
      return { version: 1, chunks: parsed.chunks };
    }
  } catch {
    // start clean if unreadable
  }
  return { version: 1, chunks: [] };
}

function saveRagStore(store: RagStoreFile, storePath = DEFAULT_STORE_PATH()): void {
  fs.mkdirSync(path.dirname(storePath), { recursive: true, mode: 0o700 });
  const tmp = `${storePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, storePath);
}

export async function ingestRagDocument(params: {
  room: string;
  title: string;
  content: string;
  tags?: string[];
  storePath?: string;
}): Promise<{
  docId: string;
  room: string;
  chunksIndexed: number;
  embeddingMode: 'ollama_local' | 'bm25_keyword_only';
}> {
  const room = normalizeRoom(params.room);
  const safeTitle = redactForMemory((params.title || 'Untitled').trim()).slice(0, 200);
  const safeContent = redactForMemory(params.content || '');
  const pieces = chunkText(safeContent);
  if (pieces.length === 0) {
    throw new Error('Document content cannot be empty');
  }

  const docId = `rag_${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  const safeTags = (params.tags || []).map((t) => t.trim().slice(0, 48)).filter(Boolean).slice(0, 12);
  let usedOllama = false;
  const newChunks: RagChunk[] = [];

  for (let i = 0; i < pieces.length; i++) {
    const piece = pieces[i];
    const emb = await fetchOllamaEmbedding(piece);
    if (emb) usedOllama = true;
    newChunks.push({
      id: `${docId}_${i}`,
      docId,
      room,
      title: safeTitle,
      content: piece,
      tags: safeTags,
      embedding: emb,
      createdAt: now,
    });
  }

  const targetPath = params.storePath || DEFAULT_STORE_PATH();
  const store = loadRagStore(targetPath);
  store.chunks.push(...newChunks);
  saveRagStore(store, targetPath);

  return {
    docId,
    room,
    chunksIndexed: newChunks.length,
    embeddingMode: usedOllama ? 'ollama_local' : 'bm25_keyword_only',
  };
}

export async function queryRagStore(params: {
  query: string;
  room?: string;
  topK?: number;
  storePath?: string;
}): Promise<{
  query: string;
  room: string | null;
  embeddingMode: 'ollama_local' | 'bm25_keyword_only';
  totalChunksSearched: number;
  results: RagSearchHit[];
}> {
  const queryText = (params.query || '').trim();
  if (!queryText) throw new Error('query cannot be empty');
  const room = params.room ? normalizeRoom(params.room) : null;
  const topK = Math.min(Math.max(1, params.topK ?? 5), 20);
  const store = loadRagStore(params.storePath || DEFAULT_STORE_PATH());
  const pool = room ? store.chunks.filter((c) => c.room === room) : store.chunks;

  if (pool.length === 0) {
    return {
      query: queryText,
      room,
      embeddingMode: 'bm25_keyword_only',
      totalChunksSearched: 0,
      results: [],
    };
  }

  const qTokens = tokenize(queryText);
  const qEmbedding = await fetchOllamaEmbedding(queryText);
  const docTokensList = pool.map((c) => tokenize(`${c.title} ${c.content} ${c.tags.join(' ')}`));
  const avgLen =
    docTokensList.reduce((acc, toks) => acc + toks.length, 0) / Math.max(1, docTokensList.length);

  // IDF across pool
  const df = new Map<string, number>();
  for (const toks of docTokensList) {
    const uniq = new Set(toks);
    for (const t of uniq) df.set(t, (df.get(t) || 0) + 1);
  }

  const k1 = 1.5;
  const b = 0.75;
  let anyVectorUsed = false;

  const hits: RagSearchHit[] = pool.map((chunk, idx) => {
    const toks = docTokensList[idx];
    const tf = new Map<string, number>();
    for (const t of toks) tf.set(t, (tf.get(t) || 0) + 1);

    let bm25 = 0;
    for (const qt of qTokens) {
      const f = tf.get(qt) || 0;
      if (f === 0) continue;
      const n = df.get(qt) || 0;
      const idf = Math.log(1 + (pool.length - n + 0.5) / (n + 0.5));
      bm25 += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * toks.length) / Math.max(1, avgLen))));
    }

    let vectorScore: number | null = null;
    if (qEmbedding && chunk.embedding && chunk.embedding.length === qEmbedding.length) {
      vectorScore = Math.max(0, cosineSimilarity(qEmbedding, chunk.embedding));
      anyVectorUsed = true;
    }

    const normBm25 = bm25 > 0 ? Math.min(1, bm25 / (bm25 + 1.5)) : 0;
    const score =
      vectorScore !== null ? 0.65 * vectorScore + 0.35 * normBm25 : normBm25;

    return {
      chunkId: chunk.id,
      docId: chunk.docId,
      room: chunk.room,
      title: chunk.title,
      content: chunk.content,
      tags: chunk.tags,
      score: Number(score.toFixed(4)),
      bm25Score: Number(bm25.toFixed(4)),
      vectorScore: vectorScore !== null ? Number(vectorScore.toFixed(4)) : null,
      embeddingMode: vectorScore !== null ? 'ollama_local' : 'bm25_keyword_only',
      createdAt: chunk.createdAt,
    };
  });

  const ranked = hits
    .filter((h) => h.score > 0)
    .sort((a, bHit) => bHit.score - a.score)
    .slice(0, topK);

  return {
    query: queryText,
    room,
    embeddingMode: anyVectorUsed ? 'ollama_local' : 'bm25_keyword_only',
    totalChunksSearched: pool.length,
    results: ranked,
  };
}
