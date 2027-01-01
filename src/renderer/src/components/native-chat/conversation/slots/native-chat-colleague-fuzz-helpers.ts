// Transcript conservation inspector and mail-notice factory for `native-chat-colleague-fuzz.test.ts`.
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import { parseColleagueRepliesFromMessage } from '../../../../../../shared/ztc-bots/pelago-colleague-mail-parse'
import { deriveNativeChatRowContent } from '../../../../../../shared/native-chat/transcript/row-content/native-chat-row-content'
import { isQuietBotResult } from '../../../../../../shared/bot-quiet-result'
import { nativeChatReviewReminder } from '../../messages/rows/NativeChatReviewReminderRow'
import type {
  NativeChatMessageSlot,
  NativeChatTranscriptSlot
} from './native-chat-transcript-slots'
import type { NativeChatColleagueContinuation } from './native-chat-colleague-thread-types'

export const FUZZ_T0 = 1_800_000_000_000

export function makeFuzzMailNotice(
  id: string,
  fromBotId: string,
  fromBotName: string,
  subject: string,
  bodyText: string,
  seq: number,
  meta: { replyTo?: string; threadId?: string; isIncomingRequest?: boolean }
): NativeChatMessage {
  const payload = meta.isIncomingRequest
    ? `{"botRequest":{"from":"${fromBotName}","kind":"question: answer it"}}`
    : meta.replyTo
      ? `{"requestId":"${meta.replyTo}","botAnswer":{"from":"${fromBotName}"}}`
      : undefined
  const subjectPrefix = meta.isIncomingRequest ? subject : `Re: ${subject}`
  const rawLines = [
    `Subject: ${subjectPrefix}`,
    bodyText,
    ...(payload ? [`[Payload: ${payload}]`] : []),
    '[Reply: pelago bot send]'
  ]
  const raw = rawLines.join('\n')
  const subjectStart = 'Subject: '.length
  const subjectEnd = raw.indexOf('\n')
  const bodyStart = subjectEnd + 1
  const bodyEnd = bodyStart + bodyText.length
  const payloadStart = payload ? raw.indexOf(payload) : -1
  return {
    id,
    role: 'user',
    source: 'transcript',
    timestamp: FUZZ_T0 + seq * 1_000,
    journalPosition: { sequence: seq, index: 0 },
    blocks: [{ type: 'text', text: raw }],
    agentStart: true,
    from: {
      kind: 'agent',
      senders: [
        {
          party: { address: `bot:${fromBotId}`, terminalHandle: null, orcaSessionId: null },
          name: fromBotName,
          bot: true,
          relation: 'none'
        }
      ],
      orchestration: {
        message: 'mail-notice',
        mailbox: 'bot:self',
        dispatchId: null,
        messages: [
          {
            messageId: `mail-${id}`,
            runId: `run-${id}`,
            from: `bot:${fromBotId}`,
            ...(meta.replyTo ? { replyTo: meta.replyTo } : {}),
            ...(meta.threadId ? { threadId: meta.threadId } : {}),
            content: {
              subject: [subjectStart, subjectEnd],
              body: [bodyStart, bodyEnd],
              ...(payload && payloadStart >= 0
                ? { payload: [payloadStart, payloadStart + payload.length] }
                : {})
            }
          }
        ]
      }
    }
  }
}

export type FuzzDrawnSnapshot = {
  ownerRowIds: string[]
  proseCounts: Map<string, number>
  imageCounts: Map<string, number>
  toolCounts: Map<string, number>
  standaloneNoticeIds: Set<string>
  quotes: { sourceMessageId: string; refId: string | null; body: string; superseded?: boolean }[]
  invalidThreadAnchors: string[]
  /** Pelago's own reminders, drawn as rows of their own. */
  reminderIds: string[]
  waitingRefIds: string[]
  canceledRefIds: string[]
}

function bump(map: Map<string, number>, key: string): void {
  map.set(key, (map.get(key) ?? 0) + 1)
}

function recordMessageContents(
  message: NativeChatMessage,
  opts: { prose: boolean; images: boolean; tools: boolean },
  out: FuzzDrawnSnapshot
): void {
  const content = deriveNativeChatRowContent(message.blocks)
  if (opts.prose && message.role === 'assistant') {
    const text = content.markdown.trim()
    if (text.length > 0 && !isQuietBotResult(text)) {
      bump(out.proseCounts, `${message.id}:${text}`)
    }
  }
  if (opts.images) {
    for (const block of message.blocks) {
      if (block.type === 'image-ref') {
        bump(out.imageCounts, `${message.id}:${block.path ?? block.url ?? block.alt ?? ''}`)
      }
    }
  }
  if (opts.tools) {
    for (const block of content.tools) {
      if (block.type === 'tool-call') {
        bump(out.toolCounts, `${message.id}:${block.callId ?? block.name}`)
      }
    }
  }
}

function recordContinuationContents(
  continuation: NativeChatColleagueContinuation,
  turnExpanded: boolean,
  out: FuzzDrawnSnapshot
): void {
  const showWork = turnExpanded || continuation.activeTurnIsWorking
  const answers = new Set(continuation.answerMessageIds)
  const foldedTools = new Set(continuation.foldedToolMessageIds)
  for (const msg of continuation.messages ?? []) {
    if (showWork) {
      recordMessageContents(msg, { prose: true, images: true, tools: true }, out)
    } else if (answers.has(msg.id)) {
      recordMessageContents(
        msg,
        { prose: true, images: true, tools: !foldedTools.has(msg.id) },
        out
      )
    }
  }
}

function canRowRenderColleagueThread(slot: NativeChatMessageSlot): boolean {
  if (!slot.drawsMessage || slot.receipt !== undefined || slot.itemNotes !== undefined) {
    return false
  }
  if (slot.message.role !== 'assistant') {
    return false
  }
  return !(slot.message.agentStart && slot.message.from)
}

export function inspectFuzzDrawnTranscript(
  slots: readonly NativeChatTranscriptSlot[],
  expandedTurnKeys: ReadonlySet<string>
): FuzzDrawnSnapshot {
  const out: FuzzDrawnSnapshot = {
    ownerRowIds: [],
    proseCounts: new Map(),
    imageCounts: new Map(),
    toolCounts: new Map(),
    standaloneNoticeIds: new Set(),
    quotes: [],
    invalidThreadAnchors: [],
    reminderIds: [],
    waitingRefIds: [],
    canceledRefIds: []
  }
  for (const slot of slots) {
    if (slot.kind !== 'message') {
      continue
    }
    if (slot.colleagueThread && !canRowRenderColleagueThread(slot)) {
      out.invalidThreadAnchors.push(
        `${slot.message.id}(role=${slot.message.role},draws=${slot.drawsMessage})`
      )
    }
    if (!slot.drawsMessage) {
      continue
    }
    const { message } = slot
    if (message.role === 'user' && !message.from && !message.automationRun && !message.asker) {
      out.ownerRowIds.push(message.id)
      recordMessageContents(message, { prose: false, images: true, tools: false }, out)
      continue
    }
    if (message.role === 'user' && message.from) {
      if (nativeChatReviewReminder(message)) {
        out.reminderIds.push(message.id)
      }
      if (parseColleagueRepliesFromMessage(message).length > 0) {
        out.standaloneNoticeIds.add(message.id)
      }
      continue
    }
    if (message.role === 'assistant') {
      if (slot.workRun) {
        const [head, ...rest] = slot.workRun
        if (head) {
          recordMessageContents(
            head,
            {
              prose: !slot.folded,
              images: !slot.folded,
              tools: !slot.folded && !slot.foldedTools
            },
            out
          )
        }
        for (const member of rest) {
          recordMessageContents(
            member,
            { prose: false, images: false, tools: !slot.folded && !slot.foldedTools },
            out
          )
        }
      } else {
        recordMessageContents(
          message,
          { prose: !slot.folded, images: !slot.folded, tools: !slot.folded && !slot.foldedTools },
          out
        )
      }
      if (slot.colleagueThread) {
        out.waitingRefIds.push(...slot.colleagueThread.pending.map((ask) => ask.refId))
        out.canceledRefIds.push(...(slot.colleagueThread.canceled ?? []).map((ask) => ask.refId))
        const turnExpanded = slot.turnKey ? expandedTurnKeys.has(slot.turnKey) : false
        for (const entry of slot.colleagueThread.entries) {
          if (entry.kind === 'quote') {
            out.quotes.push({
              sourceMessageId: entry.quote.sourceMessageId,
              refId: entry.quote.refId,
              body: entry.quote.body,
              superseded: entry.quote.superseded
            })
          } else {
            recordContinuationContents(entry.continuation, turnExpanded, out)
          }
        }
      }
    }
  }
  return out
}
