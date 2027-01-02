// Whether the end of a turn is the end of the work. The host takes the last words of a turn for the result when the
// employee did not report; it must not while the work goes on, and not when these words only ask or announce.
import { BoundedMap } from '../../../shared/collections/bounded-map'
import { fenceQuotedText } from '../../../shared/quoted-text-fence'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import { askedOnce, howToReport, noteAskedOnce } from '../pelago-claims/claims-delegation'
import { callsPelagoTools } from '../ztc-shared/pelago-calls-tools'
import { BOT_ORCA_CLI } from '../bot-preamble'
import { chatGoesOn, knowsOfSendBack } from './pelago-delegation-chat-turn'
import { changeBeforeReport } from './pelago-change-before-report'
import { answersNotRead } from './pelago-delegation-answer-not-read'
import { onlyAsksOrAnnounces } from './pelago-delegation-last-words'
import { resultCheckHeader } from './pelago-delegation-prompts'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor-types'
import type { ReportPelagoDelegationInput } from './pelago-deliverable-checks-flow'

/** What the owner wrote and the employee was asked about already: never twice. */
const askedAfter = new BoundedMap<string, true>({ maxEntries: 1_000 })

/** The owner wrote in this turn, so its last words may answer only that and not the order. The turn this opens holds no
 *  such words, so its end counts again. */
function askForWholeResult(deps: PelagoSupervisorDeps, record: PelagoDelegationRecord, words: string): string {
  return [
    resultCheckHeader(record, deps.listBots().find(({ id }) => id === record.issuerBotId) ?? null),
    'Your owner wrote to you while you worked on this task, and your turn ended with:',
    fenceQuotedText(words.slice(-600)),
    `Nothing was handed in: this may answer only what the owner wrote. The order still stands, with what was added. Whatever of it is not done yet, do it now. Then ${howToReport(deps, record)} with the whole result.`
  ].join('\n')
}

function askForResult(deps: PelagoSupervisorDeps, record: PelagoDelegationRecord, words: string): string {
  const bots = deps.listBots()
  const agent = bots.find(({ id }) => id === record.assigneeBotId)?.agent
  const ask = callsPelagoTools(agent, record.assigneeSessionId)
    ? 'ask it with `delegation_ask`'
    : `ask it with \`${BOT_ORCA_CLI} bot delegation ask --question "..."\``
  return [
    resultCheckHeader(record, bots.find(({ id }) => id === record.issuerBotId) ?? null),
    'Your turn ended, and its last words only ask, say what you are going to do, or write out a step that was not made:',
    fenceQuotedText(words.slice(-600)),
    `They were not taken for the result. If you need an answer first, ${ask} and end your turn. Otherwise do the work now, then ${howToReport(deps, record)} with the result. This is asked only once.`
  ].join('\n')
}

/** True when nothing is handed in for the employee now: the task stays open. */
export async function turnIsNotTheResult(
  deps: PelagoSupervisorDeps,
  record: PelagoDelegationRecord,
  turn: { sessionId: string; turnId?: string; words: string },
  now: number
): Promise<boolean> {
  if (!(await knowsOfSendBack(deps, record, turn.sessionId, turn.turnId))) {
    await keepAsLateReport(deps, record, { summary: turn.words, sessionId: turn.sessionId, autoCaptured: true }, now)
    return true
  }
  if (await chatGoesOn(deps, turn.sessionId, turn.turnId)) {
    return true
  }
  const bot = deps.listBots().find(({ id }) => id === record.assigneeBotId)
  if (!bot || bot.paused || deps.hasSession?.(turn.sessionId) === false) {
    return false
  }
  const added = (await deps.readChatTurn?.(turn.sessionId, turn.turnId))?.added ?? []
  const isAfterAdded = added.some(({ id }) => !askedAfter.has(`${record.delegationId} ${id}`))
  added.forEach(({ id }) => askedAfter.set(`${record.delegationId} ${id}`, true))
  if (!isAfterAdded && (!onlyAsksOrAnnounces(turn.words) || askedOnce(record) || !(await noteAskedOnce(deps, record, now)))) {
    return false
  }
  const ask = isAfterAdded ? askForWholeResult : askForResult
  try {
    await deps.sendToBotSession(bot, turn.sessionId, ask(deps, record, turn.words), {
      taskKind: record.routing?.taskKind ?? 'delegation_general'
    })
    return true
  } catch (error) {
    console.warn('[pelago-org] could not ask an employee for the result', error)
    return false
  }
}

type LateReport = { summary: string; files?: readonly string[]; sessionId: string | null; autoCaptured: boolean }

/** Kept with the round before; it never stands for the task. */
export async function keepAsLateReport(
  deps: PelagoSupervisorDeps,
  record: PelagoDelegationRecord,
  { summary, files = [], sessionId, autoCaptured }: LateReport,
  now: number
): Promise<void> {
  await deps.store().keepLateReport(
    {
      delegationId: record.delegationId,
      revision: record.revisionCount - 1,
      summary,
      resultJson: files.length > 0 ? JSON.stringify({ deliverablePaths: files }) : null,
      sessionId,
      autoCaptured
    },
    now
  )
  deps.notifyChanged()
}

/** The files a report names, before anything was looked at. */
export function filesNamedIn(report: Pick<ReportPelagoDelegationInput, 'deliverablePaths' | 'result'>): string[] {
  const inResult = report.result?.deliverablePaths
  return [...(report.deliverablePaths ?? []), ...(Array.isArray(inResult) ? inResult : [])].filter(
    (path): path is string => typeof path === 'string'
  )
}

/** Throws for a report by a turn that does not know that the task was sent back, or its question answered, meanwhile. */
export async function assertKnowsOfSendBack(
  deps: PelagoSupervisorDeps,
  record: PelagoDelegationRecord,
  report: { summary: string; files: readonly string[]; sessionId: string | undefined },
  now: number
): Promise<void> {
  if (await knowsOfSendBack(deps, record, report.sessionId)) {
    const answers = await answersNotRead(deps, record, report.sessionId)
    if (answers) {
      throw new Error(answers)
    }
    const change = await changeBeforeReport(deps, record, report.sessionId, now)
    if (change) {
      throw new Error(change)
    }
    return
  }
  await keepAsLateReport(deps, record, { ...report, sessionId: report.sessionId ?? null, autoCaptured: false }, now)
  throw new Error(
    `Not handed in: ${record.delegationId} was sent back while you worked on it, and this report answers the round before. It is kept in the task's history as a note. What has to change is the next message in the chat of this task. End this turn now and do it there; do not report again in this turn.`
  )
}
