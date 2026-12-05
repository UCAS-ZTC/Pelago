// A tab for one of a bot's chats in its home, shown without taking focus.
import type { Bot, BotAgent } from '../../shared/bot-types'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'

/** Publishes `sessionId`'s tab in the bot's home, without focus unless `activate`; publishing records it visible, so it
 *  lists under the bot and comes back after a restart. */
export function showBotSessionTab(
  runtime: Pick<OrcaRuntimeService, 'publishStructuredAgentSessionTab'>,
  bot: Pick<Bot, 'folderWorkspaceId' | 'agent'>,
  sessionId: string,
  { activate = false, agent }: { activate?: boolean; agent?: BotAgent } = {}
): Promise<void> {
  const liveProvider = getStructuredAgentSessionHost()?.deps.store.getConversation(sessionId)
    ?.provider as BotAgent | undefined
  return runtime.publishStructuredAgentSessionTab({
    workspaceId: folderWorkspaceKey(bot.folderWorkspaceId),
    sessionId,
    agent: agent ?? liveProvider ?? bot.agent,
    activate
  })
}
