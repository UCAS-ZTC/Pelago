// CLI rendering helpers for superior->subordinate handoffs promoted into formal delegations or rework.

export type HandoffDelegationSendResult = {
  handoffAction: 'dispatched' | 'rework_requested' | 'ambiguous_rework'
  delegationId?: string
  status?: string
  revisionCount?: number
  candidates?: { delegationId: string; title: string }[]
  next?: string
}

export function isHandoffDelegationSendResult(
  value: unknown
): value is HandoffDelegationSendResult {
  return (
    Boolean(value) &&
    typeof value === 'object' &&
    'handoffAction' in (value as Record<string, unknown>) &&
    typeof (value as { handoffAction?: unknown }).handoffAction === 'string'
  )
}

export function formatHandoffDelegationFullLine(value: HandoffDelegationSendResult): string {
  if (value.handoffAction === 'dispatched' && value.delegationId) {
    return `Dispatched ${value.delegationId}`
  }
  if (value.handoffAction === 'rework_requested' && value.delegationId) {
    return `Returned ${value.delegationId} for rework`
  }
  const count = value.candidates?.length ?? 0
  return `Multiple submitted tasks match (${count}); nothing was sent`
}

export type HandoffDelegationSendFields = {
  handoffAction?: string
  delegationId?: string
  status?: string
  revisionCount?: number
  candidates?: string[]
}

export function handoffDelegationSendFields(
  value: HandoffDelegationSendResult
): HandoffDelegationSendFields {
  return {
    handoffAction: value.handoffAction,
    ...(value.delegationId ? { delegationId: value.delegationId } : {}),
    ...(value.status ? { status: value.status } : {}),
    ...(value.revisionCount !== undefined ? { revisionCount: value.revisionCount } : {}),
    ...(value.candidates?.length
      ? { candidates: value.candidates.map((c) => `${c.delegationId} (${c.title})`) }
      : {})
  }
}
