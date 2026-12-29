import { findBotByWorkspace } from '@/components/bots/bot-workspace'
import type { Bot } from '../../../../../shared/bot-types'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'

const BOT_HOME_CHAT_NAME = 'Home'

/** Names a restarted chat: employee name for a Home Chat, "Employee · Title" for other employee chats, unchanged for projects. */
export function resumeToastChatName(input: {
  sessionId: string
  workspaceId: string | undefined
  hostId: ExecutionHostId
  shownName: string | null
  fallback: string
  bots: readonly Bot[]
}): string {
  const { sessionId, workspaceId, hostId, shownName, fallback, bots } = input
  const trimmedShown = shownName?.trim() || ''
  const title = trimmedShown || fallback
  const bot =
    bots.find((entry) => entry.hostId === hostId && entry.chatSessionId === sessionId) ??
    findBotByWorkspace(bots, workspaceId ?? null, hostId)
  if (!bot) {
    return title
  }
  const botName = bot.name.trim()
  if (!botName) {
    return title
  }
  // A bot's Home Chat is saved under "Home"; show the employee's name alone so the user knows who stopped.
  if (bot.chatSessionId === sessionId || trimmedShown === BOT_HOME_CHAT_NAME) {
    return botName
  }
  return title ? `${botName} · ${title}` : botName
}
