// Thin producer hooks wiring Orca automations, bot turns, workers, git, and PR checks into ZtcEventEngine.
import { structuredAgentSessionStartFailureRowIdentity } from '../../../shared/agent-session/failures/structured-agent-session-start-failure-row-key'
import { agentJournalItemKey } from '../../../shared/agent-session/journal/agent-session-journal-item-key'
import type { AgentJournalRenderItem, AgentJournalSnapshot } from '../../../shared/agent-session/journal/agent-session-journal-types'
import type { Bot } from '../../../shared/bot-types'
import { BoundedMap } from '../../../shared/collections/bounded-map'
import { isFinalAutomationRunStatus } from '../../../shared/automations/history/automation-run'
import {
  botGroupCompletedReply,
  botTurnFailureText,
  isBotGroupMemberSession
} from '../../../shared/bots/bot-group'
import { botTurnLastWords } from '../../../shared/bots/bot-turn-last-words'
import type { Repo } from '../../../shared/repository/repo-types'
import type { AutomationService } from '../../automations/automation-service'
import type { TurnEndedVerdict } from '../../native-chat/agent-session-wire/structured-agent-session-turn-context'
import type { Store } from '../../persistence/loading-store/store'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { requireStructuredHost } from '../bot-chat-session'
import { botGroupRoomOfSession } from '../bot-group-runtime'
import { botOfCaller } from '../bot-of-caller'
import { personSendsOf, typedInOrcaByPerson } from '../bot-typed-in-orca'
import { missedRunKind } from '../pelago-duty/pelago-missed-run'
import { workTurnFacts, type WorkTurnFacts } from '../pelago-duty/pelago-work-turn'
import { runNeedsNoAttention } from './ztc-event-failure-facts'
import type { ZtcEventsHost } from './ztc-event-runtime-wiring'

const GIT_CHANGE_DEBOUNCE_MS = 2_000
const settledDispatches = new BoundedMap<string, string>({ maxEntries: 2_000 })
const settledRuns = new BoundedMap<string, string>({ maxEntries: 2_000 })
const gitLastEmitted = new BoundedMap<string, number>({ maxEntries: 256 })
const prCheckEmitted = new BoundedMap<string, string>({ maxEntries: 512 })

/** Resolves a bot from either a home/look-around chat or a bot-group member session. */
export function resolveBotForZtcEventSession(
  runtime: OrcaRuntimeService,
  callerSessionId: string | undefined,
  pairedDeviceId: string | undefined
): Bot | null {
  const direct = botOfCaller(runtime, callerSessionId, pairedDeviceId)
  if (direct || !callerSessionId || pairedDeviceId !== undefined || !runtime.bots.enabled()) {
    return direct
  }
  const member = botGroupRoomOfSession(runtime, callerSessionId)?.member
  if (member) {
    return runtime.bots.list().find((entry) => entry.id === member.botId) ?? null
  }
  const pipelineBotId = runtime.pelagoPipelines?.getBoundBotIdForSession?.(callerSessionId)
  return pipelineBotId
    ? (runtime.bots.list().find((entry) => entry.id === pipelineBotId) ?? null)
    : null
}

/** Tells the event engine once about every run that ended, also one that failed before its agent started. */
export function attachZtcAutomationRunHook(
  service: AutomationService,
  store: Store,
  runtime: OrcaRuntimeService
): void {
  service.onRunSaved = (run) => {
    if (!isFinalAutomationRunStatus(run.status) || settledRuns.has(run.id)) {
      return
    }
    settledRuns.set(run.id, run.status)
    const automation = store.listAutomations().find((entry) => entry.id === run.automationId)
    const missed = missedRunKind(run)
    if (missed) {
      runtime.ztcEvents?.onAutomationRunMissed(automation, run, missed)
    }
    if (runNeedsNoAttention(run)) {
      return
    }
    runtime.ztcEvents?.onAutomationRunFinished(automation, run)
  }
}

/** True when the turn's opening message in a journal snapshot was typed by a person in Pelago chat. */
export function isUserInitiatedTurnInSnapshot(
  snapshot: Pick<AgentJournalSnapshot, 'items' | 'submissions'>,
  turnId: string
): boolean {
  const turnRow = snapshot.items.find(
    (item) => item.body.kind === 'turn' && item.body.turnId === turnId
  )
  if (!turnRow || turnRow.body.kind !== 'turn' || !turnRow.body.userItemId) {
    return false
  }
  const { userItemId } = turnRow.body
  const opener = snapshot.items.find((item) => item.itemId === userItemId)
  return Boolean(opener && typedInOrcaByPerson(opener, personSendsOf(snapshot.submissions)))
}

/** A turn whose program never started has no rows of its own; the row of the failed start says why, and in its
 *  details what the host met. Without it whoever looks into the failure is told that no reason was recorded. */
export async function startFailureReason(
  reads: { itemDetail(itemId: string): Promise<Pick<AgentJournalRenderItem, 'body'> | null> },
  turnId: string
): Promise<string | undefined> {
  const startKey = /^orca:(.+)$/.exec(turnId)?.[1]
  const body = startKey
    ? (await reads.itemDetail(agentJournalItemKey(structuredAgentSessionStartFailureRowIdentity(startKey))))?.body
    : undefined
  if (body?.kind !== 'status') {
    return undefined
  }
  const detail = body.failure && 'detail' in body.failure ? body.failure.detail?.text : undefined
  return [body.text, detail].filter(Boolean).join(' ') || undefined
}

/** Emits `bot.turn.completed` or `bot.turn.failed` after a bot turn finishes. */
export function emitBotTurnEndedToZtcEvents(
  runtime: OrcaRuntimeService,
  sessionId: string,
  turnId: string,
  ended?: TurnEndedVerdict,
  /** Said in place of what the chat says, when more is known about the failure. */
  failureText?: string
): void {
  const bot = resolveBotForZtcEventSession(runtime, sessionId, undefined)
  if (!bot) {
    return
  }
  const outcome = ended?.outcome ?? 'success'
  void Promise.resolve()
    .then(async () => {
      let assistantText: string | undefined
      let turnText: string | undefined
      let userInitiated = false
      let work: WorkTurnFacts = {}
      try {
        const host = await requireStructuredHost(runtime)
        const reads = await host.journalReads(sessionId)
        const { snapshot } = await reads.operationWindow({
          turnIds: [turnId],
          withoutTurnAhead: true,
          withoutToolOutput: true
        })
        const turnRow = snapshot.items.find(
          (item) => item.body.kind === 'turn' && item.body.turnId === turnId
        )
        const isPipelineSession = Boolean(
          runtime.pelagoPipelines?.getBoundBotIdForSession?.(sessionId)
        )
        if (!isPipelineSession && !isBotGroupMemberSession(sessionId)) {
          userInitiated = isUserInitiatedTurnInSnapshot(snapshot, turnId)
          work = workTurnFacts(snapshot, turnId)
        }
        const turnItems = turnRow
          ? snapshot.items.filter(
              (item) =>
                item.itemId === turnRow.itemId ||
                (item.turnScope?.kind === 'turn' && item.turnScope.turnItemId === turnRow.itemId)
            )
          : []
        const reply = botGroupCompletedReply(turnItems)
        turnText = reply?.full
        assistantText = reply ? (botTurnLastWords(turnItems) ?? undefined) : undefined
        if (
          !assistantText &&
          (outcome !== 'success' ||
            (turnRow?.body.kind === 'turn' && turnRow.body.state !== 'completed'))
        ) {
          assistantText = botTurnFailureText(turnItems) ?? undefined
        }
        if (!assistantText && !turnRow && outcome === 'failure') {
          assistantText = await startFailureReason(reads, turnId)
        }
      } catch {
        // Optional text extraction; Tier 1 explicit return & Tier 3 metadata still run.
      }
      assistantText = failureText ?? assistantText
      runtime.ztcEvents.onBotTurnFinished({
        botId: bot.id,
        sessionId,
        turnId,
        outcome,
        assistantText,
        turnText,
        userInitiated,
        ...work
      })
    })
    .catch(() => {})
}

/** Emits `worker.done` / `worker.failed` once per settled orchestration Dispatch row. */
export function emitWorkerDispatchSettledToZtcEvents(
  runtime: Pick<OrcaRuntimeService, 'getOrchestrationDb' | 'ztcEvents'>,
  dispatchId: string | null
): void {
  if (!dispatchId || settledDispatches.has(dispatchId)) {
    return
  }
  try {
    const db = runtime.getOrchestrationDb()
    const row = db.getDispatchContextById(dispatchId)
    if (
      !row ||
      (row.status !== 'completed' && row.status !== 'failed' && row.status !== 'circuit_broken')
    ) {
      return
    }
    settledDispatches.set(dispatchId, row.status)
    const task = row.task_id ? db.getTask(row.task_id) : null
    const body = task?.result ?? row.last_failure ?? row.progress_note ?? null
    runtime.ztcEvents.onWorkerFinished({
      dispatchId,
      status: row.status === 'completed' ? 'completed' : 'failed',
      reason: row.status,
      fromHandle: row.assignee_handle ?? dispatchId,
      subject:
        row.progress_note ?? task?.task_title ?? task?.display_name ?? row.last_failure ?? null,
      body
    })
  } catch {
    // Non-fatal: orchestration DB may not be open yet during early startup.
  }
}

const pendingGitDebounce = new Map<
  string,
  {
    timer: ReturnType<typeof setTimeout>
    repo: Pick<Repo, 'id' | 'displayName' | 'path'>
    worktreeIds: Set<string>
  }
>()

/** Emits trailing-debounced `local.git.changed` coalescing bursty index/HEAD/ref changes per repo. */
export function emitLocalGitChangedToZtcEvents(
  ztcEvents: Pick<ZtcEventsHost, 'emitPassiveEvent'>,
  repo: Pick<Repo, 'id' | 'displayName' | 'path'>,
  worktreeIds?: readonly string[] | null
): void {
  // An empty list is a change in no known checkout; null means any checkout may have moved.
  if (worktreeIds?.length === 0) {
    return
  }
  const existing = pendingGitDebounce.get(repo.id)
  if (existing) {
    clearTimeout(existing.timer)
    existing.repo = repo
    for (const id of worktreeIds ?? []) {
      existing.worktreeIds.add(id)
    }
  }
  const entry = existing ?? {
    timer: undefined as unknown as ReturnType<typeof setTimeout>,
    repo,
    worktreeIds: new Set<string>(worktreeIds ?? [])
  }
  entry.timer = setTimeout(() => {
    pendingGitDebounce.delete(repo.id)
    gitLastEmitted.set(repo.id, Date.now())
    const mergedWorktrees = [...entry.worktreeIds]
    ztcEvents.emitPassiveEvent('local git', () => ({
      type: 'local.git.changed',
      source: `git:${entry.repo.displayName}`,
      subject: entry.repo.id,
      payload: {
        repoId: entry.repo.id,
        repoName: entry.repo.displayName,
        repoPath: entry.repo.path,
        worktreeIds: mergedWorktrees
      },
      result: {
        repoId: entry.repo.id,
        repoName: entry.repo.displayName,
        ...(mergedWorktrees.length > 0 ? { changedWorktrees: mergedWorktrees.length } : {})
      }
    }))
  }, GIT_CHANGE_DEBOUNCE_MS)
  entry.timer.unref?.()
  pendingGitDebounce.set(repo.id, entry)
}

/** Emits `local.pr.checks_finished` once per (prKey, headSha) when PR CI checks settle. */
export function emitLocalPrChecksFinishedToZtcEvents(
  ztcEvents: Pick<ZtcEventsHost, 'emitPassiveEvent'>,
  input: {
    prKey: string
    headSha: string
    rollup: readonly unknown[]
    observedAt: number
  }
): void {
  const dedupeKey = `${input.prKey}\0${input.headSha}`
  if (prCheckEmitted.has(dedupeKey)) {
    return
  }
  prCheckEmitted.set(dedupeKey, String(input.observedAt))
  const failed = input.rollup.some((entry) => {
    if (!entry || typeof entry !== 'object') {
      return false
    }
    const conclusion = 'conclusion' in entry ? String(entry.conclusion ?? '').toLowerCase() : ''
    const state = 'state' in entry ? String(entry.state ?? '').toLowerCase() : ''
    return (
      conclusion === 'failure' ||
      conclusion === 'timed_out' ||
      conclusion === 'cancelled' ||
      state === 'failure' ||
      state === 'error'
    )
  })
  ztcEvents.emitPassiveEvent('local pr checks', () => ({
    type: 'local.pr.checks_finished',
    source: `pr:${input.prKey}`,
    subject: input.prKey,
    payload: {
      prKey: input.prKey,
      headSha: input.headSha,
      checksCount: input.rollup.length
    },
    result: {
      prKey: input.prKey,
      headSha: input.headSha,
      ok: !failed,
      status: failed ? 'failed' : 'passed',
      checksCount: input.rollup.length
    }
  }))
}
