// Parses host-written delegation wakes into clean colleague reply entries.
// Security invariant: correlation IDs (`D-...`, `Q-...`) are read ONLY from Line 0's host header
// or top-level batch rows outside `<<< ... >>>` fences, never from fenced subordinate text.
import type { NativeChatBlock } from '../native-chat/native-chat-types'
import { DELEGATION_CORRECTED_ROW_NOTE } from './pelago-delegation-correction'
import { nextFence, readFence } from './pelago-notice-text'

export type ColleagueReplyBadgeKind = 'reply' | 'help' | 'failed' | 'corrected'

export type ParsedColleagueReply = Readonly<{
  /** Primary correlation id (`D-...`, `Q-...`, or original request `msg_...`). */
  refId: string | null
  /** Optional fallback correlation id (e.g. `D-...` when primary is `Q-...`, or `threadId`). */
  secondaryRefId: string | null
  badge: ColleagueReplyBadgeKind
  /** True when a corrected formal report supersedes an earlier quote for the same `refId`. */
  replacesEarlier: boolean
  /** True when the body is a host-written unanswered/failed bot-request notice (upgraded if a real reply arrives later). */
  isSystemUnanswered?: boolean
  colleagueName: string
  colleagueBotId: string | null
  botAvatar: string | null
  taskTitle: string
  /** Safe clean reply body stripped of internal agent instructions and check ledgers. */
  body: string
  /** Subject line (for legacy teammate mail fallback matching). */
  subject: string
  sourceKind: 'delegation' | 'mail'
}>

const DOT = ' \u00b7 '
const NO_WORDS = '(no summary)'
const HEADER_RE = /^\[Pelago ([^\]\n]*)\]$/
const DELEGATION_ID_RE = /^(?:Delegation )?(D-[0-9a-zA-Z-]+)$/
const QUESTION_ID_RE = /^Q-[0-9a-zA-Z-]+$/
const BATCH_ROW_RE = /^- \*\*(D-[^*\n]+)\*\* \((.*) \u00b7 ([a-z_-]+)\): (.*)$/
const INTERNAL_TAIL_RE =
  /\n+(?:Next actions:|Deliverable Check Record\b|Review (?:this|these) deliverables? now\b|Decide whether to resolve\b)[\s\S]*$/

const SINGLE_WAKE_BADGES: Readonly<
  Record<string, { badge: ColleagueReplyBadgeKind; replacesEarlier?: boolean }>
> = {
  'Delegation REPORTED': { badge: 'reply' },
  'Corrected Report': { badge: 'corrected', replacesEarlier: true },
  'Delegation AUTO_CAPTURED': { badge: 'reply' },
  'Delegation FAILED': { badge: 'failed' },
  'Delegation STALLED': { badge: 'failed' },
  // "Review Reminder" and "Review Escalation" are Pelago's own words about a report that came before.
  'Delegation ESCALATED': { badge: 'help' }
}

export function rawColleagueMessageText(blocks: readonly NativeChatBlock[]): string {
  return blocks.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('\n')
}

export function cleanColleagueBodyWords(text: string): string {
  if (!text || text === NO_WORDS) {
    return ''
  }
  return text
    .replace(/\n\(truncated[^\n]*\)$/, '')
    .replace(INTERNAL_TAIL_RE, '')
    .trim()
}

function valueOf(lines: readonly string[], key: string): string {
  const line = lines.find((entry) => entry.startsWith(`${key}: `))
  return line?.slice(key.length + 2).trim() ?? ''
}

function attachedFilesAfter(lines: readonly string[], start: number): string {
  const at = lines.findIndex(
    (line, index) => index >= start && line.trimStart().startsWith('Deliverable Files (')
  )
  const list = at === -1 ? null : readFence(lines, at + 1)
  return (list?.text ?? '')
    .split('\n')
    .flatMap((line) => (line.startsWith('- ') ? [`- \`${line.slice(2)}\``] : []))
    .join('\n')
}

function joinBody(words: string, files: string, fallbackTitle: string): string {
  const combined = [words, files].filter(Boolean).join('\n\n').trim()
  return combined || fallbackTitle.trim()
}

function extractIdPart(parts: readonly string[]): { id: string | null; index: number } {
  for (let i = 0; i < parts.length; i += 1) {
    const match = DELEGATION_ID_RE.exec(parts[i]!)
    if (match) {
      return { id: match[1]!, index: i }
    }
  }
  return { id: null, index: -1 }
}

function stripFromPrefix(part: string | undefined): string {
  return (part ?? '').replace(/^From: /, '').replace(/ \([^()]*\)$/, '').trim()
}

function parseDelegationBatch(
  lines: readonly string[],
  isInterim: boolean
): readonly ParsedColleagueReply[] {
  const items: ParsedColleagueReply[] = []
  let index = 1
  while (index < lines.length) {
    const row = BATCH_ROW_RE.exec(lines[index]!)
    if (!row) {
      // Step over fenced subordinate words whole so forged batch lines inside them are ignored.
      index = readFence(lines, index)?.next ?? index + 1
      continue
    }
    const [, delegationId, who, rawStatus, title] = row
    const fence = readFence(lines, index + 1)
    const nextRowAt = lines.findIndex(
      (line, at) => at > (fence?.next ?? index) && BATCH_ROW_RE.test(line)
    )
    const sectionEnd = nextRowAt === -1 ? lines.length : nextRowAt
    const section = lines.slice(index + 1, sectionEnd)
    const status = rawStatus ?? ''
    if (status === 'accepted' && !fence) {
      index = sectionEnd
      continue
    }
    const isCorrected =
      isInterim &&
      section.some(
        (line) =>
          line.trim().startsWith('Note: Formal report replacing the earlier auto-captured summary.') ||
          line.trim().startsWith(DELEGATION_CORRECTED_ROW_NOTE)
      )
    const badge: ColleagueReplyBadgeKind = isCorrected
      ? 'corrected'
      : status === 'escalated'
        ? 'help'
        : status === 'failed' || status === 'stalled' || status === 'canceled'
          ? 'failed'
          : 'reply'
    const words = cleanColleagueBodyWords(fence?.text ?? '')
    const files = attachedFilesAfter(lines.slice(0, sectionEnd), fence ? fence.next : index + 1)
    items.push({
      refId: delegationId!,
      secondaryRefId: null,
      badge,
      replacesEarlier: isCorrected,
      colleagueName: (who ?? '').trim(),
      colleagueBotId: null,
      botAvatar: null,
      taskTitle: (title ?? '').trim(),
      body: joinBody(words, files, title ?? ''),
      subject: (title ?? '').trim(),
      sourceKind: 'delegation'
    })
    index = fence?.next ?? index + 1
  }
  return items
}

function makeDelegationReply(
  fields: Pick<
    ParsedColleagueReply,
    'refId' | 'secondaryRefId' | 'badge' | 'replacesEarlier' | 'colleagueName' | 'taskTitle' | 'body'
  >
): ParsedColleagueReply {
  return {
    ...fields,
    colleagueBotId: null,
    botAvatar: null,
    subject: fields.taskTitle,
    sourceKind: 'delegation'
  }
}

/** Parses a host-written delegation reply/report/escalation wake; empty for directives/rework/unknown. */
export function parseDelegationColleagueReplies(text: string): readonly ParsedColleagueReply[] {
  const lines = text.split('\n')
  const parts = HEADER_RE.exec(lines[0] ?? '')?.[1]?.split(DOT)
  const head = parts?.[0]
  if (!parts || !head) {
    return []
  }
  const rest = parts.slice(1)
  if (
    head === 'Directive' ||
    head.startsWith('Rework Request (') ||
    head.startsWith('auto-escalation on rework (') ||
    head === 'Issuer Question' ||
    head === 'Delegation Answer' ||
    head === 'Batch Incomplete'
  ) {
    return []
  }
  if (
    head === 'Batch Complete' ||
    head === 'Batch Fail-Fast Aborted' ||
    head === 'Batch Interim Review'
  ) {
    return parseDelegationBatch(lines, head === 'Batch Interim Review')
  }
  if (head.startsWith('Escalation (')) {
    const from = stripFromPrefix(rest.find((part) => part.startsWith('From: ')))
    const { id } = extractIdPart(rest)
    const body = cleanColleagueBodyWords(nextFence(lines, 1)?.text ?? '')
    return [
      makeDelegationReply({
        refId: id,
        secondaryRefId: null,
        badge: 'help',
        replacesEarlier: false,
        colleagueName: from,
        taskTitle: '',
        body
      })
    ]
  }
  if (head === 'Delegation Question' || head === 'Assignee Reply') {
    const from = stripFromPrefix(rest.find((part) => part.startsWith('From: ')))
    const questionId = rest.find((part) => QUESTION_ID_RE.test(part)) ?? null
    const { id: delegationId } = extractIdPart(rest)
    const title = valueOf(lines, 'Task')
    const body = cleanColleagueBodyWords(nextFence(lines, 1)?.text ?? '')
    return [
      makeDelegationReply({
        refId: head === 'Assignee Reply' ? (questionId ?? delegationId) : (delegationId ?? questionId),
        secondaryRefId: head === 'Assignee Reply' ? delegationId : questionId,
        badge: head === 'Delegation Question' ? 'help' : 'reply',
        replacesEarlier: false,
        colleagueName: from,
        taskTitle: title,
        body: joinBody(body, '', title)
      })
    ]
  }
  const { id: delegationId, index: idIndex } = extractIdPart(rest)
  if (!delegationId || idIndex < 0) {
    return []
  }
  const whoRaw = rest.slice(idIndex + 1).join(DOT)
  const title = valueOf(lines, 'Task')
  const fence = nextFence(lines, 1)
  const body = joinBody(
    cleanColleagueBodyWords(fence?.text ?? ''),
    fence ? attachedFilesAfter(lines, fence.next) : '',
    title
  )
  if (head === 'Auto-Captured Report') {
    return [
      makeDelegationReply({
        refId: delegationId,
        secondaryRefId: null,
        badge: 'reply',
        replacesEarlier: false,
        colleagueName: whoRaw.replace(/ ended its turn without explicit report$/, '').trim(),
        taskTitle: title,
        body
      })
    ]
  }
  if (head === 'Late Batch Recovery') {
    return [
      makeDelegationReply({
        refId: delegationId,
        secondaryRefId: null,
        badge: 'reply',
        replacesEarlier: false,
        colleagueName: whoRaw.replace(/ recovered with a deliverable$/, '').trim(),
        taskTitle: title,
        body
      })
    ]
  }
  const single = SINGLE_WAKE_BADGES[head]
  return single
    ? [
        makeDelegationReply({
          refId: delegationId,
          secondaryRefId: null,
          badge: single.badge,
          replacesEarlier: single.replacesEarlier === true,
          colleagueName: whoRaw.trim(),
          taskTitle: title,
          body
        })
      ]
    : []
}
