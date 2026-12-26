import type {
  AgentJournalApprovalItem,
  AgentJournalQuestionItem
} from '../agent-session/journal/agent-session-journal-types'
import { sha256 } from '../hashing/sha256'
import type { PelagoGovernanceProposalRecord } from '../ztc-bots/pelago-governance-contract'

export const SCREEN_ASK_CONFLICT_STATUS = 409 as const
export const SCREEN_ASK_CONFLICT_CODE = 'screen_ask_conflict' as const
export const SCREEN_ASK_ID_PREFIX = 'ask-' as const

export type ScreenAskOptionInput = {
  id: string
  label: string
  kind?: string
}

export type ScreenAskIdInput = {
  sessionId: string
  toolName: string
  command?: string | null
  args?: unknown
  options: readonly ScreenAskOptionInput[]
}

export type ScreenAskConflictReason = 'prompt_replaced' | 'prompt_gone'

export type ScreenAskConflictData = {
  statusCode: typeof SCREEN_ASK_CONFLICT_STATUS
  code: typeof SCREEN_ASK_CONFLICT_CODE
  expectedScreenAskId: string
  actualScreenAskId: string | null
  reason: ScreenAskConflictReason
}

export class ScreenAskConflictError extends Error {
  readonly statusCode = SCREEN_ASK_CONFLICT_STATUS
  readonly code = SCREEN_ASK_CONFLICT_CODE
  readonly data: ScreenAskConflictData

  constructor(
    input: {
      expectedScreenAskId: string
      actualScreenAskId: string | null
      reason?: ScreenAskConflictReason
    },
    message?: string
  ) {
    const reason: ScreenAskConflictReason =
      input.reason ?? (input.actualScreenAskId === null ? 'prompt_gone' : 'prompt_replaced')
    super(
      message ??
        (reason === 'prompt_gone'
          ? `Approval prompt ${input.expectedScreenAskId} is no longer pending (409 conflict).`
          : `Approval prompt changed before resolution (expected ${input.expectedScreenAskId}, live ${input.actualScreenAskId}; 409 conflict).`)
    )
    this.name = 'ScreenAskConflictError'
    this.data = {
      statusCode: SCREEN_ASK_CONFLICT_STATUS,
      code: SCREEN_ASK_CONFLICT_CODE,
      expectedScreenAskId: input.expectedScreenAskId,
      actualScreenAskId: input.actualScreenAskId,
      reason
    }
  }
}

export function isScreenAskConflictError(error: unknown): error is ScreenAskConflictError {
  return error instanceof ScreenAskConflictError
}

function normalizeCanonicalValue(value: unknown, seen: WeakSet<object>): unknown {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') {
    return value
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null
  }
  if (typeof value === 'bigint') {
    return value.toString()
  }
  if (value === undefined || typeof value === 'function' || typeof value === 'symbol') {
    return undefined
  }
  if (Array.isArray(value)) {
    if (seen.has(value)) {
      return '[Circular]'
    }
    seen.add(value)
    const out = value.map((entry) => {
      const normalized = normalizeCanonicalValue(entry, seen)
      return normalized === undefined ? null : normalized
    })
    seen.delete(value)
    return out
  }
  if (typeof value === 'object') {
    if (seen.has(value)) {
      return '[Circular]'
    }
    seen.add(value)
    const sorted: Record<string, unknown> = {}
    const keys = Object.keys(value as Record<string, unknown>).toSorted()
    for (const key of keys) {
      const normalized = normalizeCanonicalValue((value as Record<string, unknown>)[key], seen)
      if (normalized !== undefined) {
        sorted[key] = normalized
      }
    }
    seen.delete(value)
    return sorted
  }
  return String(value)
}

/** Deterministic sorted-key JSON serialization for content-hash stability across object key orders. */
export function canonicalizeScreenAskValue(value: unknown): string {
  if (value === undefined || value === null) {
    return ''
  }
  if (typeof value === 'string') {
    return value
  }
  const normalized = normalizeCanonicalValue(value, new WeakSet<object>())
  return normalized === undefined ? '' : JSON.stringify(normalized)
}

function sha256HexPrefix(text: string, hexLength = 16): string {
  const bytes = sha256(new TextEncoder().encode(text))
  let hex = ''
  for (const byte of bytes) {
    hex += byte.toString(16).padStart(2, '0')
    if (hex.length >= hexLength) {
      break
    }
  }
  return hex.slice(0, hexLength)
}

/**
 * Computes a deterministic content hash over sessionId + toolName + canonical command/args + option IDs/labels.
 * Excludes transient timestamps, revisions, and cursor positions so harmless redraws keep the same ID,
 * while a different command/tool/option set produces a distinct ID to trigger 409 anti-race rejection.
 */
export function computeScreenAskId(input: ScreenAskIdInput): string {
  const normalizedOptions = input.options.map((option) => ({
    id: option.id.trim(),
    label: option.label.trim()
  }))
  const canonicalPayload = [
    input.sessionId.trim(),
    input.toolName.trim(),
    (input.command ?? '').trim(),
    canonicalizeScreenAskValue(input.args),
    canonicalizeScreenAskValue(normalizedOptions)
  ].join('\0')
  return `${SCREEN_ASK_ID_PREFIX}${sha256HexPrefix(canonicalPayload, 16)}`
}

export function computeScreenAskIdForApprovalItem(
  sessionId: string,
  item: AgentJournalApprovalItem
): string {
  return computeScreenAskId({
    sessionId,
    toolName: item.toolName ?? item.displayName ?? item.title,
    command: item.detail ?? item.description ?? null,
    args: {
      title: item.title,
      blockedPath: item.blockedPath ?? null,
      decisionReason: item.decisionReason ?? null,
      subject: item.subject ?? null
    },
    options: item.options.map((option) => ({ id: option.id, label: option.label }))
  })
}

export function computeScreenAskIdForQuestionItem(
  sessionId: string,
  item: AgentJournalQuestionItem
): string {
  const options: ScreenAskOptionInput[] =
    item.questions && item.questions.length > 0
      ? item.questions.flatMap((q) =>
          q.options.map((opt) => ({ id: `${q.id}:${opt.id}`, label: opt.label }))
        )
      : item.options.map((opt) => ({ id: opt.id, label: opt.label }))
  return computeScreenAskId({
    sessionId,
    toolName: 'question',
    command: item.question,
    args: item.questions
      ? item.questions.map((q) => ({
          id: q.id,
          question: q.question,
          multiSelect: q.multiSelect
        }))
      : null,
    options
  })
}

export function computeScreenAskIdForProposal(proposal: PelagoGovernanceProposalRecord): string {
  let parsedPayload: Record<string, unknown> | null = null
  try {
    const raw: unknown = JSON.parse(proposal.payloadJson)
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      parsedPayload = raw as Record<string, unknown>
    }
  } catch {
    parsedPayload = null
  }
  const sessionId =
    typeof parsedPayload?.sessionId === 'string' && parsedPayload.sessionId.trim().length > 0
      ? parsedPayload.sessionId.trim()
      : proposal.targetId || proposal.proposalId
  const toolName =
    typeof parsedPayload?.toolName === 'string' && parsedPayload.toolName.trim().length > 0
      ? parsedPayload.toolName.trim()
      : proposal.action
  const command =
    typeof parsedPayload?.command === 'string' && parsedPayload.command.trim().length > 0
      ? parsedPayload.command.trim()
      : proposal.summary
  return computeScreenAskId({
    sessionId,
    toolName,
    command,
    args: parsedPayload ?? proposal.payloadJson,
    options: [
      { id: 'approved', label: 'approved' },
      { id: 'rejected', label: 'rejected' }
    ]
  })
}

export const DEFAULT_EXTERNAL_CLI_ASK_OPTIONS: readonly ScreenAskOptionInput[] = [
  { id: 'allow', label: 'Allow', kind: 'allow_once' },
  { id: 'deny', label: 'Deny', kind: 'deny' }
]

export function computeScreenAskIdForExternalCliGate(input: {
  sessionId: string
  toolName: string
  command?: string | null
  args?: unknown
  options?: readonly ScreenAskOptionInput[]
}): string {
  return computeScreenAskId({
    sessionId: input.sessionId,
    toolName: input.toolName,
    command: input.command ?? null,
    args: input.args,
    options: input.options ?? DEFAULT_EXTERNAL_CLI_ASK_OPTIONS
  })
}

/** Verifies expectedScreenAskId against liveScreenAskId; throws typed 409 ScreenAskConflictError on mismatch. */
export function assertMatchingScreenAskId(
  expectedScreenAskId: string | undefined,
  actualScreenAskId: string | null,
  contextMessage?: string
): void {
  if (expectedScreenAskId === undefined) {
    return
  }
  const expected = expectedScreenAskId.trim()
  if (actualScreenAskId === null) {
    throw new ScreenAskConflictError(
      { expectedScreenAskId: expected, actualScreenAskId: null, reason: 'prompt_gone' },
      contextMessage
    )
  }
  if (expected !== actualScreenAskId) {
    throw new ScreenAskConflictError(
      { expectedScreenAskId: expected, actualScreenAskId, reason: 'prompt_replaced' },
      contextMessage
    )
  }
}

/** Reads optional 409 ScreenAskID conflict facts from a wire refusal details object. */
export function readScreenAskConflictFacts(
  value: Record<string, unknown>
): { statusCode: 409; expectedScreenAskId?: string; actualScreenAskId?: string | null } | undefined {
  if (value.statusCode !== SCREEN_ASK_CONFLICT_STATUS) {
    return undefined
  }
  return {
    statusCode: SCREEN_ASK_CONFLICT_STATUS,
    ...(typeof value.expectedScreenAskId === 'string'
      ? { expectedScreenAskId: value.expectedScreenAskId }
      : {}),
    ...(typeof value.actualScreenAskId === 'string' || value.actualScreenAskId === null
      ? { actualScreenAskId: value.actualScreenAskId }
      : {})
  }
}
