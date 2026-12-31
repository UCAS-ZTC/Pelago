// Parses colleague mail-notice replies (teammate_send / orchestration send --type question).
// Security invariant: replyTo and threadId come strictly from host-written orchestration metadata,
// never from untrusted colleague message text; internal `botAnswer` JSON payload is excluded.
// Incoming new requests from colleagues (`botRequest` payload or non-reply mail) are never parsed as replies.
import type {
  AgentMessageSender,
  AgentMessageSource,
  OrchestrationMailMessage
} from '../agent-session/journal/agent-session-message-source'
import type { NativeChatMessage } from '../native-chat/native-chat-types'
import {
  cleanColleagueBodyWords,
  parseDelegationColleagueReplies,
  rawColleagueMessageText,
  type ParsedColleagueReply
} from './pelago-colleague-reply-parse'
import {
  isColleagueUnansweredNoticeText,
  readColleagueUnansweredNote
} from './pelago-colleague-unanswered-note'

const REPLY_PREFIX_RE = /^(?:[ \t]*re:[ \t]*)+/i

function stripReplyPrefixes(subject: string): string {
  return subject.replace(REPLY_PREFIX_RE, '').trim()
}

function sliceMailRange(
  text: string,
  range: readonly [number, number] | undefined,
  limit: number,
  shortened: boolean
): string {
  if (!range) {
    return ''
  }
  const [start, end] = range
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < 0 ||
    end < start ||
    (!shortened && end > limit)
  ) {
    return ''
  }
  return start >= limit ? '' : text.slice(start, Math.min(end, limit))
}

function mailSenderFor(
  from: AgentMessageSource,
  address: string
): AgentMessageSender | undefined {
  return from.senders.find((sender) => sender.party.address === address) ?? from.senders[0]
}

function readHostPayloadFlags(
  rawText: string,
  member: OrchestrationMailMessage,
  limit: number,
  shortened: boolean
): { isIncomingRequest: boolean; isBotAnswer: boolean } {
  let rawPayload = ''
  if (member.content?.payload) {
    rawPayload = sliceMailRange(rawText, member.content.payload, limit, shortened).trim()
  } else {
    const line = rawText
      .split('\n')
      .find((entry) => entry.startsWith('[Payload: ') || entry.startsWith('Payload: '))
    if (line) {
      rawPayload = line
        .replace(/^\[?Payload:\s*/, '')
        .replace(/\]$/, '')
        .trim()
    }
  }
  if (!rawPayload) {
    return { isIncomingRequest: false, isBotAnswer: false }
  }
  try {
    const parsed: unknown = JSON.parse(rawPayload)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const hasAnswer = 'botAnswer' in parsed
      const hasRequest = 'botRequest' in parsed
      return { isIncomingRequest: hasRequest && !hasAnswer, isBotAnswer: hasAnswer }
    }
  } catch {
    // Truncated payload: fall back to structural key prefix check on the host-written JSON.
    const hasAnswer = rawPayload.includes('"botAnswer"')
    const hasRequest = rawPayload.includes('"botRequest"')
    return { isIncomingRequest: hasRequest && !hasAnswer, isBotAnswer: hasAnswer }
  }
  return { isIncomingRequest: false, isBotAnswer: false }
}

function extractMailMemberText(
  rawText: string,
  member: OrchestrationMailMessage,
  shortened: boolean
): {
  subject: string
  hasReplySubject: boolean
  body: string
  isIncomingRequest: boolean
  isBotAnswer: boolean
} {
  const limit = shortened && rawText.endsWith('\u2026') ? rawText.length - 1 : rawText.length
  const payloadFlags = readHostPayloadFlags(rawText, member, limit, shortened)
  if (member.content) {
    const rawSubject = sliceMailRange(rawText, member.content.subject, limit, shortened)
    const hasReplySubject = REPLY_PREFIX_RE.test(rawSubject)
    const subject = rawSubject ? stripReplyPrefixes(rawSubject) : ''
    // Deliberately exclude `member.content.payload` (carries internal botAnswer guidance JSON).
    const rawBody = sliceMailRange(rawText, member.content.body, limit, shortened)
    const body = cleanColleagueBodyWords(rawBody)
    return { subject, hasReplySubject, body: body || subject, ...payloadFlags }
  }
  const lines = rawText.split('\n')
  const subjectLine = lines.find((line) => line.startsWith('Subject: '))
  const rawSubject = subjectLine ? subjectLine.slice('Subject: '.length) : ''
  const hasReplySubject = REPLY_PREFIX_RE.test(rawSubject)
  const subject = rawSubject ? stripReplyPrefixes(rawSubject) : ''
  const filtered = lines.filter(
    (line) =>
      !/^\u2500{4,}/.test(line) &&
      !line.startsWith('Subject: ') &&
      !line.startsWith('[Reply: ') &&
      !line.startsWith('[Agent mail.') &&
      !line.startsWith('[Orca: ') &&
      !line.startsWith('[Payload: ') &&
      !line.startsWith('Payload: ')
  )
  const body = cleanColleagueBodyWords(filtered.join('\n'))
  return { subject, hasReplySubject, body: body || subject, ...payloadFlags }
}

/** Parses colleague replies from either a delegation work-notice or a teammate mail-notice message. */
export function parseColleagueRepliesFromMessage(
  message: Pick<
    NativeChatMessage,
    'role' | 'blocks' | 'from' | 'shortened' | 'automationRun' | 'asker' | 'queued'
  >
): readonly ParsedColleagueReply[] {
  if (
    message.role !== 'user' ||
    message.queued === true ||
    message.automationRun !== undefined ||
    message.asker !== undefined ||
    !message.from
  ) {
    return []
  }
  if (message.from.workNotice) {
    if (message.from.workNotice.origin !== 'delegation') {
      return []
    }
    return parseDelegationColleagueReplies(rawColleagueMessageText(message.blocks))
  }
  if (message.from.orchestration?.message === 'mail-notice') {
    if (message.from.orchestration.itemOwner) {
      return []
    }
    const rawText = rawColleagueMessageText(message.blocks)
    const replies: ParsedColleagueReply[] = []
    for (const member of message.from.orchestration.messages) {
      const sender = mailSenderFor(message.from, member.from)
      if (!sender?.bot && !member.replyTo && !member.threadId) {
        continue
      }
      if (sender?.relation === 'worker' || member.from.startsWith('dispatch:')) {
        continue
      }
      const extracted = extractMailMemberText(rawText, member, message.shortened === true)
      // An incoming new question/handoff from a colleague is never a reply to our turn.
      if (extracted.isIncomingRequest) {
        continue
      }
      const unansweredNote = readColleagueUnansweredNote(extracted.body)
      const isUnanswered = unansweredNote !== null || isColleagueUnansweredNoticeText(extracted.body)
      const refId = member.replyTo ?? member.threadId ?? unansweredNote?.refId ?? null
      // Without host reply metadata, accept only explicit replies (botAnswer, Re: subject, or host unanswered notice).
      if (!refId && !extracted.isBotAnswer && !extracted.hasReplySubject && !isUnanswered) {
        continue
      }
      const secondaryRefId =
        member.replyTo && member.threadId && member.threadId !== member.replyTo
          ? member.threadId
          : null
      replies.push({
        refId,
        secondaryRefId,
        badge: isUnanswered ? 'failed' : 'reply',
        replacesEarlier: false,
        ...(isUnanswered ? { isSystemUnanswered: true } : {}),
        colleagueName: sender?.name ?? member.from,
        colleagueBotId: null,
        botAvatar: sender?.botAvatar ?? null,
        taskTitle: extracted.subject,
        body: extracted.body,
        subject: extracted.subject,
        sourceKind: 'mail'
      })
    }
    return replies
  }
  return []
}
