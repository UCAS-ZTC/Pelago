// The page of one matter: finds what the owner asked for, collects what belongs to it and says where it stands.
import { isFinalAutomationRunStatus, type ReadonlyAutomationRun } from '../../../shared/automations/history/automation-run'
import { delegationReportCorrection } from '../../../shared/ztc-bots/pelago-delegation-correction'
import { isDelegationOpen } from '../../../shared/ztc-bots/pelago-delegation-in-progress'
import {
  matterTitleOf,
  type PelagoMatterDetails,
  type PelagoMatterRef,
  type PelagoMatterSource
} from '../../../shared/ztc-bots/pelago-matter-contract'
import { withoutHostNotes } from '../../../shared/ztc-bots/pelago-host-notes'
import { resultStepOf } from '../../../shared/ztc-bots/pelago-workflow-run-result'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { botOfSession } from '../bot-session-tabs'
import { readMatterCost } from './matter-cost'
import { eventsOf } from './matter-events'
import { readMatterFiles } from './matter-files'
import { openTopsOf, partsOf } from './matter-parts'
import { readMatterRecords, type MatterRecords } from './matter-records'
import { automationRunEnd, automationRunStart, MatterRootFinder, type MatterRoot, type ReadSource } from './matter-root'
import { countRunning, otherWaitsOf, ownerWaitsOf, resumesOf, stateOf } from './matter-state'

type NameOf = (botId: string | null | undefined) => string | null

const RUNS_LOOKED_BACK = 3
const ENDS: ReadonlySet<PelagoMatterDetails['state']> = new Set(['done', 'failed', 'stopped'])

const wentWell = (run: ReadonlyAutomationRun): boolean =>
  run.status === 'completed' && run.outcome !== 'needs_owner'

async function earlierRunsOf(
  runtime: OrcaRuntimeService,
  root: MatterRoot
): Promise<PelagoMatterDetails['earlierRuns']> {
  const count = (fine: readonly boolean[]) =>
    fine.length > 0 ? { checked: fine.length, fine: fine.filter(Boolean).length } : null
  if (root.kind === 'schedule') {
    return count(
      runtime
        .listAutomationRuns()
        .filter(
          (run) =>
            run.automationId === root.run.automationId &&
            run.id !== root.run.id &&
            isFinalAutomationRunStatus(run.status) &&
            automationRunStart(run) < automationRunStart(root.run)
        )
        .toSorted((a, b) => automationRunStart(b) - automationRunStart(a))
        .slice(0, RUNS_LOOKED_BACK)
        .map(wentWell)
    )
  }
  if (root.kind === 'workflow') {
    const runs = await runtime.pelagoPipelines.listRuns({ pipelineId: root.run.pipelineId, limit: 50 })
    return count(
      runs
        .filter((run) => run.createdAt < root.run.createdAt && run.settledAt !== null)
        .toSorted((a, b) => b.createdAt - a.createdAt)
        .slice(0, RUNS_LOOKED_BACK)
        .map((run) => run.status === 'completed')
    )
  }
  return null
}

const words = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null)

/** What was asked for, as its own record keeps it. A schedule's remark on a run ("written, 19 characters") stands in for
 *  the answer only where there is none. */
function resultTextOf({ root, workflows }: MatterRecords): string | null {
  switch (root.kind) {
    case 'task':
      return root.task.status === 'submitted' || root.task.status === 'accepted' ? root.task.summary : null
    case 'schedule':
      return root.run.status === 'completed'
        ? (words(root.run.outputSnapshot?.content) ?? words(root.run.outcomeSummary))
        : words(root.run.outcomeSummary)
    case 'workflow': {
      const steps = workflows.find(({ run }) => run.runId === root.run.runId)?.steps ?? []
      return root.run.status === 'completed' ? words((resultStepOf(steps) ?? root.run).output?.summary) : null
    }
    case 'chat':
      return null
  }
}

function headOf(runtime: OrcaRuntimeService, root: MatterRoot, nameOf: NameOf) {
  const holds = (botId: string | null | undefined, sessionId: string | null): PelagoMatterDetails['holder'] =>
    botId ? { botId, name: nameOf(botId) ?? botId, sessionId } : null
  switch (root.kind) {
    case 'task':
      return {
        ref: { kind: 'task', id: root.task.delegationId } as const,
        title: root.task.title,
        asked: withoutHostNotes(root.task.body),
        givenBy: nameOf(root.task.issuerBotId),
        holder: holds(root.task.assigneeBotId, root.task.assigneeSessionId),
        startedAt: root.task.createdAt,
        endedAt: root.task.settledAt
      }
    case 'workflow':
      return {
        ref: { kind: 'workflow', id: root.run.runId } as const,
        title: root.run.pipelineName,
        asked: null,
        givenBy: nameOf(root.run.initiatedByBotId),
        holder: null,
        startedAt: root.run.createdAt,
        endedAt: root.run.settledAt
      }
    case 'schedule':
      return {
        ref: { kind: 'schedule', id: root.run.id } as const,
        title: root.automation?.name ?? root.run.title,
        asked: root.automation ? withoutHostNotes(root.automation.prompt) : null,
        givenBy: null,
        holder: holds(root.automation?.bot?.botId, root.run.chatSessionId),
        startedAt: automationRunStart(root.run),
        endedAt: automationRunEnd(root.run)
      }
    case 'chat': {
      const { sessionId, messageId, text, spans } = root.order
      const bot =
        runtime.bots.list().find((entry) => entry.chatSessionId === sessionId) ?? botOfSession(runtime.bots, sessionId)
      return {
        ref: { kind: 'chat', id: sessionId, messageId } as const,
        title: matterTitleOf(text),
        asked: text,
        givenBy: null,
        holder: holds(bot?.id, sessionId),
        startedAt: spans[0]!.from,
        endedAt: null
      }
    }
  }
}

function canInstruct(records: MatterRecords, holder: PelagoMatterDetails['holder'], isOver: boolean): boolean {
  if (!holder?.sessionId || !getStructuredAgentSessionHost()?.deps.store.getConversation(holder.sessionId)) {
    return false
  }
  const { root } = records
  switch (root.kind) {
    case 'task':
      // A report that was handed in is sent back with what has to change; nothing goes round that.
      return (
        isDelegationOpen(root.task) ||
        root.task.status === 'stalled' ||
        (root.task.status === 'accepted' && !isOver)
      )
    case 'schedule':
      return !isFinalAutomationRunStatus(root.run.status)
    case 'chat':
      return !isOver
    case 'workflow':
      return false
  }
}

/** Null: this belongs to no matter, as a proposal about the company's own settings. */
export async function readMatterDetails(
  runtime: OrcaRuntimeService,
  ref: PelagoMatterRef,
  now = Date.now()
): Promise<PelagoMatterDetails | null> {
  const unread = new Set<PelagoMatterSource>()
  const read: ReadSource = async (source, get, otherwise) => {
    try {
      return await get()
    } catch (error) {
      console.warn(`[pelago-matter] could not read the ${source} of ${ref.kind} ${ref.id}:`, error)
      unread.add(source)
      return otherwise
    }
  }
  const found = await new MatterRootFinder(runtime, read).find(ref)
  if (!found) {
    return null
  }
  const names = new Map(runtime.bots.list().map((bot) => [bot.id, bot.name]))
  const nameOf: NameOf = (botId) => (botId ? (names.get(botId) ?? botId) : null)
  const records = await readMatterRecords(runtime, found, read, now)
  const { root } = records
  const [needs, files, cost, earlierRuns] = await Promise.all([
    root.kind === 'schedule'
      ? read('schedules', () => runtime.pelagoOrg.automationGuards.listActiveNeedsOwner(), [])
      : [],
    readMatterFiles(runtime, records, nameOf, read),
    read('costs', () => readMatterCost(records, now), { usd: null, isPartUnknown: true }),
    read(root.kind === 'schedule' ? 'schedules' : 'workflows', () => earlierRunsOf(runtime, root), null)
  ])
  const ownerWaits = ownerWaitsOf(records, needs, now)
  const waits = otherWaitsOf(records, nameOf, now)
  const running = countRunning(records)
  const state = stateOf(records, ownerWaits, waits, running)
  const isOver = ENDS.has(state)
  const head = headOf(runtime, root, nameOf)
  const events = eventsOf(records, files.ofChat, nameOf)
  const last = Math.max(
    head.endedAt ?? 0,
    ...(head.endedAt === null ? [events.at(-1)?.at ?? head.startedAt] : []),
    ...records.tasks.map(({ task }) => task.settledAt ?? 0),
    ...records.workflows.map(({ run }) => run.settledAt ?? 0)
  )
  const summary = resultTextOf(records)
  return {
    ...head,
    kind: root.kind,
    scheduleId: root.kind === 'schedule' ? root.run.automationId : null,
    endedAt: isOver && last > 0 ? last : null,
    state,
    othersRunning: state === 'running' || isOver ? 0 : running,
    ownerWaits,
    waits,
    parts: partsOf(records, nameOf),
    events,
    files: files.files,
    cost,
    result: summary
      ? { summary, isCorrected: root.kind === 'task' && delegationReportCorrection(root.task) !== null }
      : null,
    task: root.kind === 'task' ? root.task : null,
    canInstruct: canInstruct(records, head.holder, isOver),
    resumes: resumesOf(records),
    stops: openTopsOf(records),
    earlierRuns,
    unread: [...unread]
  }
}
