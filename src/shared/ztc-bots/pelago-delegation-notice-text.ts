// Reads the delegation messages of `pelago-delegation-prompts.ts` back into who, what kind and what words.
// The two files change together: `pelago-work-notice.test.ts` reads every prompt the builders make.
import {
  boldLine,
  nextFence,
  type PelagoNoticeText,
  readFence
} from './pelago-notice-text'
import type { PelagoWorkNoticeKind } from './pelago-work-notice'

const DOT = ' \u00b7 '
/** What the builders write when an employee left no words. */
const NO_WORDS = '(no summary)'
const HEADER_RE = /^\[Pelago ([^\]\n]*)\]$/
const ID_RE = /^(?:Delegation )?D-[0-9a-zA-Z-]+$/

const WAKE_KINDS: Readonly<Record<string, PelagoWorkNoticeKind>> = {
  'Delegation REPORTED': 'result',
  'Corrected Report': 'result',
  'Delegation AUTO_CAPTURED': 'result',
  'Delegation FAILED': 'unfinished',
  'Delegation STALLED': 'unfinished',
  'Delegation ESCALATED': 'question'
}

const REMINDER_HEADS: readonly string[] = ['Review Reminder', 'Review Escalation']

/** Pelago's own reminder that a report still waits for a check: whose, what about, and whether it was passed up. */
export type DelegationReviewReminder = { name: string; title: string; passedUp: boolean; report: string }

/** The builders' English sentence comes first, then the report under this line. */
const REPORT_LINE = '\n\nSummary:\n'

export function readDelegationReviewReminder(text: string): DelegationReviewReminder | null {
  const lines = text.split('\n')
  const [head = '', ...rest] = HEADER_RE.exec(lines[0] ?? '')?.[1]?.split(DOT) ?? []
  if (!REMINDER_HEADS.includes(head)) {
    return null
  }
  const words = nextFence(lines, 1)?.text ?? ''
  const at = words.indexOf(REPORT_LINE)
  return {
    name: rest.slice(rest.findIndex((part) => ID_RE.test(part)) + 1).join(DOT),
    title: valueOf(lines, 'Task'),
    passedUp: head === 'Review Escalation',
    report: at === -1 ? '' : wordsOf(words.slice(at + REPORT_LINE.length))
  }
}

/** Drops the title after a name: "Ada (Engineer)" is Ada. */
function originName(part: string | undefined): string[] {
  const label = part?.replace(/^From: /, '').trim()
  if (!label) {
    return []
  }
  return [label.replace(/ \([^()]*\)$/, '')]
}

function valueOf(lines: readonly string[], key: string): string {
  const line = lines.find((entry) => entry.startsWith(`${key}: `))
  return line?.slice(key.length + 2).trim() ?? ''
}

/** The files a report attached, as the builders list them after its words. */
function filesAfter(lines: readonly string[], start: number): string {
  const at = lines.findIndex(
    (line, index) => index >= start && line.trimStart().startsWith('Deliverable Files (')
  )
  const list = at === -1 ? null : readFence(lines, at + 1)
  return (list?.text ?? '')
    .split('\n')
    .flatMap((line) => (line.startsWith('- ') ? [`- \`${line.slice(2)}\``] : []))
    .join('\n')
}

function wordsOf(text: string): string {
  return text === NO_WORDS ? '' : text.replace(/\n\(truncated[^\n]*\)$/, '')
}

function paragraphs(...parts: string[]): string {
  return parts.filter(Boolean).join('\n\n')
}

function titled(lines: readonly string[], titleKey: string): string {
  const title = valueOf(lines, titleKey)
  const fence = nextFence(lines, 1)
  return paragraphs(
    title ? boldLine(title) : '',
    wordsOf(fence?.text ?? ''),
    fence ? filesAfter(lines, fence.next) : ''
  )
}

/** "- **D-1** (Ada \u00b7 submitted): Title", then its fenced words. */
const BATCH_ROW_RE = /^- \*\*D-[^*\n]+\*\* \((.*) \u00b7 ([a-z_-]+)\): (.*)$/

function readBatch(lines: readonly string[]): Omit<PelagoNoticeText, 'kind'> {
  const names: string[] = []
  const parts: string[] = []
  let index = 1
  while (index < lines.length) {
    const row = BATCH_ROW_RE.exec(lines[index]!)
    if (!row) {
      // Someone's fenced words may look like a row; step over them whole.
      index = readFence(lines, index)?.next ?? index + 1
      continue
    }
    const [, who, , title] = row
    const fence = readFence(lines, index + 1)
    const end = lines.findIndex((line, at) => at > (fence?.next ?? index) && BATCH_ROW_RE.test(line))
    const own = lines.slice(0, end === -1 ? lines.length : end)
    if (!names.includes(who!)) {
      names.push(who!)
    }
    parts.push(
      paragraphs(
        boldLine(`${who}${DOT}${title}`),
        wordsOf(fence?.text ?? ''),
        filesAfter(own, fence ? fence.next : index + 1)
      )
    )
    index = fence?.next ?? index + 1
  }
  return { names, text: parts.join('\n\n---\n\n') }
}

function readWake(
  kind: PelagoWorkNoticeKind,
  who: string,
  lines: readonly string[]
): PelagoNoticeText {
  return { kind, names: who ? [who] : [], text: titled(lines, 'Task') }
}

/** Null for a header no builder writes. */
export function readDelegationNotice(text: string): PelagoNoticeText | null {
  const lines = text.split('\n')
  const parts = HEADER_RE.exec(lines[0] ?? '')?.[1]?.split(DOT)
  if (!parts) {
    return null
  }
  const reminder = readDelegationReviewReminder(text)
  if (reminder) {
    return {
      kind: 'question',
      names: reminder.name ? [reminder.name] : [],
      text: paragraphs(reminder.title ? boldLine(reminder.title) : '', reminder.report)
    }
  }
  const [head, ...rest] = parts
  if (head === 'Directive') {
    const fields = lines.slice(0, lines.indexOf(''))
    const criteria = valueOf(fields, 'Acceptance Criteria')
    const words = titled(lines, 'Title')
    return {
      kind: 'assigned',
      names: originName(rest.find((part) => part.startsWith('From: '))),
      text: paragraphs(words, criteria ? `> ${criteria}` : '')
    }
  }
  if (head?.startsWith('Rework Request (')) {
    return {
      kind: 'redo',
      names: originName(rest.find((part) => part.startsWith('From: '))),
      text: nextFence(lines, 1)?.text ?? ''
    }
  }
  if (head === 'Result Check') {
    // Pelago itself sent it back, so it names nobody.
    return { kind: 'update', names: [], text: nextFence(lines, 1)?.text ?? '' }
  }
  if (head?.startsWith('auto-escalation on rework (')) {
    // The note about the stronger model stands above the rework request itself.
    return readDelegationNotice(lines.slice(1).join('\n'))
  }
  if (head?.startsWith('Escalation (')) {
    const from = rest.find((part) => part.startsWith('From: '))?.slice('From: '.length)
    return {
      kind: 'question',
      names: from ? [from] : [],
      text: nextFence(lines, 1)?.text ?? ''
    }
  }
  if (
    head === 'Delegation Question' ||
    head === 'Delegation Answer' ||
    head === 'Issuer Question' ||
    head === 'Assignee Reply'
  ) {
    const from = rest.find((part) => part.startsWith('From: '))?.slice('From: '.length)
    const title = valueOf(lines, 'Task')
    const fence = nextFence(lines, 1)
    const kind: PelagoWorkNoticeKind =
      head === 'Delegation Question' || head === 'Issuer Question' ? 'question' : 'result'
    return {
      kind,
      names: from ? [from] : [],
      text: paragraphs(title ? boldLine(title) : '', wordsOf(fence?.text ?? ''))
    }
  }
  if (
    head === 'Batch Complete' ||
    head === 'Batch Fail-Fast Aborted' ||
    head === 'Batch Interim Review'
  ) {
    return {
      kind: head === 'Batch Fail-Fast Aborted' ? 'unfinished' : 'result',
      ...readBatch(lines)
    }
  }
  if (head === 'Change Answers') {
    return { kind: 'result', ...readBatch(lines) }
  }
  if (head === 'Change Reminder') {
    return { kind: 'unsent', names: [], text: nextFence(lines, 1)?.text ?? '' }
  }
  if (head === 'Change') {
    const title = valueOf(lines, 'Task')
    // The owner's words, when there are any, those of the one who passed them on, then what holds now. What was done
    // again because of it stands in rows further down.
    const words: string[] = []
    const rows = lines.findIndex((line) => BATCH_ROW_RE.test(line))
    let fence = nextFence(lines, 1)
    while (fence && (rows === -1 || fence.next <= rows)) {
      words.push(fence.text)
      fence = nextFence(lines, fence.next)
    }
    return {
      kind: 'change',
      names: originName(rest.find((part) => part.startsWith('From: '))),
      text: paragraphs(title ? boldLine(title) : '', ...words)
    }
  }
  if (head === 'Batch Incomplete') {
    // Only the batch and its count: the sentence below is for the agent, in English.
    const count = rest.find((part) => part.endsWith(' dispatched'))?.replace(/ dispatched$/, '')
    const batch = rest.find((part) => part.startsWith('Batch '))?.slice('Batch '.length)
    return { kind: 'question', names: [], text: [batch, count].filter(Boolean).join(DOT) }
  }
  const who = rest.slice(rest.findIndex((part) => ID_RE.test(part)) + 1).join(DOT)
  if (head === 'Auto-Captured Report') {
    return readWake('result', who.replace(/ ended its turn without explicit report$/, ''), lines)
  }
  if (head === 'Late Batch Recovery') {
    return readWake('result', who.replace(/ recovered with a deliverable$/, ''), lines)
  }
  const kind = WAKE_KINDS[head ?? '']
  return kind ? readWake(kind, who, lines) : null
}
