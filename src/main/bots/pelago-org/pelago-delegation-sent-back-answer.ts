// An employee that got its work back may find that the finding is not right. Then it leaves the work as it is, hands it in
// again with the reason, and its manager reads that as an answer. What the employee says is kept with the report.
import { sentBackAnswerOf, SENT_BACK_ANSWER_KEY, type SentBackAnswer } from '../../../shared/ztc-bots/pelago-delegation-send-back'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import { inlineUntrusted } from '../../../shared/quoted-text-fence'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import { parseDelegationDeliverables } from './pelago-delegation-deliverables'
import { fileHashesFromFacts, parseDeliverableChecksLedger } from './pelago-deliverable-checks-ledger'
import { normalizeDeliverablePathKey, readCurrentFileSha256 } from './pelago-deliverable-file-facts'

const MAX_ANSWER_CHARS = 1_000
const plain = (text: string | null): string => (text ?? '').replace(/\s+/g, ' ').trim()

/** The report that was sent back last. */
const sentBackReport = ({ revisionHistory }: PelagoDelegationRecord) =>
  (revisionHistory ?? []).findLast(({ rejectedAt, isTooLate }) => rejectedAt !== undefined && isTooLate !== true)

async function isUnchanged(
  before: NonNullable<ReturnType<typeof sentBackReport>>,
  named: readonly string[],
  summary: string
): Promise<boolean> {
  const files = parseDelegationDeliverables(before.resultJson).deliverablePaths
  if (files.length === 0) {
    return named.length === 0 && plain(before.summary) === plain(summary)
  }
  const { fileHashes } = fileHashesFromFacts(parseDeliverableChecksLedger(before.resultJson)?.fileFacts ?? [])
  const known = new Set(files.map(normalizeDeliverablePathKey))
  const now = await Promise.all(files.map(readCurrentFileSha256))
  return (
    named.every((path) => known.has(normalizeDeliverablePathKey(path))) &&
    files.every((path, index) => {
      const current = now[index]!
      return current.ok && current.sha256 === fileHashes[normalizeDeliverablePathKey(path)]
    })
  )
}

/** The report with its answer, for work that was sent back. Whoever only answers need not name the files again. */
export async function withSentBackAnswer(
  record: PelagoDelegationRecord,
  payload: Record<string, unknown> | undefined,
  report: { summary: string; note: string | undefined; paths: readonly string[] | undefined; secrets: readonly string[] }
): Promise<Record<string, unknown> | undefined> {
  const before = sentBackReport(record)
  if (!before || record.revisionCount === 0) {
    return payload
  }
  if (record.status === 'submitted') {
    // A correction of the report that brought the answer does not take it back.
    const answered = sentBackAnswerOf(record.resultJson)
    return answered ? { ...payload, [SENT_BACK_ANSWER_KEY]: answered } : payload
  }
  const note = plain(scrubDirectToolText(report.note ?? '', report.secrets)).slice(0, MAX_ANSWER_CHARS)
  if (!note) {
    return payload
  }
  const named = [...parseDelegationDeliverables(payload ? JSON.stringify(payload) : null).deliverablePaths, ...(report.paths ?? [])]
  const answer: SentBackAnswer = { note, leftAsItWas: await isUnchanged(before, named, report.summary) }
  const files = parseDelegationDeliverables(before.resultJson).deliverablePaths
  return {
    ...payload,
    ...(answer.leftAsItWas && named.length === 0 && files.length > 0 ? { deliverablePaths: files } : {}),
    [SENT_BACK_ANSWER_KEY]: answer
  }
}

/** What the employee hears of it. */
export function answerReceipt(resultJson: string | null): Pick<PelagoDelegationRecord, 'reportReceipt'> {
  return sentBackAnswerOf(resultJson)?.leftAsItWas
    ? {
        reportReceipt: {
          outcome: 'answered',
          message: 'Handed in as it was, with your answer to what was sent back. It does not count as a failed revision. Whoever sent it back decides now.'
        }
      }
    : {}
}

/** For the manager, above everything else about the report. */
export function sentBackAnswerLines(resultJson: string | null, indent = ''): string[] {
  const answer = sentBackAnswerOf(resultJson)
  if (!answer) {
    return []
  }
  const words = `"${inlineUntrusted(answer.note, MAX_ANSWER_CHARS)}"`
  return [
    answer.leftAsItWas
      ? `${indent}Note: The work is as it was. Its maker checked what you sent back, finds it not right and says why: ${words} Look at that first. If it holds, accept; if not, send it back with what shows it.`
      : `${indent}Note: Its maker says to what you sent back: ${words}`
  ]
}

/** What the employee reads below the words of its manager. The owner's words are not weighed like this. */
export function checkFindingLine(manager: string, usesNativeTools: boolean): string {
  const where = usesNativeTools ? '`correction_note`' : '`--correction`'
  return `Look first whether this is right. Where it is, change that and leave the rest alone. Where it is not, do not change right work: report again as it is and give the reason in ${where}. ${inlineUntrusted(manager)} reads it as your answer, and it does not count as a failed revision.`
}
