// What the stopping of a matter needs from the running app.
import type { Bot } from '../../../shared/bot-types'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import type { MatterStopItem } from '../../../shared/ztc-bots/pelago-matter-stop-contract'
import type { ChatStopOutcome } from './pelago-matter-chat-stop'

export type MatterLock = <T>(delegationId: string, fn: () => Promise<T>) => Promise<T>

export type MatterStopInput = {
  /** When the stop began; what it closed carries this time. */
  at: number
  by: Bot | null
  reason?: string | null
  /** The task that was stopped, already closed by the caller; with `belowOnly` it stays as it is. */
  root?: PelagoDelegationRecord
  belowOnly?: boolean
  /** Chats outside of tasks: the steps of a stopped workflow run. */
  chats?: readonly string[]
  /** Tasks that end with it although no task above them does: handed out from a chat where other work goes on. */
  tasks?: readonly string[]
  /** Reminders keep waiting: with all automatic runs stopped they start nothing, and resuming asks about them. */
  keepsReminders?: true
  title?: string
  lock?: MatterLock
}

/** Something that belongs to a matter besides its tasks and chats, and the way to end it. */
export type MatterWork = { item: MatterStopItem; stop: () => Promise<boolean> }

export type MatterWorkQuery = {
  delegationIds: readonly string[]
  /** Chats of the matter that are not shared with other work. */
  chats: readonly string[]
  reason: string
  keepsReminders?: true
  /** Set only while stopping; a look leaves everything as it is. */
  nameOf: (botId: string | null | undefined) => string | undefined
}

export type MatterStopPorts = {
  /** From now on nothing starts in this chat by itself, and nothing new is handed out from it. */
  closeChat: (sessionId: string) => void
  /** After a restart, from the records. */
  restoreClosedChats: (chats: readonly { sessionId: string; stoppedAt: number }[], since: number) => Promise<void>
  reopenChat: (sessionId: string) => void
  isChatClosed: (sessionId: string) => boolean
  isSharedChat: (sessionId: string) => boolean
  /** The chat with its workers and sub-agents. */
  chatsOf: (sessionId: string) => string[]
  stopChat: (sessionId: string, delegationId?: string | null) => Promise<ChatStopOutcome>
  /** Each kind is read by itself: one that cannot be read is named in `unread` and the others go on. */
  listWork: (query: MatterWorkQuery) => Promise<{ work: MatterWork[]; unread: MatterStopItem[] }>
  /** A line in the employee's chat; it starts no turn. */
  tellEmployee?: (input: {
    bot: Bot
    sessionId: string
    noteId: string
    title: string
    by: string | null
  }) => Promise<void>
}
