// Context-overflow & unsupported-tools error classification + persisted capability cache (R3-4).
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { defaultModelFabricDataDir } from '../model-fabric/model-fabric-key-vault'

const UNSUPPORTED_TOOLS_CACHE_TTL_MS = 30 * 60_000
const MAX_UNSUPPORTED_TOOLS_CACHE_ENTRIES = 256
const MAX_SESSION_NOTICE_CACHE_ENTRIES = 512
const PERSIST_FILENAME = 'pelago-model-tools-unsupported.json'

type SessionModeNoticeKind = 'compact-tools' | 'chat-only' | 'model-fallback'

const unsupportedToolsCache = new Map<string, number>()
const sessionModeNoticeSeen = new Map<string, { sessionId: string; mode: SessionModeNoticeKind }>()
let clearedAllBeforeHydrate = false
const clearedProvidersBeforeHydrate = new Set<string>()
const clearedKeysBeforeHydrate = new Set<string>()
let diskHydratePromise: Promise<void> | null = null
let diskWriteChain: Promise<void> = Promise.resolve()

function shouldUseDiskCache(): boolean {
  return !process.env.VITEST || process.env.PELAGO_PERSIST_TOOL_CACHE_IN_TEST === '1'
}

function resolvePersistPath(): string {
  return join(defaultModelFabricDataDir(), PERSIST_FILENAME)
}

/** Loads persisted chat-only detections asynchronously once per process (non-blocking, tombstone-safe). */
export function ensureUnsupportedToolsCacheLoaded(): Promise<void> {
  if (!shouldUseDiskCache()) {
    return Promise.resolve()
  }
  if (!diskHydratePromise) {
    diskHydratePromise = (async () => {
      try {
        const now = Date.now()
        const raw = await readFile(resolvePersistPath(), 'utf8')
        const parsed: unknown = JSON.parse(raw)
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          return
        }
        for (const [key, val] of Object.entries(parsed as Record<string, unknown>)) {
          if (clearedAllBeforeHydrate || clearedKeysBeforeHydrate.has(key)) {
            continue
          }
          const prov = key.split('::')[0] ?? ''
          if (clearedProvidersBeforeHydrate.has(prov)) {
            continue
          }
          if (
            typeof val === 'number' &&
            Number.isFinite(val) &&
            val > now &&
            !unsupportedToolsCache.has(key) &&
            unsupportedToolsCache.size < MAX_UNSUPPORTED_TOOLS_CACHE_ENTRIES
          ) {
            unsupportedToolsCache.set(key, val)
          }
        }
      } catch {
        // Missing or unreadable cache file is non-fatal.
      }
    })()
  }
  return diskHydratePromise
}

function schedulePersistUnsupportedToolsCache(): void {
  if (!shouldUseDiskCache()) {
    return
  }
  const filePath = resolvePersistPath()
  const hydrate = ensureUnsupportedToolsCacheLoaded()
  diskWriteChain = diskWriteChain
    .then(async () => {
      await hydrate
      const now = Date.now()
      const payload: Record<string, number> = {}
      for (const [key, exp] of unsupportedToolsCache.entries()) {
        if (exp > now) {
          payload[key] = exp
        }
      }
      await mkdir(dirname(filePath), { recursive: true })
      const tmp = `${filePath}.${process.pid}.tmp`
      await writeFile(tmp, JSON.stringify(payload), 'utf8')
      await rename(tmp, filePath)
    })
    .catch(() => undefined)
}

// Kick off background hydration eagerly on host startup (no-op under Vitest unless opted in).
if (shouldUseDiskCache()) {
  void ensureUnsupportedToolsCacheLoaded()
}

function extractErrorStatus(error: unknown): number | null {
  if (
    error &&
    typeof error === 'object' &&
    'status' in error &&
    typeof (error as { status?: unknown }).status === 'number'
  ) {
    return (error as { status: number }).status
  }
  return null
}

function extractErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message
  }
  if (
    error &&
    typeof error === 'object' &&
    'message' in error &&
    typeof (error as { message?: unknown }).message === 'string'
  ) {
    return (error as { message: string }).message
  }
  return String(error ?? '')
}

const CONTEXT_OVERFLOW_PATTERNS: readonly RegExp[] = [
  /\bcontext[_\s-]*(?:length|window)[_\s-]*(?:exceeded|overflow|full|limit)\b/i,
  /\bmaximum context length\b/i,
  /\bprompt is too long\b/i,
  /\binput (?:is too long|tokens? exceed)\b/i,
  /\bexceeds? (?:the )?(?:model'?s? )?(?:maximum )?(?:context|token|number of tokens)\b/i,
  /\btoken count (?:exceeds|greater than)\b/i,
  /\btoo many (?:input )?tokens\b/i,
  /\breduce the length of the messages\b/i,
  /\b(?:num_ctx|n_ctx|kv cache)\b.*\b(?:exceed|small|full|limit|overflow)\b/i,
  /\b(?:exceed_context_size_error|n_keep\s*>=\s*n_ctx|prompt exceeds n_ctx)\b/i,
  /\brange of input length should be\b/i,
  /\brequest (?:payload )?too large\b/i
]

const UNSUPPORTED_TOOLS_PATTERNS: readonly RegExp[] = [
  /\bdoes not support (?:tools|tool[_\s-]?use|tool[_\s-]?calling|tool[_\s-]?calls|function[_\s-]?calling|functions?)\b/i,
  /\b(?:tools?|tool[_\s-]?use|tool[_\s-]?calling|tool[_\s-]?choice|function[_\s-]?calling)\s+(?:(?:is|are)\s+)?not supported\b/i,
  /\bno endpoints? found that support tool[_\s-]?use\b/i,
  /\btool[_\s-]?choice requires --enable-auto-tool-choice\b/i,
  /\btools param requires --jinja\b/i,
  /\bfunction calling is not enabled\b/i,
  /\bunsupported(?:\s+parameter|\s+field)?\s*:?\s*['"`]?tools['"`]?\b/i,
  /\bunknown(?:\s+parameter|\s+field)?\s*:?\s*['"`]?tools['"`]?\b/i,
  /\bmodel .*?\bnot trained for tool\b/i
]

/** Returns true when an upstream error indicates the request exceeded the model's context window. */
export function isContextWindowOverflowError(error: unknown): boolean {
  const status = extractErrorStatus(error)
  if (status === 413) {
    return true
  }
  if (status !== null && status !== 400 && status !== 422) {
    return false
  }
  const msg = extractErrorMessage(error)
  return CONTEXT_OVERFLOW_PATTERNS.some((re) => re.test(msg))
}

/** Returns true when an upstream 400/404/422/501 error indicates the model does not support native tool calling. */
export function isUnsupportedToolsError(error: unknown): boolean {
  const status = extractErrorStatus(error)
  if (status !== null && status !== 400 && status !== 404 && status !== 422 && status !== 501) {
    return false
  }
  const msg = extractErrorMessage(error)
  return UNSUPPORTED_TOOLS_PATTERNS.some((re) => re.test(msg))
}

function modelCapabilityKey(providerId: string, modelId: string): string {
  return `${providerId.trim().toLowerCase()}::${modelId.trim().toLowerCase()}`
}

/** Caches that a `(providerId, modelId)` rejected native tools so subsequent turns skip the doomed first attempt. */
export function rememberModelToolsUnsupported(
  providerId: string,
  modelId: string,
  now = Date.now()
): void {
  const key = modelCapabilityKey(providerId, modelId)
  clearedKeysBeforeHydrate.delete(key)
  if (unsupportedToolsCache.size >= MAX_UNSUPPORTED_TOOLS_CACHE_ENTRIES && !unsupportedToolsCache.has(key)) {
    const oldest = unsupportedToolsCache.keys().next().value
    if (oldest !== undefined) {
      unsupportedToolsCache.delete(oldest)
    }
  }
  unsupportedToolsCache.set(key, now + UNSUPPORTED_TOOLS_CACHE_TTL_MS)
  schedulePersistUnsupportedToolsCache()
}

export function isModelToolsKnownUnsupported(
  providerId: string,
  modelId: string,
  now = Date.now()
): boolean {
  const key = modelCapabilityKey(providerId, modelId)
  const expiresAt = unsupportedToolsCache.get(key)
  if (expiresAt === undefined) {
    return false
  }
  if (expiresAt <= now) {
    unsupportedToolsCache.delete(key)
    schedulePersistUnsupportedToolsCache()
    return false
  }
  return true
}

export function clearModelToolsUnsupportedCache(providerId?: string, modelId?: string): void {
  if (!providerId) {
    clearedAllBeforeHydrate = true
    clearedProvidersBeforeHydrate.clear()
    clearedKeysBeforeHydrate.clear()
    unsupportedToolsCache.clear()
    sessionModeNoticeSeen.clear()
    schedulePersistUnsupportedToolsCache()
    return
  }
  const normProv = providerId.trim().toLowerCase()
  if (modelId) {
    const k = modelCapabilityKey(normProv, modelId)
    clearedKeysBeforeHydrate.add(k)
    unsupportedToolsCache.delete(k)
    schedulePersistUnsupportedToolsCache()
    return
  }
  clearedProvidersBeforeHydrate.add(normProv)
  const prefix = `${normProv}::`
  for (const key of unsupportedToolsCache.keys()) {
    if (key.startsWith(prefix)) {
      unsupportedToolsCache.delete(key)
    }
  }
  schedulePersistUnsupportedToolsCache()
}

/** Deduplicates one-time session notices (e.g. compact tool mode or chat-only mode) per session+model. */
export function claimSessionModeNoticeOnce(
  sessionId: string,
  providerId: string,
  modelId: string,
  mode: SessionModeNoticeKind
): boolean {
  const key = `${sessionId}::${providerId.trim().toLowerCase()}::${modelId.trim().toLowerCase()}::${mode}`
  if (sessionModeNoticeSeen.has(key)) {
    return false
  }
  if (sessionModeNoticeSeen.size >= MAX_SESSION_NOTICE_CACHE_ENTRIES) {
    const oldest = sessionModeNoticeSeen.keys().next().value
    if (oldest !== undefined) {
      sessionModeNoticeSeen.delete(oldest)
    }
  }
  sessionModeNoticeSeen.set(key, { sessionId, mode })
  return true
}

/** Clears deduplicated one-time notices of `mode` for one session so a later occurrence announces again. */
export function clearSessionModeNotice(sessionId: string, mode: SessionModeNoticeKind): void {
  for (const [key, entry] of sessionModeNoticeSeen.entries()) {
    if (entry.sessionId === sessionId && entry.mode === mode) {
      sessionModeNoticeSeen.delete(key)
    }
  }
}
