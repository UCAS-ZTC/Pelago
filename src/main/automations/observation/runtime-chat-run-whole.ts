// A chat run with all its turns: also those that the results of its open requests begin.
import { nextToolResultMessage } from '../../pelago-tools/entrance/tool-entrance-runtime'
import { recordAutomationRunContinuationMessage } from '../run-history/automation-run-watch-state'
import type { AutomationRunCompletionObservation } from './run-completion-watcher'
import { observeAutomationChatRun } from './runtime-chat-run-observer'

/** As `observeAutomationChatRun`, and on while a request of the run waits for a yes, however long: the turn its result
 *  opens still belongs to the run. */
export async function observeWholeAutomationChatRun(
  ...[runtime, run, signal, sentByRun]: Parameters<typeof observeAutomationChatRun>
): Promise<AutomationRunCompletionObservation> {
  let observed = await observeAutomationChatRun(runtime, run, signal, sentByRun)
  while (observed.status === 'completed' && run.chatSessionId) {
    const next = await nextToolResultMessage(
      run.chatSessionId,
      run.dispatchedAt ?? run.createdAt,
      signal
    )
    if (next?.sessionId !== run.chatSessionId) {
      break
    }
    recordAutomationRunContinuationMessage(run.id, next.clientMessageId)
    observed = await observeAutomationChatRun(runtime, run, signal, sentByRun, next.clientMessageId)
  }
  if (signal.aborted) {
    throw new Error('request_aborted')
  }
  return observed
}
