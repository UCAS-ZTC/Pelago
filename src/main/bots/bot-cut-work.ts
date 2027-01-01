// The one rule for work the end of the app cut off: what was stopped or is done is never offered and never taken up again
// by Pelago, whoever asks: the list of work to resume, the start of the app, a usage limit that is over, an update.
// Told from the company's records, so it also holds for what an older version left behind. A person who writes in such a
// chat afterwards gives a new order, and that one counts.
import {
  AUTOMATION_RUN_CANCELLED_ERROR,
  type AutomationRun
} from '../../shared/automations/history/automation-run'
import { AUTOMATION_RUN_FAILURE_COPY } from '../../shared/automations/history/automation-run-failure-copy'
import type { AgentJournalRenderItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import { botOfHomeWorkspace } from '../../shared/bots/bot-homes'
import {
  AUTOMATION_OUTCOME_FOLLOWUP_SOURCE,
  DELEGATION_DISPATCH_SOURCE
} from '../../shared/ztc-bots/pelago-work-notice'
import {
  beganByItself,
  isPelagosWordToGoOn
} from '../automations/emergency-stop/automation-run-chat-turns'
import { isRuntimeEmergencyStopped } from '../automations/emergency-stop/automation-emergency-stop-gate'
import { isAutomaticSessionOrigin } from '../automations/emergency-stop/automation-emergency-stop-session-origin'
import { journalSqlReads } from '../native-chat/agent-session-journal/journal-sql-reads'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { stopStructuredSessionAsHost } from '../native-chat/agent-session-wire/host/structured-agent-session-host-stop'
import type { StructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-host'
import type {
  CutWork,
  CutWorkState
} from '../native-chat/agent-session-wire/recovery/structured-agent-session-cut-work'
import { isProtectedLimitFailure } from '../persistence/scheduling-automations/automation-run-update-guard'
import { hearsOfCutCommand } from '../pelago-tools/entrance/tool-entrance-runtime'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { mailNoticeMessageIds } from './bot-handed-work-restart-resume'
import { readInterruptedTurnFromJournal } from './bot-handed-work-restart-runtime'
import { continuable } from './bot-look-around-state'
import { getSubrunRecord } from './pelago-model-routing/pelago-model-subrun-registry'
import { isSharedEmployeeChat, stopTaskChat } from './pelago-org/pelago-matter-chat-stop'
import { expandSessionLineageIds } from './pelago-org/pelago-session-lineage-ids'

type Message = Extract<AgentJournalRenderItem['body'], { kind: 'message' }>
type Said = { body: Message; at: number }
/** `hasPlainOrder`: the order it was opened with carries no mark of Pelago's, so it reads like a person's. */
type JobEnd = { at: number; isStopped: boolean; hasPlainOrder?: true }
type Job = JobEnd | 'goes-on' | null

/** How far back the order is looked for that a continued turn goes on with. */
const TURNS_LOOKED_AT = 20

class UnreadableRecord extends Error {}

const OVER_TASKS: ReadonlySet<string> = new Set(['submitted', 'accepted', 'failed', 'canceled'])

async function taskOf(
  runtime: OrcaRuntimeService,
  ids: readonly string[],
  cutAt = 0
): Promise<Job> {
  const found = await Promise.all(ids.map((id) => runtime.pelagoOrg.findLatestDelegationForSession(id)))
  if (found.some(({ kind }) => kind === 'unreadable')) {
    throw new UnreadableRecord('tasks')
  }
  const tasks = found.flatMap((entry) => (entry.kind === 'found' ? [entry.record] : []))
  const latest = tasks.sort((a, b) => b.updatedAt - a.updatedAt)[0]
  if (!latest) {
    return null
  }
  const endedAt = latest.settledAt ?? latest.updatedAt
  // A task that failed when its work was cut off failed for that reason, and going on can still make it up.
  const isFailedByCut = latest.status === 'failed' && endedAt >= cutAt
  const isOver =
    OVER_TASKS.has(latest.status) &&
    !isFailedByCut &&
    !(await runtime.pelagoOrg.store().findActiveDelegationBySession(latest.assigneeSessionId!))
  return isOver
    ? { at: endedAt, isStopped: latest.status === 'canceled' }
    : 'goes-on'
}

async function stepOf(runtime: OrcaRuntimeService, sessionId: string): Promise<Job> {
  const found = await runtime.pelagoPipelines.findLatestStepBySession(sessionId)
  if (found.kind !== 'found') {
    if (found.kind === 'unreadable') {
      throw new UnreadableRecord('workflow steps')
    }
    return null
  }
  const run = await runtime.pelagoPipelines.getRun(found.step.runId)
  return run && ['completed', 'failed', 'canceled'].includes(run.status)
    ? { at: run.settledAt ?? run.updatedAt, isStopped: run.status === 'canceled' }
    : 'goes-on'
}

async function subtaskOf(sessionId: string): Promise<Job> {
  const run = await getSubrunRecord(sessionId)
  if (!run) {
    return null
  }
  // One that a restart cut is given up, and who asked for it is told so and decides.
  return run.status === 'running'
    ? 'goes-on'
    : { at: run.settledAt ?? run.updatedAt, isStopped: run.status === 'canceled', hasPlainOrder: true }
}

/** Looking around or tidying up: once it is over, its chat may not suggest or write anything more. */
function backgroundRunOf({ lookAround }: OrcaRuntimeService, sessionId: string): Job {
  const looksOf = lookAround?.botOfLook(sessionId) ?? null
  const botId = looksOf ?? lookAround?.botOfTidyUp(sessionId) ?? null
  if (botId === null) {
    return null
  }
  const state = lookAround.get(botId)
  const run = (looksOf === null ? state.tidyUp?.runs : state.runs)?.find((entry) => entry.sessionId === sessionId)
  if (run && (run.endedAt === undefined || (looksOf !== null && continuable(state, run)))) {
    return 'goes-on'
  }
  // The history keeps only the chat of an old one.
  return { at: run?.endedAt ?? run?.startedAt ?? 0, isStopped: false, hasPlainOrder: true }
}

/** What a colleague asked for, when that opened the turn. One that got no answer may be for the very reason of the cut. */
function requestStateOf(runtime: OrcaRuntimeService, order: Said | null): CutWorkState {
  const db = runtime.getExistingOrchestrationDb?.()
  const requests = (db && order ? mailNoticeMessageIds([order]) : []).filter((id) => db?.getBotRequest(id))
  const outcomes = requests.map((id) => db!.getBotRequestOutcome(id))
  if (outcomes.length === 0 || outcomes.some((outcome) => outcome === null || outcome === 'unanswered')) {
    return 'open'
  }
  return outcomes.every((outcome) => outcome === 'dropped') ? 'stopped' : 'settled'
}

const readsOf = (host: StructuredAgentSessionHost, sessionId: string) =>
  journalSqlReads(host.deps.journalDatabase.readers, sessionId)

const ordersIn = (items: readonly AgentJournalRenderItem[], since = 0): Said[] =>
  items.flatMap(({ body, observedAt }) =>
    body.kind === 'message' && body.role === 'user' && observedAt >= since && !isPelagosWordToGoOn(body)
      ? [{ body, at: observedAt }]
      : []
  )

async function ordersAfter(host: StructuredAgentSessionHost, sessionId: string, at: number): Promise<Said[]> {
  const { snapshot } = await readsOf(host, sessionId).operationWindow({ observedSince: at, withoutToolOutput: true })
  return ordersIn(snapshot.items, at + 1)
}

/** What the turn that was cut off was asked; for one Pelago had continued, what it had been asked before. */
async function orderOf(host: StructuredAgentSessionHost, { sessionId, work }: CutWork): Promise<Said | null> {
  const turn = work ? await readInterruptedTurnFromJournal(host, sessionId, work) : null
  const own = turn?.kind === 'read' ? ordersIn(turn.messages)[0] : undefined
  if (own) {
    return own
  }
  const { snapshot } = await readsOf(host, sessionId).operationWindow({
    latestTurns: TURNS_LOOKED_AT,
    withoutToolOutput: true
  })
  return ordersIn(snapshot.items).at(-1) ?? null
}

async function isJobOver(host: StructuredAgentSessionHost, cut: CutWork, end: JobEnd): Promise<boolean> {
  const later = await ordersAfter(host, cut.sessionId, end.at)
  if (end.isStopped) {
    // Only a person opens it again, whatever else still reached it.
    return !later.some(({ body }) => !beganByItself(body))
  }
  if (later.length > 0) {
    return false
  }
  const order = end.hasPlainOrder ? null : await orderOf(host, cut)
  // What a person asked for in the chat of a task is theirs, and the end of the task is not its end.
  return order === null || beganByItself(order.body)
}

/** A run of a schedule or an event, told by the turn it opened: in a main chat all else goes on. */
function runOf(runtime: OrcaRuntimeService, sessionId: string, order: Said | null): AutomationRun | undefined {
  const runs = (runtime.listAutomationRuns?.() ?? []).filter((run) => run.chatSessionId === sessionId)
  return order?.body.memorySource === AUTOMATION_OUTCOME_FOLLOWUP_SOURCE
    ? runs.sort((a, b) => b.createdAt - a.createdAt)[0]
    : runs.find((run) => run.id === order?.body.automationRun?.runId)
}

/** Over its limit, cancelled, or ended with everything automatic. A run is also written down as stopped, in the general
 *  words, when only the end of the app cut its turn off; that one may go on. */
const wasEndedOnPurpose = (run: AutomationRun): boolean =>
  run.error === AUTOMATION_RUN_CANCELLED_ERROR ||
  (isProtectedLimitFailure(run) && run.error !== AUTOMATION_RUN_FAILURE_COPY.stopped)

async function stateFromRecords(
  runtime: OrcaRuntimeService,
  host: StructuredAgentSessionHost,
  cut: CutWork
): Promise<CutWorkState> {
  const { sessionId } = cut
  const ids = expandSessionLineageIds(sessionId)
  const order = await orderOf(host, cut)
  const isShared = isSharedEmployeeChat(runtime, sessionId)
  const isTask = !isShared || order?.body.memorySource === DELEGATION_DISPATCH_SOURCE
  const jobs = [
    isTask ? await taskOf(runtime, ids, cut.recordedAt) : null,
    ...(isShared
      ? []
      : [
          await stepOf(runtime, sessionId),
          await subtaskOf(sessionId),
          backgroundRunOf(runtime, sessionId)
        ])
  ]
  if (jobs.includes('goes-on')) {
    return 'open'
  }
  for (const end of jobs) {
    if (end !== null && end !== 'goes-on' && (await isJobOver(host, cut, end))) {
      return end.isStopped ? 'stopped' : 'settled'
    }
  }
  const run = runOf(runtime, sessionId, order)
  if (run && wasEndedOnPurpose(run)) {
    return 'stopped'
  }
  return run?.status === 'completed' ? 'settled' : requestStateOf(runtime, order)
}

/** `countsCommands: false`: asked by who tells a chat about a command that was cut off. */
export async function readCutWorkState(
  runtime: OrcaRuntimeService,
  cut: CutWork,
  { countsCommands = true }: { countsCommands?: boolean } = {}
): Promise<CutWorkState> {
  const host = getStructuredAgentSessionHost()
  const record = host?.deps.store.getRecord(cut.sessionId)
  if (!host || !record) {
    return 'open'
  }
  // It rested, and hears of its command in a message of its own.
  if (countsCommands && record.lastTurn?.outcome === 'success' && (await hearsOfCutCommand(cut.sessionId))) {
    return 'settled'
  }
  const state = await stateFromRecords(runtime, host, cut).catch((error: unknown): CutWorkState => {
    console.warn(`[bots] could not tell whether the work of chat ${cut.sessionId} is over:`, error)
    // An employee's waits until it can be told; it stays saved. Any other chat is its owner's own.
    const isEmployees =
      Boolean(record.personaBotId) ||
      botOfHomeWorkspace(runtime.bots.list(), record.location.workspaceId) !== null
    return isEmployees ? 'held' : 'open'
  })
  // While all automatic runs are stopped nothing of theirs starts, also not by the owner's "resume all".
  return state === 'open' &&
    (await isRuntimeEmergencyStopped(runtime)) &&
    (await isAutomaticSessionOrigin(runtime, cut.sessionId))
    ? 'held'
    : state
}

/** An engine that outlived the app goes on with what it did; work that was stopped meanwhile ends there as well. */
export async function endStoppedWorkOfKeptEngine(runtime: OrcaRuntimeService, sessionId: string): Promise<void> {
  const host = getStructuredAgentSessionHost()
  if (!host || (await readCutWorkState(runtime, { sessionId })) !== 'stopped') {
    return
  }
  await (isSharedEmployeeChat(runtime, sessionId)
    ? stopStructuredSessionAsHost(host, sessionId, 'pelago-stopped-work')
    : stopTaskChat(runtime, sessionId))
}
