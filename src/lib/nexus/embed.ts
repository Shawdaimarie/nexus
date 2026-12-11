/**
 * Portable vector memory.
 *
 * pgvector is not available here: the preview database cannot load extensions,
 * and a deployed Neon instance should not depend on one either. Each memory is
 * a fixed 256-d hashed bag of words + character trigrams, stored as jsonb.
 * Recall is cosine similarity plus a keyword overlap bonus, computed in process
 * over the workspace's recent memories (hundreds of rows, not millions).
 *
 * Swap `embed()` for a hosted embedding model later without touching the loop —
 * callers only need a normalized number[].
 */

const DIM = 256;
const STOP = new Set([
  "the", "and", "for", "that", "with", "this", "from", "your", "you", "are",
  "was", "were", "have", "has", "had", "but", "not", "its", "it's", "into",
  "about", "just", "than", "then", "them", "they", "what", "when", "where",
]);

function hash(token: string): number {
  let h = 2166136261;
  for (let i = 0; i < token.length; i += 1) {
    h ^= token.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function add(vec: number[], token: string, weight: number) {
  const h = hash(token);
  vec[h % DIM] += (h & 1024 ? 1 : -1) * weight;
}

export function tokenize(text: string): string[] {
  return (text.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter(
    (word) => word.length > 2 && !STOP.has(word),
  );
}

/** L2-normalized embedding. Identical text always maps to the same vector. */
export function embed(text: string): number[] {
  const vec = new Array<number>(DIM).fill(0);
  const words = tokenize(text);
  const unique = new Set(words);
  for (const word of unique) add(vec, `w:${word}`, 1);
  const compact = text.toLowerCase().replace(/[^a-z0-9]+/g, " ");
  for (let i = 0; i < compact.length - 2; i += 1) {
    const tri = compact.slice(i, i + 3);
    if (tri.trim().length < 3) continue;
    add(vec, `t:${tri}`, 0.35);
  }
  if (words.length === 0 && compact.trim()) add(vec, `raw:${compact.trim()}`, 1);
  let norm = 0;
  for (const n of vec) norm += n * n;
  norm = Math.sqrt(norm) || 1;
  return vec.map((n) => n / norm);
}

export function cosine(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length);
  let dot = 0;
  for (let i = 0; i < n; i += 1) dot += a[i] * b[i];
  return dot;
}

/** Blend vector similarity with token overlap so short preferences still match. */
export function scoreMemory(query: string, content: string, qVec: number[], vec: number[]): number {
  const qTokens = tokenize(query);
  const cTokens = new Set(tokenize(content));
  let overlap = 0;
  for (const token of qTokens) if (cTokens.has(token)) overlap += 1;
  const keyword = qTokens.length ? overlap / qTokens.length : 0;
  return cosine(qVec, vec) * 0.68 + keyword * 0.32;
}

export function parseVector(value: unknown): number[] | null {
  if (Array.isArray(value) && value.every((n) => typeof n === "number")) return value;
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value) as unknown;
      if (Array.isArray(parsed) && parsed.every((n) => typeof n === "number")) return parsed;
    } catch {
      return null;
    }
  }
  return null;
}
