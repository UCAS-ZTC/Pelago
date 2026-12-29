// Renderer attention helpers for automation-result notes arriving in a bot's Home Chat.
import { isPresenceConfirmed } from '@/attention/agent-auto-ack-presence'
import { isOrcaWindowForegroundFocused } from '@/attention/orca-window-foreground-focus'
import type { AppState } from '@/store/types'
import type { AutomationResultNote } from '../../../../../../shared/bots/bot-automation-result-note'
import type { AutomationResultNotificationPayload } from '../../../../../../shared/bots/bot-automation-result-notification'
import type { Bot } from '../../../../../../shared/bot-types'
import { folderWorkspaceKey } from '../../../../../../shared/workspace/identity/workspace-scope'

/**
 * True when the window is foreground-focused, presence is confirmed, and the owner is currently
 * viewing this specific automation's page (detail, runs list, or run detail).
 */
export function isViewingAutomationPage(
  state: Pick<
    AppState,
    'activeView' | 'selectedAutomationId' | 'worktreeNavHistory' | 'worktreeNavHistoryIndex'
  >,
  automationId: string
): boolean {
  if (
    state.activeView !== 'automations' ||
    !isOrcaWindowForegroundFocused() ||
    !isPresenceConfirmed()
  ) {
    return false
  }
  const current = state.worktreeNavHistory?.[state.worktreeNavHistoryIndex ?? -1]
  if (typeof current === 'object' && current !== null && current.kind === 'automations-page') {
    const loc = current.location
    return (
      (loc.page === 'detail' || loc.page === 'automationRuns' || loc.page === 'run') &&
      loc.automationId === automationId
    )
  }
  return state.selectedAutomationId === automationId
}

/** Paused bots stay silent without throwing when an in-flight automation finishes. */
export function isAutomationResultBotPaused(
  bots: readonly Pick<Bot, 'folderWorkspaceId' | 'paused'>[],
  workspaceId: string
): boolean {
  const bot = bots.find(
    (candidate) => folderWorkspaceKey(candidate.folderWorkspaceId) === workspaceId
  )
  return bot?.paused === true
}

export function automationResultNotificationPayload(
  note: AutomationResultNote
): AutomationResultNotificationPayload {
  return {
    automationId: note.automationId,
    automationName: note.automationName,
    botName: note.botName,
    outcome: note.outcome,
    result: note.result
  }
}
