// Context-overflow & unsupported-tools error classification + session capability cache (R3-4).

const UNSUPPORTED_TOOLS_CACHE_TTL_MS = 30 * 60_000
const MAX_UNSUPPORTED_TOOLS_CACHE_ENTRIES = 256
const MAX_SESSION_NOTICE_CACHE_ENTRIES = 512

const unsupportedToolsCache = new Map<string, number>()
const sessionModeNoticeSeen = new Set<string>()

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
  return error instanceof Error ? error.message : String(error ?? '')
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
  /\brequest (?:payload )?too large\b/i
]

const UNSUPPORTED_TOOLS_PATTERNS: readonly RegExp[] = [
  /\bdoes not support (?:tools|tool[_\s-]?use|tool[_\s-]?calling|function[_\s-]?calling)\b/i,
  /\b(?:tools?|tool[_\s-]?use|tool[_\s-]?calling|function[_\s-]?calling)\s+(?:is|are)\s+not supported\b/i,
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

/** Returns true when an upstream 400/422 error indicates the model does not support native tool calling. */
export function isUnsupportedToolsError(error: unknown): boolean {
  const status = extractErrorStatus(error)
  if (status !== null && status !== 400 && status !== 422 && status !== 501) {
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
  if (unsupportedToolsCache.size >= MAX_UNSUPPORTED_TOOLS_CACHE_ENTRIES && !unsupportedToolsCache.has(key)) {
    const oldest = unsupportedToolsCache.keys().next().value
    if (oldest !== undefined) {
      unsupportedToolsCache.delete(oldest)
    }
  }
  unsupportedToolsCache.set(key, now + UNSUPPORTED_TOOLS_CACHE_TTL_MS)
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
    return false
  }
  return true
}

export function clearModelToolsUnsupportedCache(): void {
  unsupportedToolsCache.clear()
  sessionModeNoticeSeen.clear()
}

/** Deduplicates one-time session notices (e.g. compact tool mode or chat-only mode) per session+model. */
export function claimSessionModeNoticeOnce(
  sessionId: string,
  providerId: string,
  modelId: string,
  mode: 'compact-tools' | 'chat-only'
): boolean {
  const key = `${sessionId}::${providerId.trim().toLowerCase()}::${modelId.trim().toLowerCase()}::${mode}`
  if (sessionModeNoticeSeen.has(key)) {
    return false
  }
  if (sessionModeNoticeSeen.size >= MAX_SESSION_NOTICE_CACHE_ENTRIES) {
    const oldest = sessionModeNoticeSeen.values().next().value
    if (oldest !== undefined) {
      sessionModeNoticeSeen.delete(oldest)
    }
  }
  sessionModeNoticeSeen.add(key)
  return true
}
