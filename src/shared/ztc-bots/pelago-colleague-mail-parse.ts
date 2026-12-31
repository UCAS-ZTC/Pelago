// Parses colleague mail-notice replies (teammate_send / orchestration send --type question).
// Security invariant: replyTo and threadId come strictly from host-written orchestration metadata,
// never from untrusted colleague message text; internal `botAnswer` JSON payload is excluded.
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

function stripReplyPrefixes(subject: string): string {
  return subject.replace(/^(?:[ \t]*re:[ \t]*)+/i, '').trim()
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

function extractMailMemberText(
  rawText: string,
  member: OrchestrationMailMessage,
  shortened: boolean
): { subject: string; body: string } {
  const limit = shortened && rawText.endsWith('\u2026') ? rawText.length - 1 : rawText.length
  if (member.content) {
    const rawSubject = sliceMailRange(rawText, member.content.subject, limit, shortened)
    const subject = rawSubject ? stripReplyPrefixes(rawSubject) : ''
    // Deliberately exclude `member.content.payload` (carries internal botAnswer guidance JSON).
    const rawBody = sliceMailRange(rawText, member.content.body, limit, shortened)
    const body = cleanColleagueBodyWords(rawBody)
    return { subject, body: body || subject }
  }
  const lines = rawText.split('\n')
  const subjectLine = lines.find((line) => line.startsWith('Subject: '))
  const subject = subjectLine ? stripReplyPrefixes(subjectLine.slice('Subject: '.length)) : ''
  const filtered = lines.filter(
    (line) =>
      !/^\u2500{4,}/.test(line) &&
      !line.startsWith('Subject: ') &&
      !line.startsWith('[Reply: ') &&
      !line.startsWith('[Agent mail.') &&
      !line.startsWith('[Orca: ') &&
      !line.startsWith('Payload: ')
  )
  const body = cleanColleagueBodyWords(filtered.join('\n'))
  return { subject, body: body || subject }
}

function isUnansweredMailNotice(body: string): boolean {
  return /^(?:Your (?:question|handoff) to |No answer came back|Couldn't reach )/.test(body.trim())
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
      const { subject, body } = extractMailMemberText(rawText, member, message.shortened === true)
      const refId = member.replyTo ?? member.threadId ?? null
      const secondaryRefId =
        member.replyTo && member.threadId && member.threadId !== member.replyTo
          ? member.threadId
          : null
      replies.push({
        refId,
        secondaryRefId,
        badge: isUnansweredMailNotice(body) ? 'failed' : 'reply',
        replacesEarlier: false,
        colleagueName: sender?.name ?? member.from,
        colleagueBotId: null,
        botAvatar: sender?.botAvatar ?? null,
        taskTitle: subject,
        body,
        subject,
        sourceKind: 'mail'
      })
    }
    return replies
  }
  return []
}
