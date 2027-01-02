// A chat as a row of turns: a message and everything that followed it until the next message. Read from the journal
// only, and never written back.
import { isQuietBotResult } from '../../../shared/bot-quiet-result'
import { isRootAgentJournalItem } from '../../../shared/agent-session/journal/agent-session-journal-producer'
import type { AgentJournalRenderItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import {
  AGENT_SESSION_RESTART_CONTINUATION_MESSAGE,
  AGENT_SESSION_RESTART_WORK_CONTINUATION_MESSAGE,
  AGENT_SESSION_UPDATE_CONTINUATION_MESSAGE
} from '../../../shared/agent-session/lifecycle/stopping/agent-session-restart-continuation'
import { getRuntimePathBasename } from '../../../shared/file-access/cross-platform-path'
import { nextFence } from '../../../shared/ztc-bots/pelago-notice-text'
import { isReplayedStop } from '../pelago-direct-journal-replay-units'
import { asToldCalls } from './chat-command-calls'

export type ChatRecordItem = Pick<
  AgentJournalRenderItem,
  'itemId' | 'body' | 'agentId' | 'sequence' | 'sequenceIndex' | 'observedAt'
>

/** Whose words open a turn. `person` is whoever writes in the chat, for an employee nearly always the owner. */
export type ChatTurnOpener = {
  kind: 'person' | 'pelago' | 'colleague' | 'restart' | 'none'
  text: string
  /** The first line of a message Pelago wrote, without its brackets. */
  header: string | null
}

export type ChatCall = {
  name: string
  input: Record<string, unknown>
  output: string
  failed: boolean
}

export type ChatTurn = {
  /** How many messages opened a turn up to here, over the whole record. Never changes, since the record only grows;
   *  0 for what stands before the first message. */
  number: number
  startedAt: number
  endedAt: number
  opener: ChatTurnOpener
  calls: ChatCall[]
  /** What the employee wrote to its reader, without the sign for "nothing to say". */
  replies: string[]
  stopped: boolean
  items: ChatRecordItem[]
}

const HEADER_RE = /^\[(Pelago [^\]\n]*)\]/
const MAIL_RE = /^\u2500{2,} From: /
const OWNER_TAG = 'From: Your Human Owner'
const RESTART_NOTICES = [
  AGENT_SESSION_RESTART_CONTINUATION_MESSAGE,
  AGENT_SESSION_RESTART_WORK_CONTINUATION_MESSAGE,
  AGENT_SESSION_UPDATE_CONTINUATION_MESSAGE
]

export function messageText(body: ChatRecordItem['body']): string {
  if (body.kind !== 'message') {
    return ''
  }
  return body.blocks
    .flatMap((block) =>
      block.type === 'text'
        ? [block.text]
        : block.type === 'image-ref'
          ? [`[Attached image: ${getRuntimePathBasename(block.path ?? '') || block.alt || 'image'}]`]
          : []
    )
    .join('\n')
    .trim()
}

function openerOf(body: ChatRecordItem['body']): ChatTurnOpener {
  const text = messageText(body)
  // A person can type such a line as well; only Pelago's own messages carry the mark.
  const marked = body.kind === 'message' && body.memorySource !== undefined
  const header = marked ? (HEADER_RE.exec(text)?.[1] ?? null) : null
  if (RESTART_NOTICES.some((notice) => text.startsWith(notice))) {
    return { kind: 'restart', text, header: null }
  }
  if (header) {
    return { kind: 'pelago', text, header }
  }
  const from = body.kind === 'message' && body.from !== undefined
  return { kind: from || MAIL_RE.test(text) ? 'colleague' : 'person', text, header: null }
}

/** The owner's own words in what opens a turn: typed here, or an order, an answer or a change they gave elsewhere. */
export function ownerWords(opener: ChatTurnOpener): string | null {
  if (opener.kind === 'person') {
    return opener.text || null
  }
  if (!opener.header?.includes(OWNER_TAG)) {
    return null
  }
  return nextFence(opener.text.split('\n'), 1)?.text.trim() || null
}

function fieldsOf(input: unknown): Record<string, unknown> {
  if (typeof input === 'string') {
    try {
      return fieldsOf(JSON.parse(input))
    } catch {
      return {}
    }
  }
  return input && typeof input === 'object' && !Array.isArray(input)
    ? Object.fromEntries(Object.entries(input))
    : {}
}

export function opensChatTurn(item: ChatRecordItem): boolean {
  const { body } = item
  return (
    isRootAgentJournalItem(item) &&
    body.kind === 'message' &&
    body.role === 'user' &&
    body.command === undefined &&
    body.state !== 'running' &&
    messageText(body) !== ''
  )
}

/** The turns of a chat in the order of time. `items` may come in any order and with rows of sub-agents; `before` is
 *  the number of turns that were left out ahead of them. */
export function chatTurns(items: readonly ChatRecordItem[], before = 0): ChatTurn[] {
  const turns: ChatTurn[] = []
  const ordered = items
    .filter(isRootAgentJournalItem)
    .toSorted((a, b) => a.sequence - b.sequence || (a.sequenceIndex ?? 0) - (b.sequenceIndex ?? 0))
  for (const item of ordered) {
    const { body } = item
    let turn = turns.at(-1)
    const opens = opensChatTurn(item)
    if (opens || !turn) {
      turn = {
        number: (turn?.number ?? before) + (opens ? 1 : 0),
        startedAt: item.observedAt,
        endedAt: item.observedAt,
        opener: opens ? openerOf(body) : { kind: 'none', text: '', header: null },
        calls: [],
        replies: [],
        stopped: false,
        items: []
      }
      turns.push(turn)
    }
    turn.items.push(item)
    turn.endedAt = Math.max(turn.endedAt, item.observedAt)
    if (body.kind === 'tool-call' && body.state !== 'running') {
      turn.calls.push(
        ...asToldCalls({
          name: body.name,
          input: fieldsOf(body.input),
          output: body.output?.head ?? '',
          failed: body.state === 'failed'
        })
      )
    } else if (body.kind === 'message' && body.role === 'assistant' && body.state !== 'running') {
      const text = messageText(body)
      if (text && !isQuietBotResult(text)) {
        turn.replies.push(text)
      }
    } else if (isReplayedStop(item)) {
      turn.stopped = true
    }
  }
  return turns
}
