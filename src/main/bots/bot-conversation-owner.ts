// Whom a whole conversation was started for, whoever wrote in it last.
import { actsForOwner } from '../../shared/bots/bot-acts-for'
import { chatPaneKey } from '../external-conversations/external-conversation-chat'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'

export function conversationActsForOwner(runtime: OrcaRuntimeService, sessionId: string): boolean {
  try {
    const recorded = runtime.getOrchestrationDb().getBotConversationActsFor(sessionId)?.actsFor
    return recorded
      ? actsForOwner(recorded)
      : !runtime.getExternalConversationSeam()?.replyTarget(chatPaneKey(sessionId))
  } catch {
    return false
  }
}
