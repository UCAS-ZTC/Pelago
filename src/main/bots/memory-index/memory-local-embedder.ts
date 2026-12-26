// Pure-TS 0-token local hashed/n-gram Float32Array embedder + optional Model Routing Center embedding adapter.
import type { MemoryEmbeddingProvider } from './memory-index-types'

export const DEFAULT_LOCAL_EMBEDDING_DIMS = 256
const ASCII_TOKEN_RE = /[a-z0-9_./:-]{2,}/g
const CJK_RUN_RE = /[\u4e00-\u9fff]+/g

function fnv1a32(input: string, seed = 0x811c9dc5): number {
  let hash = seed >>> 0
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash >>> 0
}

/** Extracts normalized lexical tokens (ASCII words + CJK unigrams & bigrams) shared by BM25 & local vectors. */
export function tokenizeForMemorySearch(text: string): string[] {
  const lower = text.toLowerCase()
  const tokens: string[] = []
  const asciiMatches = lower.match(ASCII_TOKEN_RE)
  if (asciiMatches) {
    for (const m of asciiMatches) {
      tokens.push(m)
      // Also emit dot/slash/hyphen subparts for code paths & identifiers.
      if (/[./:_-]/.test(m)) {
        for (const sub of m.split(/[./:_-]+/)) {
          if (sub.length >= 2) {
            tokens.push(sub)
          }
        }
      }
    }
  }
  const cjkRuns = lower.match(CJK_RUN_RE)
  if (cjkRuns) {
    for (const run of cjkRuns) {
      for (let i = 0; i < run.length; i += 1) {
        tokens.push(run[i]!)
        if (i + 1 < run.length) {
          tokens.push(run.slice(i, i + 2))
        }
      }
    }
  }
  return tokens
}

function addHashedFeature(vec: Float32Array, feature: string, weight: number): void {
  const h1 = fnv1a32(feature, 0x811c9dc5)
  const h2 = fnv1a32(feature, 0x9e3779b1)
  const idx = h1 % vec.length
  const sign = (h2 & 1) === 0 ? 1 : -1
  vec[idx] = (vec[idx] ?? 0) + sign * weight
}

export function l2NormalizeFloat32(vec: Float32Array): Float32Array {
  let sumSq = 0
  for (let i = 0; i < vec.length; i += 1) {
    const v = vec[i]!
    sumSq += v * v
  }
  if (sumSq <= 0) {
    return vec
  }
  const inv = 1 / Math.sqrt(sumSq)
  for (let i = 0; i < vec.length; i += 1) {
    vec[i] = vec[i]! * inv
  }
  return vec
}

/** Deterministic, 100% offline 0-token hashed word + char 3-gram + CJK bigram Float32Array embedding. */
export function computeLocalHashedEmbedding(
  text: string,
  dimensions = DEFAULT_LOCAL_EMBEDDING_DIMS
): Float32Array {
  const dims = Math.max(32, Math.min(1024, Math.floor(dimensions)))
  const vec = new Float32Array(dims)
  const tokens = tokenizeForMemorySearch(text)
  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i]!
    addHashedFeature(vec, `w:${tok}`, 1)
    if (i + 1 < tokens.length) {
      addHashedFeature(vec, `b:${tok}_${tokens[i + 1]!}`, 0.65)
    }
    if (tok.length >= 3 && /^[a-z0-9]+$/.test(tok)) {
      const padded = `^${tok}$`
      for (let j = 0; j <= padded.length - 3; j += 1) {
        addHashedFeature(vec, `c:${padded.slice(j, j + 3)}`, 0.35)
      }
    }
  }
  return l2NormalizeFloat32(vec)
}

export function cosineSimilarityFloat32(a: Float32Array, b: Float32Array): number {
  const len = Math.min(a.length, b.length)
  if (len === 0) {
    return 0
  }
  let dot = 0
  let normA = 0
  let normB = 0
  for (let i = 0; i < len; i += 1) {
    const av = a[i]!
    const bv = b[i]!
    dot += av * bv
    normA += av * av
    normB += bv * bv
  }
  if (normA <= 0 || normB <= 0) {
    return 0
  }
  return dot / Math.sqrt(normA * normB)
}

export function float32ArrayToSqliteBlob(vec: Float32Array): Uint8Array {
  return new Uint8Array(vec.buffer, vec.byteOffset, vec.byteLength).slice()
}

export function sqliteBlobToFloat32Array(blob: Uint8Array | Buffer): Float32Array {
  const copy = new Uint8Array(blob.byteLength)
  copy.set(blob)
  return new Float32Array(copy.buffer, 0, Math.floor(copy.byteLength / 4))
}

/** Deterministic offline 0-token local embedding provider (works with zero API keys or network). */
export function createLocalHashedEmbeddingProvider(
  dimensions = DEFAULT_LOCAL_EMBEDDING_DIMS
): MemoryEmbeddingProvider {
  const dims = Math.max(32, Math.min(1024, Math.floor(dimensions)))
  return {
    id: `local-hashed-ngram-${dims}`,
    dimensions: dims,
    isLocalZeroToken: true,
    async embed(texts: readonly string[]): Promise<Float32Array[]> {
      return texts.map((text) => computeLocalHashedEmbedding(text, dims))
    }
  }
}

/**
 * Optional Model Routing Center embedding provider with automatic fail-safe fallback
 * to the deterministic 0-token local hashed/n-gram embedder when offline or unconfigured.
 */
export function createModelRoutingEmbeddingProvider(options: {
  id: string
  dimensions: number
  embedRemote: (texts: readonly string[], signal?: AbortSignal) => Promise<readonly (readonly number[])[]>
  fallbackToLocal?: boolean
}): MemoryEmbeddingProvider {
  const fallback = createLocalHashedEmbeddingProvider(options.dimensions)
  return {
    id: options.id,
    dimensions: options.dimensions,
    isLocalZeroToken: false,
    async embed(texts: readonly string[], signal?: AbortSignal): Promise<Float32Array[]> {
      if (texts.length === 0) {
        return []
      }
      try {
        const raw = await options.embedRemote(texts, signal)
        if (raw.length !== texts.length) {
          throw new Error(`Embedding count mismatch: expected ${texts.length}, got ${raw.length}.`)
        }
        return raw.map((arr) => l2NormalizeFloat32(Float32Array.from(arr)))
      } catch (err) {
        if (options.fallbackToLocal !== false) {
          return fallback.embed(texts, signal)
        }
        throw err
      }
    }
  }
}
