// Cleanup and blind-review sync helpers for PelagoDirectSession lifecycle.
import { cancelExecutionApprovalsForSession } from '../bots/pelago-org/pelago-exec-approval-registry'
import { getHostModelFabricService } from '../model-fabric/model-fabric-runtime-service'
import {
  clearSessionBlindReviewMode,
  isSessionBlindReviewMode,
  setSessionBlindReviewMode
} from '../plugins/hooks/blind-review-isolation'
import { isPelagoDirectTurnInterruptedByUpdate } from './pelago-direct-active-turns-registry'
import type { PelagoDirectBackgroundJobRegistry } from './pelago-direct-background-promotion'
import { closeControlledBrowserSession } from './pelago-direct-browser-port'
import { clearSessionCalibrationState } from './pelago-direct-context-usage'
import type { PelagoDirectMcpBridge } from './pelago-direct-mcp-bridge'
import type { PelagoDirectPromptRegistry } from './pelago-direct-prompt-registry'
import type { ActiveDirectTurn } from './pelago-direct-session-turn-launch'
import { clearSessionToolClearingWatermark } from './pelago-direct-tool-clearing'

export function syncDirectSessionBlindReviewFromPersisted(
  sessionId: string,
  selected: Map<string, string>,
  recordBlindReviewMode: string | undefined
): void {
  const persisted = selected.get('blindReviewMode') ?? recordBlindReviewMode
  if (persisted === 'true' || persisted === 'false') {
    setSessionBlindReviewMode(sessionId, persisted === 'true')
  } else if (isSessionBlindReviewMode(sessionId)) {
    selected.set('blindReviewMode', 'true')
  }
}

export async function closePelagoDirectSessionResources(args: {
  sessionId: string
  fence: number
  active: ActiveDirectTurn | null
  prompts: PelagoDirectPromptRegistry
  backgroundJobs: PelagoDirectBackgroundJobRegistry
  mcpBridge: PelagoDirectMcpBridge
  awaitTurnEnd: (timeoutMs?: number) => Promise<void>
}): Promise<void> {
  clearSessionCalibrationState(args.sessionId)
  clearSessionBlindReviewMode(args.sessionId)
  void clearSessionToolClearingWatermark(args.sessionId).catch(() => undefined)
  args.prompts.cancelAll()
  cancelExecutionApprovalsForSession(args.sessionId, 'Session closed before approval.')
  if (args.active) {
    const abortReason = isPelagoDirectTurnInterruptedByUpdate(args.sessionId, args.active.turnId)
      ? 'update-quit'
      : 'session-closed'
    args.active.steering?.cancelAll(abortReason)
    args.active.controller.abort(abortReason)
  }
  args.backgroundJobs.disposeAll('session-closed')
  await args.awaitTurnEnd(2_000)
  await args.backgroundJobs.awaitSettled(1_500)
  args.active?.releaseRegistry()
  await closeControlledBrowserSession(args.sessionId)
  await args.mcpBridge.close()
  getHostModelFabricService().revokeSessionByFence(args.sessionId, args.fence)
}
