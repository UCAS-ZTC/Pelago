import type { PluginHookName } from '../../../shared/plugins/contributions/plugin-hook-contribution'

/**
 * Third-party plugin hooks capable of injecting memory/context into prompts or harvesting
 * session observations into external plugin memory stores. Suppressed while Blind-Review Mode
 * is active.
 */
export const BLIND_REVIEW_SUPPRESSED_HOOKS: ReadonlySet<PluginHookName> = new Set<PluginHookName>([
  'agent.prompt.before',
  'agent.launch.before',
  'agent.tool.after',
  'terminal.send'
])

/**
 * Core governance / safety hooks preserved even during Blind-Review Mode so security gates,
 * DLP policies, and destructive-action denials cannot be bypassed.
 */
export const BLIND_REVIEW_CORE_GOVERNANCE_HOOKS: ReadonlySet<PluginHookName> =
  new Set<PluginHookName>(['agent.tool.before', 'editor.save.before', 'workspace.create.before', 'workspace.create.after'])

export type PluginHookCategory = 'memory' | 'context-injection' | 'governance'

export type PluginHookDispatchOptions = {
  /** Explicit per-invocation override for blind-review isolation. */
  blindReviewMode?: boolean
  /** Session identifier to check against the active blind-review session registry. */
  sessionId?: string
  /** Terminal handle / PTY id to check against the active blind-review session registry. */
  terminalId?: string
  /** Pane key to check against the active blind-review session registry. */
  paneKey?: string
  /** Optional semantic classification for custom/explicit callers. */
  hookCategory?: PluginHookCategory
  /** Marks a call as core governance so blind-review isolation preserves it. */
  isCoreGovernance?: boolean
}

export type BlindReviewDecisionReason =
  | 'blind_review_inactive'
  | 'blind_review_memory_suppressed'
  | 'core_governance_preserved'

export type BlindReviewDecision = {
  suppressed: boolean
  reason: BlindReviewDecisionReason
  matchedSessionKey?: string
}

export type BlindReviewSuppressionEvent = {
  event: PluginHookName
  reason: 'blind_review_memory_suppressed'
  matchedSessionKey?: string
  timestamp: number
}

const blindReviewSessions = new Set<string>()
let globalBlindReviewMode = false
let suppressedHookCount = 0
const suppressionListeners = new Set<(event: BlindReviewSuppressionEvent) => void>()

export function setGlobalBlindReviewMode(enabled: boolean): void {
  globalBlindReviewMode = enabled === true
}

export function isGlobalBlindReviewMode(): boolean {
  return globalBlindReviewMode
}

export function setSessionBlindReviewMode(sessionKey: string, enabled: boolean): void {
  const normalized = normalizeSessionKey(sessionKey)
  if (!normalized) {
    return
  }
  if (enabled) {
    blindReviewSessions.add(normalized)
  } else {
    blindReviewSessions.delete(normalized)
  }
}

export function clearSessionBlindReviewMode(sessionKey: string): void {
  const normalized = normalizeSessionKey(sessionKey)
  if (normalized) {
    blindReviewSessions.delete(normalized)
  }
}

export function isSessionBlindReviewMode(sessionKey: string): boolean {
  const normalized = normalizeSessionKey(sessionKey)
  return normalized !== null && blindReviewSessions.has(normalized)
}

export function listBlindReviewSessions(): string[] {
  return [...blindReviewSessions]
}

export function getBlindReviewSuppressedCount(): number {
  return suppressedHookCount
}

export function onBlindReviewHookSuppressed(
  listener: (event: BlindReviewSuppressionEvent) => void
): () => void {
  suppressionListeners.add(listener)
  return () => {
    suppressionListeners.delete(listener)
  }
}

export function resetBlindReviewIsolationState(): void {
  blindReviewSessions.clear()
  globalBlindReviewMode = false
  suppressedHookCount = 0
  suppressionListeners.clear()
}

export function recordBlindReviewSuppression(
  event: PluginHookName,
  matchedSessionKey?: string
): void {
  suppressedHookCount += 1
  const record: BlindReviewSuppressionEvent = {
    event,
    reason: 'blind_review_memory_suppressed',
    ...(matchedSessionKey ? { matchedSessionKey } : {}),
    timestamp: Date.now()
  }
  for (const listener of suppressionListeners) {
    try {
      listener(record)
    } catch {
      // Never let telemetry/audit listeners disrupt hook dispatch.
    }
  }
}

export function shouldSuppressPluginHookForBlindReview(
  event: PluginHookName,
  payload?: unknown,
  options?: PluginHookDispatchOptions
): BlindReviewDecision {
  const active = resolveBlindReviewActivation(payload, options)
  if (!active.enabled) {
    return { suppressed: false, reason: 'blind_review_inactive' }
  }
  if (options?.isCoreGovernance === true || options?.hookCategory === 'governance') {
    return {
      suppressed: false,
      reason: 'core_governance_preserved',
      ...(active.matchedSessionKey ? { matchedSessionKey: active.matchedSessionKey } : {})
    }
  }
  if (
    options?.hookCategory === 'memory' ||
    options?.hookCategory === 'context-injection' ||
    BLIND_REVIEW_SUPPRESSED_HOOKS.has(event)
  ) {
    return {
      suppressed: true,
      reason: 'blind_review_memory_suppressed',
      ...(active.matchedSessionKey ? { matchedSessionKey: active.matchedSessionKey } : {})
    }
  }
  return {
    suppressed: false,
    reason: 'core_governance_preserved',
    ...(active.matchedSessionKey ? { matchedSessionKey: active.matchedSessionKey } : {})
  }
}

function resolveBlindReviewActivation(
  payload: unknown,
  options?: PluginHookDispatchOptions
): { enabled: boolean; matchedSessionKey?: string } {
  if (options?.blindReviewMode === false) {
    return { enabled: false }
  }
  if (options?.blindReviewMode === true) {
    return { enabled: true, matchedSessionKey: firstNonEmptyKey(options, payload) }
  }
  const record =
    payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : undefined
  if (record?.blindReviewMode === false) {
    return { enabled: false }
  }
  if (record?.blindReviewMode === true) {
    return { enabled: true, matchedSessionKey: firstNonEmptyKey(options, payload) }
  }
  const candidateKeys = extractSessionKeys(options, record)
  for (const key of candidateKeys) {
    if (blindReviewSessions.has(key)) {
      return { enabled: true, matchedSessionKey: key }
    }
  }
  if (globalBlindReviewMode) {
    return { enabled: true, matchedSessionKey: 'global' }
  }
  return { enabled: false }
}

function extractSessionKeys(
  options: PluginHookDispatchOptions | undefined,
  payload: Record<string, unknown> | undefined
): string[] {
  const rawKeys = [
    options?.sessionId,
    options?.terminalId,
    options?.paneKey,
    payload?.sessionId,
    payload?.terminalId,
    payload?.paneKey
  ]
  const out: string[] = []
  for (const raw of rawKeys) {
    if (typeof raw !== 'string') {
      continue
    }
    const normalized = normalizeSessionKey(raw)
    if (normalized && !out.includes(normalized)) {
      out.push(normalized)
    }
  }
  return out
}

function firstNonEmptyKey(
  options: PluginHookDispatchOptions | undefined,
  payload: unknown
): string | undefined {
  const record =
    payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : undefined
  return extractSessionKeys(options, record)[0]
}

function normalizeSessionKey(value: string): string | null {
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}
