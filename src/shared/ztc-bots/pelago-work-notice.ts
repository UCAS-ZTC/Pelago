// Messages Pelago itself writes into an employee's chat (a report from below, a task from above, a pipeline
// step, a rule that fired). The agent reads the whole text; a person sees who it is from and what it says,
// never as something they typed. Display only: whom a turn acts for is read from the journal, not from here.
import type { AgentMessageSender } from '../agent-session/journal/agent-session-message-source'
import { agentMessagePreviewLine } from '../agent-session/view/messages/agent-message-preview-line'
import type { AgentJournalMessageItem } from '../agent-session/journal/agent-session-journal-types'
import type { NativeChatBlock } from '../native-chat/native-chat-types'
import { inlineUntrusted } from '../quoted-text-fence'
import { currentShippedRuleText } from '../ztc-events/pelago-shipped-rule-words'
import { DUTY_CALL_SOURCE, readDutyNotice } from '../ztc-events/pelago-duty-message'
import { eventOutcomeText } from '../ztc-events/ztc-event-result-words'
import {
  isSuperiorDelegationPrompt,
  PELAGO_OWNER_ORIGIN_LABEL
} from '../orchestration/workers/dispatched-worker-attention'
import { readApprovalNotice } from './pelago-approval-notice-text'
import { readDelegationNotice } from './pelago-delegation-notice-text'
import { nextFence, type PelagoNoticeText, quotedCode, readFence } from './pelago-notice-text'
import {
  MODEL_SUBRUN_UPDATE_SOURCE,
  readModelSubrunNotice
} from './pelago-subrun-notice-text'
import { withoutOutsideMark } from './pelago-outside-words'
import { readToolResultNotice, TOOL_RESULT_SOURCE } from './pelago-tool-result-notice-text'

export { MODEL_SUBRUN_UPDATE_SOURCE }

/** What the host writes as `memorySource` on these messages; no client can send one. */
export const DELEGATION_UPDATE_SOURCE = 'Delegation update'
export const DELEGATION_DISPATCH_SOURCE = 'Delegation dispatch'
export const PR_CHECK_FIX_SOURCE = 'PR CI auto-fix'
export const APPROVAL_REQUEST_SOURCE = 'Approval request'
/** A rule of the company's own called the employee. Versions before this one sent it as a connector's message. */
export const EVENT_RULE_SOURCE = 'Event rule'
export const AUTOMATION_OUTCOME_FOLLOWUP_SOURCE = 'Automation outcome check'
const PIPELINE_SOURCE_RE = /^SOP Pipeline "(.*)"$/

export const pipelineStepSource = (pipelineName: string): string =>
  `SOP Pipeline "${pipelineName}"`

/** result: work came back; unfinished: it failed or stopped; question: it needs a decision; redo: sent back
 *  for another try; assigned: new work; step: a pipeline's step; check: code checks failed; event: a rule
 *  fired; update: a delegation message this build cannot read further; approval: an employee's request for
 *  its manager to answer; change: something changed on the order; unsent: what the owner said has not gone on to those
 *  at work on it. */
export type PelagoWorkNoticeKind =
  | 'result'
  | 'unfinished'
  | 'question'
  | 'redo'
  | 'assigned'
  | 'step'
  | 'check'
  | 'event'
  | 'update'
  | 'approval'
  | 'change'
  | 'unsent'

/** The heading a row of that kind takes. */
export type PelagoWorkHeading = `work-${PelagoWorkNoticeKind}`

export type PelagoWorkNoticeOrigin =
  | 'delegation'
  | 'pipeline'
  | 'check'
  | 'event'
  | 'approval'
  | 'outcome'
  | 'subrun'
  | 'tool'
  | 'duty'

/** What the view keeps on a message's source; its words are read from the message's own text. */
export type PelagoWorkNoticeMark = Readonly<{
  kind: PelagoWorkNoticeKind
  origin: PelagoWorkNoticeOrigin
}>

const SENDER_ADDRESS_PREFIX = 'pelago-work:'

/** Such a sender names an employee, a pipeline or a rule; its address opens no chat. */
export function isPelagoWorkSenderAddress(address: string): boolean {
  return address.startsWith(SENDER_ADDRESS_PREFIX)
}

type NoticeBody = Pick<
  AgentJournalMessageItem,
  'blocks' | 'from' | 'memorySource' | 'automationRun' | 'origin' | 'asker'
>

/** Which part of Pelago wrote a message, by its marks alone; null for everyone else's. */
export function pelagoWorkOrigin(body: NoticeBody): PelagoWorkNoticeOrigin | null {
  const memorySource =
    body.memorySource === undefined ? undefined : withoutOutsideMark(body.memorySource)
  if (body.from !== undefined || body.automationRun !== undefined) {
    return null
  }
  if (memorySource === undefined) {
    // A rule's wake names no person who asked; a connector's message from someone does.
    return body.origin === 'connector' && body.asker === undefined ? 'event' : null
  }
  if (memorySource === DELEGATION_UPDATE_SOURCE || memorySource === DELEGATION_DISPATCH_SOURCE) {
    return 'delegation'
  }
  if (memorySource === PR_CHECK_FIX_SOURCE) {
    return 'check'
  }
  if (memorySource === APPROVAL_REQUEST_SOURCE) {
    return 'approval'
  }
  if (memorySource === AUTOMATION_OUTCOME_FOLLOWUP_SOURCE) {
    return 'outcome'
  }
  if (memorySource === MODEL_SUBRUN_UPDATE_SOURCE) {
    return 'subrun'
  }
  if (memorySource === TOOL_RESULT_SOURCE) {
    return 'tool'
  }
  if (memorySource === EVENT_RULE_SOURCE) {
    return 'event'
  }
  if (memorySource === DUTY_CALL_SOURCE) {
    return 'duty'
  }
  return PIPELINE_SOURCE_RE.test(memorySource) ? 'pipeline' : null
}

const EVENT_HEADER_RE = /^\[Event: ([^\]\n]*) \u00b7 rule: ([^\]\n]*) \u00b7 correlation: [^\]\n]*\]$/m
const PIPELINE_ESCALATION_RE = /^\[SOP Pipeline Escalation\] "(.*)" \(run [^)\n]*\)\n/

function readEventNotice(text: string): PelagoNoticeText | null {
  const escalation = PIPELINE_ESCALATION_RE.exec(text)
  if (escalation) {
    return { kind: 'question', names: [escalation[1]!], text: text.slice(escalation[0].length) }
  }
  // The rule's own instruction comes first; the raw event after it is for the agent.
  const header = EVENT_HEADER_RE.exec(text)
  return header
    ? {
        kind: 'event',
        names: [currentShippedRuleText(header[2]!)],
        text: eventRequestWords(
          text.slice(0, header.index).trim(),
          header[1]!,
          text.slice(header.index + header[0].length + 1)
        )
      }
    : null
}

/** Rules of older versions quoted the event's code and its whole result as JSON inside their request; a
 *  person reads what the result says. */
function eventRequestWords(request: string, type: string, data: string): string {
  const words = request.replace(`\uff08${type}\uff09`, '').replace(` (${type})`, '')
  if (!words.includes('{"')) {
    return words
  }
  try {
    const { payload = {}, result = {} } = JSON.parse(nextFence(data.split('\n'), 0)?.text ?? '')
    const quoted = inlineUntrusted(JSON.stringify(result))
    return words.replace(quoted, () => eventOutcomeText({ payload, result }, 'en') || '\u2026')
  } catch {
    // A shortened message has no whole result to read.
    return words
  }
}

const CHECK_HEADER_RE = /^CI checks failed on PR #(\d+) \((\S+)\)/

function readCheckNotice(text: string): PelagoNoticeText | null {
  const header = CHECK_HEADER_RE.exec(text)
  if (!header) {
    return null
  }
  const lines = text.split('\n')
  const fence = readFence(
    lines,
    lines.findIndex((line) => /^<{3,}$/.test(line))
  )
  const checks = [...(fence?.text ?? '').matchAll(/^Check: (.+?)(?: \(run [^)]*\))?(?: \[[^\]]*\])?$/gm)]
  return {
    kind: 'check',
    names: [`PR #${header[1]}`],
    text: [checks.map((check) => check[1]).join(', '), header[2]!, fence ? quotedCode(fence.text) : '']
      .filter(Boolean)
      .join('\n\n')
  }
}

function readNotice(text: string, origin: PelagoWorkNoticeOrigin): PelagoNoticeText | null {
  switch (origin) {
    case 'delegation':
      return readDelegationNotice(text)
    case 'event':
      return readEventNotice(text)
    case 'check':
      return readCheckNotice(text)
    case 'approval':
      return readApprovalNotice(text)
    case 'outcome':
      return { kind: 'update', names: [], text }
    case 'subrun':
      return readModelSubrunNotice(text)
    case 'tool':
      return readToolResultNotice(text)
    case 'duty':
      return readDutyNotice(text)
    case 'pipeline':
      return null
  }
}

function textOf(blocks: readonly NativeChatBlock[]): string {
  return blocks.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('\n')
}

// One read per message and origin: the transcript asks for the same message on every redraw.
const notices = new WeakMap<
  readonly NativeChatBlock[],
  { origin: PelagoWorkNoticeOrigin; notice: PelagoNoticeText | null }
>()

function noticeOf(
  blocks: readonly NativeChatBlock[],
  origin: PelagoWorkNoticeOrigin
): PelagoNoticeText | null {
  const cached = notices.get(blocks)
  if (cached?.origin === origin) {
    return cached.notice
  }
  const notice = readNotice(textOf(blocks), origin)
  notices.set(blocks, { origin, notice })
  return notice
}

function senderOf(name: string, index: number, employee: boolean): AgentMessageSender {
  return {
    party: {
      address: `${SENDER_ADDRESS_PREFIX}${index}`,
      terminalHandle: null,
      orcaSessionId: null
    },
    name,
    ...(employee ? { bot: true as const } : {})
  }
}

/** Who a message Pelago wrote is from and what kind it is; undefined for everyone else's messages. A
 *  delegation message in an unknown form is still Pelago's, so it is never drawn as the person's. */
export function pelagoWorkNotice(
  body: NoticeBody
): { mark: PelagoWorkNoticeMark; senders: readonly AgentMessageSender[] } | undefined {
  const origin = pelagoWorkOrigin(body)
  if (!origin) {
    return undefined
  }
  if (origin === 'pipeline') {
    const name = PIPELINE_SOURCE_RE.exec(body.memorySource ?? '')?.[1] ?? ''
    return { mark: { kind: 'step', origin }, senders: name ? [senderOf(name, 0, false)] : [] }
  }
  const notice = noticeOf(body.blocks, origin)
  if (!notice) {
    return origin === 'event'
      ? undefined
      : {
          mark: {
            kind: origin === 'delegation' || origin === 'subrun' || origin === 'outcome' || origin === 'tool' || origin === 'duty' ? 'update' : origin,
            origin
          },
          senders: []
        }
  }
  return {
    mark: { kind: notice.kind, origin },
    // The owner is the reader, so the row says "you" rather than a name.
    senders: notice.names
      .filter((name) => name !== PELAGO_OWNER_ORIGIN_LABEL)
      .map((name, index) => senderOf(name, index, origin === 'delegation' || origin === 'approval' || origin === 'duty'))
  }
}

/** What a person reads when they open the message: its own words, without the agent's instructions.
 *  Undefined when they are the whole text. */
export function pelagoWorkNoticeText(
  blocks: readonly NativeChatBlock[],
  mark: PelagoWorkNoticeMark
): string | undefined {
  return noticeOf(blocks, mark.origin)?.text
}

const NO_REPORT_KINDS: ReadonlySet<PelagoWorkNoticeKind> = new Set(['assigned', 'redo', 'approval', 'unsent'])

/** A report, a failure or a fired rule as one line for lists: whom it is from, then its first words.
 *  Null for a task, a rework or a request between employees, and for everyone else's messages. */
export function pelagoWorkReportLine(body: NoticeBody): string | null {
  const work = pelagoWorkNotice(body)
  if (!work || NO_REPORT_KINDS.has(work.mark.kind) || work.mark.origin === 'outcome') {
    return null
  }
  const raw = textOf(body.blocks)
  // Keep the raw `[Pelago ...]` header in `latestPrompt` when attention must treat the turn as internal.
  if (isSuperiorDelegationPrompt(raw)) {
    return null
  }
  const words = pelagoWorkNoticeText(body.blocks, work.mark) ?? raw
  const line = agentMessagePreviewLine(words).line
  const names = work.senders.flatMap((sender) => sender.name ?? []).join(', ')
  return [names, line].filter(Boolean).join(': ')
}
