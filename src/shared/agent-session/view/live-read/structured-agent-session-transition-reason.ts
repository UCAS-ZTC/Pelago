// Explicit transition reason tags preventing bare `reason: 'reset'` syncs from firing turn-completion side-effects.

export type StructuredAgentSessionTransitionReason =
  | 'reset'
  | 'snapshot'
  | 'batch'
  | 'history-page'
  | 'older-page'
  | 'trim-history'

/** True when the state resulted from an explicit reset sync rather than a live turn completion. */
export function isStructuredResetTransition(
  reason: StructuredAgentSessionTransitionReason | string | undefined
): boolean {
  return reason === 'reset'
}

/** True only on genuine `working: true -> false` edges that are NOT bare `reason: 'reset'` syncs. */
export function isStructuredTurnCompletionEdge(input: {
  wasWorking: boolean
  isWorking: boolean
  transitionReason?: StructuredAgentSessionTransitionReason | string
}): boolean {
  return input.wasWorking && !input.isWorking && !isStructuredResetTransition(input.transitionReason)
}
