// "Also stop automatic runs in progress": that is an end, not a pause. Each run ends with everything handed out from it,
// the way a single matter is stopped. What only waits stays: schedules, held events, reminders, a workflow at its gate.
import { EMERGENCY_STOP_REASON } from '../../../shared/automations/automation-emergency-stop'
import { automationRunFailure } from '../../../shared/automations/history/automation-run-failure-copy'
import type { MatterStopItem } from '../../../shared/ztc-bots/pelago-matter-stop-contract'
import {
  listSubrunRecords,
  stopSubrunForCaller
} from '../../bots/pelago-model-routing/pelago-model-subrun-registry'
import { withdrawQueuedMessage } from '../../bots/pelago-org/pelago-delegation-wake-guard'
import { runStopResult } from '../../bots/pelago-pipelines/pelago-pipeline-stop-results'
import { stopStructuredSessionAsHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-host-stop'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { stopAutomaticToolRequests } from '../../pelago-tools/entrance/tool-entrance-runtime'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import {
  ACTIVE_WORKFLOW_STATES,
  AUTOMATIC_WORKFLOW_TRIGGERS,
  listActiveAutomaticRuns,
  listAutomaticWork,
  listOpenMatters,
  workOfRun,
  type AutomaticWork,
  type OpenMatter
} from './automation-automatic-work'
import { isRuntimeEmergencyStopped, readRuntimeEmergencyStopState } from './automation-emergency-stop-gate'
import { isAutomaticSessionOrigin } from './automation-emergency-stop-session-origin'

/** What began in the second of the stop is found when it looks again. */
const MAX_LOOKS = 4

export type StoppedRunningWork = {
  counts: { automations: number; pipelines: number; lookAround: number; tidyUp: number; tasks: number }
  stillRunning: MatterStopItem[]
}

type StopOutcome = { ended: MatterStopItem[]; left: MatterStopItem[] }

async function stopWork(
  runtime: OrcaRuntimeService,
  work: AutomaticWork,
  reason: string,
  keeps: { keepsReminders?: true } = { keepsReminders: true }
): Promise<StopOutcome> {
  const { chat, title, tasks } = work
  const left: MatterStopItem[] = []
  const isLeft = (): void => void left.push({ kind: 'subtask', id: chat, title })
  if (work.isUnread) {
    isLeft()
  }
  const host = getStructuredAgentSessionHost()
  if (host) {
    await Promise.all(work.queued.map((id) => withdrawQueuedMessage(host, chat, id)))
  }
  if (host && work.endsTurn) {
    if (!(await stopStructuredSessionAsHost(host, chat, 'pelago-emergency-stop')) && host.publishedWork(chat)?.working === true) {
      isLeft()
    }
    const subtasks = await listSubrunRecords({ callerSessionId: chat, status: 'running', limit: 200 })
    await Promise.all(
      subtasks
        .filter(({ startedAt }) => work.within(startedAt))
        .map(({ runId }) => stopSubrunForCaller(runtime, { isOwner: true, id: runId }).catch(() => undefined))
    )
  }
  const chats = work.endsChat ? [chat] : []
  const result =
    chats.length + tasks.length > 0
      ? await runtime.pelagoOrg?.supervisor?.stopWorkOfChats({ chats, tasks, title, reason, ...keeps })
      : null
  return { ended: [...(result?.stopped ?? []), ...(result?.kept ?? [])], left: [...left, ...(result?.stillRunning ?? [])] }
}

/** A single run that reached its limit ends the same way, with all it handed out. False when nothing of it is known here. */
export async function stopWorkOfRun(
  runtime: OrcaRuntimeService,
  runId: string,
  reason: string
): Promise<boolean> {
  const run = runtime.listAutomationRuns?.().find(({ id }) => id === runId)
  const work = run ? await workOfRun(runtime, run, await listOpenMatters(runtime)) : null
  if (!work) {
    return false
  }
  const { left } = await stopWork(runtime, work, reason, {})
  if (left.length > 0) {
    console.warn(`[automations] "${work.title}" reached its limit, but not all of it ended:`, left)
  }
  return true
}

async function stopWorkflows(
  runtime: OrcaRuntimeService,
  reason: string
): Promise<{ stopped: number; outcomes: StopOutcome[] }> {
  const lists = await Promise.all(
    ACTIVE_WORKFLOW_STATES.map(
      async (status) => (await runtime.pelagoPipelines?.listRuns?.({ status, limit: 200 }).catch(() => [])) ?? []
    )
  )
  const running = lists.flatMap((runs, index) =>
    runs.filter((run) => run.status === ACTIVE_WORKFLOW_STATES[index] && AUTOMATIC_WORKFLOW_TRIGGERS.has(run.triggerKind))
  )
  const canceled = await Promise.all(
    running.map(({ runId }) => runtime.pelagoPipelines.engine.cancelRun(runId, reason).catch(() => null))
  )
  const stopped = canceled.flatMap((run) => (run ? [run.runId] : []))
  const outcomes = stopped.map(runStopResult).map((result) => ({
    ended: [...(result?.stopped ?? []), ...(result?.kept ?? [])],
    left: result?.stillRunning ?? []
  }))
  return { stopped: stopped.length, outcomes }
}

/** Looking around and tidying up hand nothing out, so their own turn is all there is to end. */
async function stopBackgroundWork(runtime: OrcaRuntimeService): Promise<{ lookAround: number; tidyUp: number }> {
  const [lookAround, tidyUp] = await Promise.all([
    import('../../bots/bot-look-around-runtime').then((it) => it.stopActiveLookAroundRuns(runtime)).catch(() => 0),
    import('../../bots/bot-memory-tidy-up-runtime').then((it) => it.stopActiveTidyUpRuns(runtime)).catch(() => 0)
  ])
  return { lookAround, tidyUp }
}

/** Automatic work that an earlier end of the app cut off and that still waits to be resumed ends as well. */
async function takeBackAutomaticOffers(runtime: OrcaRuntimeService): Promise<void> {
  const resume = getStructuredAgentSessionHost()?.restartResume
  try {
    const offered = [...((await resume?.offeredCuts())?.keys() ?? [])]
    const isAutomatic = await Promise.all(offered.map((chat) => isAutomaticSessionOrigin(runtime, chat)))
    const automatic = offered.filter((_, index) => isAutomatic[index])
    if (automatic.length > 0) {
      await resume?.withdraw(automatic)
    }
  } catch (error) {
    console.warn('[automations] automatic work that waits to be resumed could not be taken back:', error)
  }
}

/** The owner's chats, the runs the owner started and the tasks the owner gave go on. */
export async function stopRunningAutomaticWork(
  runtime: OrcaRuntimeService,
  reason: string = EMERGENCY_STOP_REASON
): Promise<StoppedRunningWork> {
  const counts = { automations: 0, pipelines: 0, tasks: 0, ...(await stopBackgroundWork(runtime)) }
  const outcomes: StopOutcome[] = []
  const tried = new Set<string>()
  const isNew = (id: string): boolean => !tried.has(id)
  for (let look = 0; look < MAX_LOOKS; look += 1) {
    if (look > 0 && !(await isRuntimeEmergencyStopped(runtime))) {
      // Resumed meanwhile: what runs now is meant to.
      break
    }
    const runs = listActiveAutomaticRuns(runtime).filter(({ id }) => isNew(id))
    const matters = (await listOpenMatters(runtime)).filter(({ top }) => isNew(top.delegationId))
    const work = (await listAutomaticWork(runtime, runs, matters)).filter(
      ({ chat, tasks, queued, endsChat, endsTurn, isUnread }) =>
        tasks.length + queued.length > 0 || ((endsChat || endsTurn || isUnread) && isNew(chat))
    )
    // Their records first: from then on a run sends nothing more, and a launch under way is withdrawn.
    await Promise.all(
      runs.map(({ id }) =>
        runtime
          .markAutomationDispatchResult?.({
            runId: id,
            status: 'dispatch_failed',
            error: reason,
            errorCode: automationRunFailure('stopped').errorCode
          })
          .catch(() => undefined)
      )
    )
    const [workflows, ...stops] = await Promise.all([
      stopWorkflows(runtime, reason),
      ...work.map((entry) =>
        stopWork(runtime, entry, reason).catch((error: unknown): StopOutcome => {
          console.warn(`[automations] "${entry.title}" could not be stopped with everything in it:`, error)
          return { ended: [], left: [{ kind: 'subtask', id: entry.chat, title: entry.title }] }
        })
      )
    ])
    counts.automations += runs.length
    counts.pipelines += workflows.stopped
    outcomes.push(...workflows.outcomes, ...stops)
    ;[...runs.map(({ id }) => id), ...work.flatMap(({ chat, tasks }) => [chat, ...tasks])].forEach((id) => tried.add(id))
    if (runs.length + work.length + workflows.stopped === 0) {
      break
    }
  }
  await stopAutomaticToolRequests(runtime)
  await takeBackAutomaticOffers(runtime)
  const ended = outcomes.flatMap((outcome) => outcome.ended)
  counts.tasks = new Set(ended.filter(({ kind }) => kind === 'task').map(({ id }) => id)).size
  const left = outcomes.flatMap((outcome) => outcome.left)
  return { counts, stillRunning: [...new Map(left.map((item) => [`${item.kind}:${item.id}`, item])).values()] }
}

/** While everything is stopped a restart takes up no automatic work again, so its tasks end instead of looking as if
 *  somebody still worked on them. */
export async function endAutomaticTasksARestartLeft(runtime: OrcaRuntimeService): Promise<void> {
  const state = await readRuntimeEmergencyStopState(runtime)
  if (!state.stopped || state.unreadable) {
    return
  }
  // What the restart cut off is known once this start has looked through it.
  void runtime.structuredAgentSessionLaunchContinuation?.done.then(() => takeBackAutomaticOffers(runtime))
  if ((await listOpenMatters(runtime)).length === 0) {
    return
  }
  await runtime.ensureStructuredAgentSessionHost?.()
  // An engine that outlived the app is found again first; it goes on, and so do its tasks.
  await runtime.structuredAgentSessionLaunchContinuation?.done
  const host = getStructuredAgentSessionHost()
  const store = runtime.pelagoOrg.store()
  /** Nobody works on it, and no answer of somebody's would let it go on. */
  const isCutOff = async ({ worked }: OpenMatter): Promise<boolean> => {
    const goesOn = await Promise.all(
      worked.map(
        async ({ delegationId, assigneeSessionId }) =>
          (assigneeSessionId !== null && host?.publishedWork(assigneeSessionId)?.working === true) ||
          (await store.hasOpenQuestionForDelegation(delegationId, 'upward'))
      )
    )
    return !goesOn.includes(true)
  }
  const open = await listOpenMatters(runtime)
  const cutOff = await Promise.all(open.map(isCutOff))
  const work = (await listAutomaticWork(runtime, [], open.filter((_, index) => cutOff[index]))).filter(
    ({ tasks }) => tasks.length > 0
  )
  if (work.length === 0 || !(await isRuntimeEmergencyStopped(runtime))) {
    return
  }
  await Promise.all(
    work.map((entry) => stopWork(runtime, { ...entry, endsChat: false, endsTurn: false, queued: [] }, EMERGENCY_STOP_REASON))
  )
  runtime.notifyBotsChanged?.({ kinds: ['org', 'automations'] })
}
