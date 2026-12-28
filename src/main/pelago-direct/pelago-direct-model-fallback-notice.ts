// Tells the chat when the model chosen for it cannot run and another one answers instead.
import type { ModelFabricSelectionRef } from '../../shared/model-fabric/model-fabric-identifiers'
import { claimSessionModeNoticeOnce, clearSessionModeNotice } from './pelago-direct-error-recovery'

/** Without this line the owner pays another gateway, and shows it the chat, without knowing. */
export function announceModelFallback(
  turn: {
    sessionId: string
    selection: ModelFabricSelectionRef
    passedOverSelection?: ModelFabricSelectionRef
  },
  emitNotice: (text: string) => void
): void {
  const { passedOverSelection: chosen, selection: used, sessionId } = turn
  if (!chosen) {
    clearSessionModeNotice(sessionId, 'model-fallback')
    return
  }
  const chosenId = `${chosen.providerId}/${chosen.modelId}`
  if (!claimSessionModeNoticeOnce(sessionId, used.providerId, `${used.modelId}<-${chosenId}`, 'model-fallback')) {
    return
  }
  emitNotice(
    `The chosen model ${chosenId} is not available right now; this chat uses ${used.providerId}/${used.modelId} instead.`
  )
}
