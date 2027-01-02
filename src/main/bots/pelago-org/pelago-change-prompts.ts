// What an employee reads when something changes on an order: at work on it, or after handing in; and what whoever gave out
// the parts reads once all have answered.
import type { BotAgent } from '../../../shared/bot-types'
import { PELAGO_OWNER_ORIGIN_LABEL } from '../../../shared/orchestration/workers/dispatched-worker-attention'
import { fenceQuotedText, inlineUntrusted } from '../../../shared/quoted-text-fence'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import { BOT_ORCA_CLI } from '../bot-preamble'
import { callsPelagoTools } from '../ztc-shared/pelago-calls-tools'
import type { Agreement, PartVersion } from './pelago-agreement-queries'
import { formatDelegationDeliverableRefLines } from './pelago-delegation-batch-complete-prompt'
import { acceptVersionWords } from './pelago-delegation-correction-prompts'
import {
  DELEGATION_BATCH_INLINE_SUMMARY_CHARS,
  parseDelegationDeliverables
} from './pelago-delegation-deliverables'
import { agreementLines, orderNoteLines } from './pelago-delegation-order'
import type { OrderNote } from './pelago-order-note-queries'

type NameOf = (botId: string) => string
/** A part, what is kept of it, and the chat it was asked in. */
export type CheckedPart = { task: PelagoDelegationRecord; part: PartVersion }

/** Stands in the heading, so the chat record shows whether a turn has read it. */
export const versionMark = (version: number): string => `\u00b7 Version ${version} \u00b7`

export function changeHeader(taskId: string, from: string, version?: number): string {
  return `[Pelago Change \u00b7 Internal \u00b7 ${taskId} ${version === undefined ? '\u00b7' : versionMark(version)} From: ${inlineUntrusted(from)}]`
}

/** What changed, and what holds now when that was written down with it. */
export function changeLines(change: OrderNote | null, agreement: Agreement | null, nameOf: NameOf): string[] {
  return [
    ...(change ? orderNoteLines(change, nameOf, PELAGO_OWNER_ORIGIN_LABEL) : []),
    ...(agreement?.text && agreement.writtenAt === change?.createdAt ? ['', ...agreementLines(agreement, nameOf)] : [])
  ]
}

const reportAgain = (taskId: string, usesTools: boolean): string =>
  usesTools
    ? `\`delegation_report\` (\`delegation_id: "${taskId}"\`)`
    : `\`${BOT_ORCA_CLI} bot report --delegation ${taskId} --summary "..."\``

/** To whoever handed in before the change. Their closing words are the answer, so it takes no call to say "not touched". */
export function changeCheckPrompt(input: {
  task: PelagoDelegationRecord
  agent: BotAgent
  sessionId: string
  agreement: Agreement
  /** Parts this one builds on, which were looked at before it. */
  inputs: readonly CheckedPart[]
  nameOf: NameOf
}): string {
  const { task, agreement, nameOf } = input
  const from = nameOf(agreement.change?.fromBotId ?? agreement.fromBotId)
  const again = input.inputs.filter(({ part }) => part.isCorrected)
  return [
    changeHeader(task.delegationId, from, agreement.version),
    `Task: ${inlineUntrusted(task.title)}`,
    '',
    ...changeLines(agreement.change, agreement, nameOf),
    ...(again.length > 0 ? ['', 'Done again because of it, and your part builds on it:', ...again.flatMap((one) => resultLines(one, 'corrected', nameOf))] : []),
    '',
    `You handed this part in before the change. Does the change touch it? Then put it right and hand it in again, whole, with ${reportAgain(task.delegationId, callsPelagoTools(input.agent, input.sessionId))}. If not, end your turn with one sentence saying why it still holds; that sentence goes to ${inlineUntrusted(nameOf(task.issuerBotId ?? agreement.fromBotId))}.`
  ].join('\n')
}

/** The rows read like those of a finished batch, so the chat shows them the same way. */
function resultLines({ task }: CheckedPart, tag: string, nameOf: NameOf): string[] {
  const words = task.summary ?? '(no summary)'
  const full = parseDelegationDeliverables(task.resultJson).fullReportPath
  const isLong = words.length > DELEGATION_BATCH_INLINE_SUMMARY_CHARS && full !== null
  return [
    rowHead(task, tag, nameOf),
    fenceQuotedText(isLong ? `${words.slice(0, DELEGATION_BATCH_INLINE_SUMMARY_CHARS)}\u2026\n(truncated \u2014 full report saved at ${full})` : words),
    ...formatDelegationDeliverableRefLines(task, '  ', undefined, false)
  ]
}

const rowHead = (task: PelagoDelegationRecord, tag: string, nameOf: NameOf): string =>
  `- **${task.delegationId}** (${inlineUntrusted(nameOf(task.assigneeBotId))} \u00b7 ${tag}): ${inlineUntrusted(task.title)}`

/** What became of each part, without the report whoever reads it has already. */
export function answerLines(parts: readonly CheckedPart[], nameOf: NameOf, usesTools: boolean): string[] {
  return parts.flatMap((one) => {
    const { task, part } = one
    if (part.isCorrected) {
      const how = acceptVersionWords(task, usesTools)
      return [...resultLines(one, 'corrected', nameOf), ...(how ? [`  ${how}`] : [])]
    }
    const report = part.isUnseen ? resultLines(one, 'submitted', nameOf) : [rowHead(task, part.check === 'answered' ? 'still-holds' : 'not-confirmed', nameOf)]
    return [
      ...report,
      ...(part.answer ? [fenceQuotedText(part.answer)] : []),
      ...(part.check === 'answered' ? [] : ['  Not confirmed: made before the change, and nobody said whether it still holds.'])
    ]
  })
}

/** Beside the closing message of a batch, which shows the reports themselves. */
export function sinceChangeLines(parts: readonly CheckedPart[]): string[] {
  return parts.flatMap(({ task: { delegationId }, part }) => {
    const { isCorrected, check, answer } = part
    return isCorrected
      ? ['', `${delegationId} was handed in again because of the change.`]
      : [
          '',
          check === 'answered'
            ? `${delegationId} was made before the change. Its maker says why it still holds:`
            : `${delegationId} was made before the change, and nobody confirmed that it still holds. See for yourself, or say so when you pass the result on.`,
          ...(answer ? [fenceQuotedText(answer)] : [])
        ]
  })
}

/** One message with all answers, to whoever gave out the parts. */
export function changeAnswersPrompt(input: {
  parts: readonly CheckedPart[]
  version: number
  nameOf: NameOf
  usesTools: boolean
  hasSuperior: boolean
}): string {
  const { parts, version, nameOf, usesTools } = input
  const names = [...new Set(parts.map(({ task }) => inlineUntrusted(nameOf(task.assigneeBotId))))].join(', ')
  const isOpen = parts.some(({ part }) => !part.isCorrected && part.check !== 'answered')
  const judge = usesTools
    ? '`delegation_action`'
    : `\`${BOT_ORCA_CLI} bot delegation accept|reject --id <D-xxx>\``
  return [
    `[Pelago Change Answers${input.hasSuperior ? ' \u00b7 Internal' : ''} \u00b7 ${parts[0]!.task.parentDelegationId ?? parts[0]!.task.delegationId} ${versionMark(version)} From: ${names}]`,
    'What those who had handed in before the change say of their parts now:',
    ...answerLines(parts, nameOf, usesTools),
    '',
    [
      ...(parts.some(({ task }) => task.status === 'submitted') ? [`Judge what is handed in with ${judge}.`] : []),
      ...(isOpen ? ['See for yourself whether the unconfirmed ones still hold, or say so when you pass the result on.'] : []),
      'Then go on with your own work from here.'
    ].join(' ')
  ].join('\n')
}
