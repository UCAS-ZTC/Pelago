// A handed-out task whose result does not fit the record goes back to the employee once, before anybody else sees it. If it
// still does not fit, it goes up with a mark. Two short calls in `pelago-delegation-turn-hook.ts` use this.
import { fenceQuotedText } from '../../../shared/quoted-text-fence'
import {
  CLAIMS_ASKED_KEY,
  CLAIMS_MARK_KEY,
  parseClaimsMark,
  type PelagoClaimsMark
} from '../../../shared/ztc-bots/pelago-claims-mark'
import type {
  PelagoDelegationRecord,
  PelagoDelegationStatus
} from '../../../shared/ztc-bots/pelago-delegation-contract'
import { isBotAgent, type Bot, type BotAgent } from '../../../shared/bot-types'
import { BOT_ORCA_CLI } from '../bot-preamble'
import {
  mergeDelegationResultJson,
  parseDelegationResultObject
} from '../pelago-org/pelago-delegation-deliverables'
import { parseDeliverableChecksLedger } from '../pelago-org/pelago-deliverable-checks-ledger'
import { resultCheckHeader } from '../pelago-org/pelago-delegation-prompts'
import type { PelagoSupervisorDeps } from '../pelago-org/pelago-delegation-supervisor-types'
import { RECOVERABLE_DELEGATION_STATUSES } from '../pelago-org/pelago-delegation-wake'
import { callsPelagoTools } from '../ztc-shared/pelago-calls-tools'
import { compareWithRecord, factLines, whatNow, type ClaimsFound } from './claims-compare'
import { filesThatDoNotFit } from './claims-files-fit'

type Asked = {
  /** Of which try of the task; another try is asked anew. */
  revision: number
  /** The result as it was, should the second turn not come to an end. */
  report?: string
}

function askedOf(record: PelagoDelegationRecord): Asked | null {
  const asked = parseDelegationResultObject(record.resultJson)[CLAIMS_ASKED_KEY]
  if (typeof asked !== 'object' || asked === null || !('revision' in asked) || asked.revision !== record.revisionCount) {
    return null
  }
  return {
    revision: record.revisionCount,
    ...('report' in asked && typeof asked.report === 'string' ? { report: asked.report } : {})
  }
}

/** The result that was sent back, when the turn meant to look at it again failed: nothing is lost by asking. */
export const reportKeptWhileAsked = (record: PelagoDelegationRecord): string | null => askedOf(record)?.report ?? null

const agentOf = (record: PelagoDelegationRecord, bot: Bot): BotAgent => {
  const routed = record.routing?.agent
  return routed && isBotAgent(routed) ? routed : bot.agent
}

/** What does not fit the record, and the files that do not fit the order. */
async function findingOf(
  deps: PelagoSupervisorDeps,
  record: PelagoDelegationRecord,
  handIn: HandIn
): Promise<ClaimsFound | null> {
  const found = await claimsFindingOf(deps, record, handIn)
  const unfit = filesThatDoNotFit(record, parseDeliverableChecksLedger(handIn.resultJson)?.fileFacts ?? [])
  const mark = parseClaimsMark({ ...found?.mark, unfit })
  return mark ? { asked: parseClaimsMark({ ...found?.asked, unfit }), mark } : null
}

async function claimsFindingOf(
  deps: PelagoSupervisorDeps,
  record: PelagoDelegationRecord,
  handIn: HandIn
): Promise<ClaimsFound | null> {
  const bots = deps.listBots()
  const bot = bots.find(({ id }) => id === record.assigneeBotId)
  if (!deps.readWorkRecord || !bot) {
    return null
  }
  const sessionIds = [record.assigneeSessionId, ...(record.revisionHistory ?? []).map(({ sessionId }) => sessionId)]
  return compareWithRecord(
    {
      bot,
      agent: agentOf(record, bot),
      bots,
      departments: deps.listDepartments ? await deps.listDepartments().catch(() => []) : [],
      botsRoot: deps.botsRoot,
      report: handIn.report,
      order: [record.title, record.body, record.acceptanceCriteria ?? ''].join('\n'),
      sessionIds: [...new Set(sessionIds.flatMap((id) => id ?? []))],
      since: record.createdAt,
      isHandingIn: handIn.isMidTurn,
      elsewhere: handIn.hasBranch
    },
    { readWorkRecord: deps.readWorkRecord, toolsNotThere: deps.toolsNotThere }
  )
}

type HandIn = {
  report: string
  /** What goes with it, with the facts about its files. */
  resultJson: string | null
  /** The employee hands it in itself, within its turn; else its turn has ended. */
  isMidTurn: boolean
  /** Its work lies in a branch of its own. */
  hasBranch: boolean
  /** Its earlier result is with the superior already: nothing is sent back then. */
  isCorrection: boolean
  now: number
}

export function howToReport(deps: PelagoSupervisorDeps, record: PelagoDelegationRecord): string {
  const agent = deps.listBots().find(({ id }) => id === record.assigneeBotId)?.agent
  return agent && callsPelagoTools(agent, record.assigneeSessionId)
    ? `call \`delegation_report\` with \`delegation_id: "${record.delegationId}"\``
    : `run \`${BOT_ORCA_CLI} bot report --delegation ${record.delegationId} --summary "..."\``
}

/** Whether this try of the task was sent back to the employee already, for whatever reason. */
export const askedOnce = (record: PelagoDelegationRecord): boolean => askedOf(record) !== null

/** Written before the employee is asked, so that it never happens twice. Null when the task moved on meanwhile. */
export function noteAskedOnce(
  deps: PelagoSupervisorDeps,
  record: PelagoDelegationRecord,
  now: number
): Promise<PelagoDelegationRecord | null> {
  const asked: Asked = { revision: record.revisionCount }
  return deps.store().updateDelegation(
    record.delegationId,
    { resultJson: mergeDelegationResultJson(record.resultJson, { [CLAIMS_ASKED_KEY]: asked }), lastActivityAt: now },
    now,
    RECOVERABLE_DELEGATION_STATUSES
  )
}

function askedAgain(record: PelagoDelegationRecord, deps: PelagoSupervisorDeps, asked: PelagoClaimsMark): string {
  return [
    resultCheckHeader(record, deps.listBots().find(({ id }) => id === record.issuerBotId) ?? null),
    'Before your result goes on, Pelago compared it with its record of this task and with the order:',
    fenceQuotedText(factLines(asked)),
    `${whatNow(asked)} Then ${howToReport(deps, record)} with the whole result. This is asked only once.`
  ].join('\n')
}

/** The employee hands it in itself: throws once, so that its own call says what does not fit. */
export async function withClaimsOfReport(
  deps: PelagoSupervisorDeps,
  record: PelagoDelegationRecord,
  payload: Record<string, unknown> | undefined,
  { isByEmployee, ...handIn }: Omit<HandIn, 'isMidTurn' | 'resultJson'> & { isByEmployee: boolean },
  statuses: readonly PelagoDelegationStatus[]
): Promise<Record<string, unknown> | undefined> {
  // The owner's own word on a task is not compared with anything.
  const { mark } = isByEmployee
    ? await checkHandedInClaims(deps, record, { ...handIn, resultJson: payload ? JSON.stringify(payload) : null, isMidTurn: true }, statuses)
    : { mark: null }
  return mark ? { ...payload, [CLAIMS_MARK_KEY]: mark } : payload
}

/** Its turn ended and the host takes its answer: with `wasSentBack` the employee looks at it again and the task goes on. */
export async function claimsOfEndedTurn(
  deps: PelagoSupervisorDeps,
  record: PelagoDelegationRecord,
  resultJson: string | null,
  handIn: Omit<HandIn, 'isMidTurn' | 'isCorrection' | 'resultJson'>,
  statuses: readonly PelagoDelegationStatus[]
): Promise<{ resultJson: string | null; wasSentBack: boolean }> {
  const { mark, wasSentBack } = await checkHandedInClaims(
    deps, record, { ...handIn, resultJson, isMidTurn: false, isCorrection: false }, statuses
  )
  return { resultJson: mark ? mergeDelegationResultJson(resultJson, { [CLAIMS_MARK_KEY]: mark }) : resultJson, wasSentBack }
}

/**
 * `mark` belongs into the result. With `wasSentBack` the employee looks at it again and the task goes on. Within the
 * employee's own turn it throws instead: the answer of its call says what does not fit.
 */
async function checkHandedInClaims(
  deps: PelagoSupervisorDeps,
  record: PelagoDelegationRecord,
  handIn: HandIn,
  statuses: readonly PelagoDelegationStatus[]
): Promise<{ mark: PelagoClaimsMark | null; wasSentBack: boolean }> {
  const finding = await findingOf(deps, record, handIn)
  if (!finding) {
    return { mark: null, wasSentBack: false }
  }
  const marked = { mark: finding.mark, wasSentBack: false }
  const { now, isMidTurn, isCorrection } = handIn
  const bot = deps.listBots().find(({ id }) => id === record.assigneeBotId)
  const sessionId = record.assigneeSessionId
  const isLate = now > record.createdAt + record.timeoutMs + (record.waitingPausedMs ?? 0)
  const canAnswer = isMidTurn || (sessionId !== null && deps.hasSession?.(sessionId) !== false)
  if (!finding.asked || askedOf(record) || isCorrection || isLate || !bot || bot.paused || !canAnswer) {
    return marked
  }
  const asked: Asked = { revision: record.revisionCount, ...(isMidTurn ? {} : { report: handIn.report }) }
  // Written first: whatever happens next, it is never asked twice.
  const noted = await deps.store().updateDelegation(
    record.delegationId,
    { resultJson: mergeDelegationResultJson(record.resultJson, { [CLAIMS_ASKED_KEY]: asked }), lastActivityAt: now },
    now,
    statuses
  )
  if (!noted) {
    return marked
  }
  if (isMidTurn) {
    throw new Error(
      `Not handed in yet. Pelago compared your report with its record of this task and with the order:\n${factLines(finding.asked)}\n${whatNow(finding.asked)} Then hand it in again; this is asked only once.`
    )
  }
  try {
    const answeredIn = await deps.sendToBotSession(bot, sessionId, askedAgain(record, deps, finding.asked), {
      taskKind: record.routing?.taskKind ?? 'delegation_general'
    })
    if (answeredIn && answeredIn !== sessionId) {
      await deps.store().updateDelegation(record.delegationId, { assigneeSessionId: answeredIn }, now, statuses)
    }
    return { mark: null, wasSentBack: true }
  } catch (error) {
    console.warn('[pelago-claims] could not ask the employee to look again', error)
    return marked
  }
}
