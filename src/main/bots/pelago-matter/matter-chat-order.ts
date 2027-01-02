// Which order of the owner in a chat something came from. A chat works on one thing after the other, so what was made in
// it between two orders came from the first of them. A message that joined a turn under way, or that was sent as more
// instructions for an order, belongs to that order and is none of its own. Nothing is said when the chat cannot tell.
import { createHash } from 'node:crypto'
import type {
  AgentJournalMessageItem,
  AgentJournalRenderItem
} from '../../../shared/agent-session/journal/agent-session-journal-types'
import { parseAgentJournalItemKey } from '../../../shared/agent-session/journal/agent-session-journal-item-key'
import {
  AGENT_SESSION_RESTART_CONTINUATION_MESSAGE,
  AGENT_SESSION_RESTART_WORK_CONTINUATION_MESSAGE
} from '../../../shared/agent-session/lifecycle/stopping/agent-session-restart-continuation'
import { RUN_RESULT_NOTE_START, withoutHostNotes } from '../../../shared/ztc-bots/pelago-host-notes'
import { isBotGroupMemberSession } from '../../../shared/bots/bot-group'
import { unsettledQueuedMessages } from '../../native-chat/agent-session-wire/delivery/structured-agent-session-queued-stop'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'

export type ChatSpan = { from: number; until: number }

export type ChatOrder = {
  sessionId: string
  messageId: string
  text: string
  /** When the chat worked on it; more than one when the owner added to it after another order. */
  spans: ChatSpan[]
  /** What the owner added to it. */
  added: OwnerWords[]
}

export type OwnerWords = {
  id: string
  text: string
  at: number
  /** In the queue of the chat: the employee has not got it yet. */
  isWaiting?: true
}

/** Later than any record; a number, because the database has no infinity. */
export const OPEN_END = Number.MAX_SAFE_INTEGER
const MAX_ADDED = 30
const MAX_WAITED = 100

const hex16 = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 16)
const ADDED_TAG = hex16('pelago:matter-instructions')
const ADDED_ID = /\d{13}-([0-9a-f]{16})([0-9a-f]{16})$/

/** An id as every message has one; it says which order the words belong to, also after a restart. */
export const addedMessageId = (orderId: string, now: number): string =>
  `${String(now).padStart(13, '0')}-${hex16(orderId)}${ADDED_TAG}`

/** Not every message that Pelago itself wrote is marked as such: the handing over of a task in older versions, and the
 *  request to go on after a restart. The start of a text is enough to tell; a preview is no longer than that. */
const isWrittenByHost = (preview: string): boolean =>
  preview.startsWith('[Pelago ') ||
  preview.startsWith('[Pelago: ') ||
  [AGENT_SESSION_RESTART_CONTINUATION_MESSAGE, AGENT_SESSION_RESTART_WORK_CONTINUATION_MESSAGE].some(
    // Earlier versions began it with the former name.
    (message) => message.slice(0, 80) === preview.replace(/^Orca restarted/, 'Pelago restarted').slice(0, 80)
  )

const textOfBody = ({ blocks }: Pick<AgentJournalMessageItem, 'blocks'>): string =>
  blocks
    .flatMap((block) => (block.type === 'text' ? [block.text] : []))
    .join('\n')
    .trim()

const textOf = (item: AgentJournalRenderItem | null): string =>
  item?.body.kind === 'message' ? textOfBody(item.body) : ''

/** The prompt of a schedule's run, or what Pelago adds to it: it ends the order before it and is none itself. */
const isOfRun = (item: AgentJournalRenderItem | null): boolean =>
  item?.body.kind === 'message' &&
  (item.body.automationRun !== undefined ||
    item.body.origin === 'automation-run' ||
    item.body.memorySource !== undefined ||
    textOf(item).includes(RUN_RESULT_NOTE_START))

class OwnerMessages {
  private readonly items = new Map<number, Promise<AgentJournalRenderItem | null>>()
  private readonly orders: number[]

  private constructor(
    readonly sessionId: string,
    private readonly entries: readonly { itemId: string; preview: string; turnKey?: string }[],
    private readonly read: (itemId: string) => Promise<AgentJournalRenderItem | null>,
    /** The id a message waited under before it was handed over, which says what it was added to. */
    waitedAs: ReadonlyMap<string, string>
  ) {
    const byId = new Map(entries.map((entry, index) => [entry.itemId, index]))
    const byHash = new Map(entries.map((entry, index) => [hex16(entry.itemId), index]))
    this.orders = []
    entries.forEach(({ itemId, turnKey }, index) => {
      const [, order, tag] = ADDED_ID.exec(waitedAs.get(itemId) ?? itemId) ?? []
      const before = tag === ADDED_TAG ? byHash.get(order!) : turnKey === undefined ? undefined : byId.get(turnKey)
      this.orders.push(before !== undefined && before < index ? this.orders[before]! : index)
    })
  }

  /** Null: that chat is gone. What is said in a room is no order to one employee. */
  static async open(sessionId: string): Promise<OwnerMessages | null> {
    const host = getStructuredAgentSessionHost()
    if (!host) {
      throw new Error('The chats are not ready yet.')
    }
    if (isBotGroupMemberSession(sessionId) || !host.deps.store.getConversation(sessionId)) {
      return null
    }
    const [{ entries }, reads] = await Promise.all([
      host.conversationOutline(sessionId),
      host.journalReads(sessionId)
    ])
    const own = entries.filter(({ preview }) => !isWrittenByHost(preview))
    const waitedAs = new Map<string, string>()
    await Promise.all(
      own.slice(-MAX_WAITED).map(async ({ itemId }) => {
        const identity = parseAgentJournalItemKey(itemId)
        const send = identity?.provider === 'orca' ? await reads.submission(identity.clientMessageId) : undefined
        if (send?.queuedMessageId) {
          waitedAs.set(itemId, send.queuedMessageId)
        }
      })
    )
    return new OwnerMessages(sessionId, own, (itemId) => reads.item(itemId), waitedAs)
  }

  private itemAt(index: number): Promise<AgentJournalRenderItem | null> {
    const known = this.items.get(index)
    if (known) {
      return known
    }
    const read = this.read(this.entries[index]!.itemId)
    this.items.set(index, read)
    return read
  }

  async words(index: number): Promise<OwnerWords | null> {
    const entry = this.entries[index]
    const item = entry ? await this.itemAt(index) : null
    return entry && item ? { id: entry.itemId, text: withoutHostNotes(textOf(item)) || entry.preview, at: item.observedAt } : null
  }

  async all(): Promise<OwnerWords[]> {
    const first = Math.max(0, this.entries.length - MAX_ADDED)
    const words = await Promise.all(
      this.entries.slice(first).map(async (_, index) => (isOfRun(await this.itemAt(first + index)) ? null : this.words(first + index)))
    )
    return words.filter((entry) => entry !== null)
  }

  async orderOf(index: number): Promise<ChatOrder | null> {
    const own = this.orders[index]
    const first = own === undefined || isOfRun(await this.itemAt(own)) ? null : await this.words(own)
    if (own === undefined || !first) {
      return null
    }
    const spans: ChatSpan[] = []
    const added: OwnerWords[] = []
    for (const [at, order] of this.orders.entries()) {
      const words = order === own ? await this.words(at) : null
      if (!words) {
        continue
      }
      const until = at + 1 < this.entries.length ? ((await this.itemAt(at + 1))?.observedAt ?? OPEN_END) : OPEN_END
      const last = spans.at(-1)
      if (last?.until === words.at) {
        last.until = until
      } else {
        spans.push({ from: words.at, until })
      }
      if (at !== own) {
        added.push(words)
      }
    }
    return { sessionId: this.sessionId, messageId: first.id, text: first.text, spans, added: added.slice(-MAX_ADDED) }
  }

  async orderAt(time: number): Promise<ChatOrder | null> {
    let low = 0
    let high = this.entries.length
    while (low < high) {
      const middle = Math.floor((low + high) / 2)
      const item = await this.itemAt(middle)
      if (item && item.observedAt <= time) {
        low = middle + 1
      } else {
        high = middle
      }
    }
    return this.orderOf(low - 1)
  }

  order(messageId: string): Promise<ChatOrder | null> {
    return this.orderOf(this.entries.findIndex((entry) => entry.itemId === messageId))
  }
}

/** Null: that chat is gone, or the owner had written nothing in it by then. */
export const readChatOrderAt = async (sessionId: string, at: number): Promise<ChatOrder | null> =>
  (await OwnerMessages.open(sessionId))?.orderAt(at) ?? null

export const readChatOrder = async (sessionId: string, messageId: string): Promise<ChatOrder | null> =>
  (await OwnerMessages.open(sessionId))?.order(messageId) ?? null

/** What the owner added and the employee has not got yet; with `orderId` only what was added to that order. */
export async function readWaitingWords(sessionId: string, orderId?: string): Promise<OwnerWords[]> {
  const host = getStructuredAgentSessionHost()
  if (!host?.deps.store.getConversation(sessionId)) {
    return []
  }
  const cards = await unsettledQueuedMessages((await host.conversation(sessionId)).journal)
  return cards.flatMap(({ messageId, state, body }) => {
    const [, order, tag] = ADDED_ID.exec(messageId) ?? []
    const text = withoutHostNotes(textOfBody(body))
    const isOfOrder = orderId === undefined || (tag === ADDED_TAG && order === hex16(orderId))
    const isOwners = !body.from && body.origin === undefined && !body.memorySource && !body.automationRun && body.typedBy?.by !== 'agent'
    return state === 'waiting' && isOfOrder && isOwners && text !== '' && !isWrittenByHost(text)
      ? [{ id: messageId, text, at: Number(/^\d{13}/.exec(messageId)?.[0] ?? Date.now()), isWaiting: true as const }]
      : []
  })
}

/** What the owner wrote in the chat of a task, which is about nothing else: all of it adds to that task. */
export const readOwnerWords = async (sessionId: string): Promise<OwnerWords[]> =>
  (await (await OwnerMessages.open(sessionId))?.all()) ?? []
