// Where a matter stands. What needs the owner is decided by the same rules as on Home, so both never disagree.
import type { PelagoAutomationNeedsOwnerRecord } from '../../../shared/automations/history/automation-run-outcome'
import { isFinalAutomationRunStatus } from '../../../shared/automations/history/automation-run'
import { wasRunStopped } from '../../../shared/automations/history/automation-run-stopped'
import { isDelegationInProgress, isDelegationToResume } from '../../../shared/ztc-bots/pelago-delegation-in-progress'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import type {
  PelagoMatterOwnerWaits,
  PelagoMatterState,
  PelagoMatterWait
} from '../../../shared/ztc-bots/pelago-matter-contract'
import { delegationAsksOwner, delegationNeedsOwner, isTroubleOpen } from '../../../shared/ztc-bots/pelago-owner-attention'
import type { PelagoPipelineRun } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type { MatterRecords } from './matter-records'

type NameOf = (botId: string | null | undefined) => string | null

const isRunActive = (run: PelagoPipelineRun): boolean => run.status === 'submitted' || run.status === 'working'

export function ownerWaitsOf(
  { tasks, sheets, questions, workflows, root }: MatterRecords,
  needsOfSchedules: readonly PelagoAutomationNeedsOwnerRecord[],
  now: number
): PelagoMatterOwnerWaits {
  const open = sheets.filter((sheet) => sheet.status === 'pending' && !sheet.approverBotId)
  const gated = new Set(open.filter((sheet) => sheet.action === 'pipeline.gate_approval').map((sheet) => sheet.targetId))
  return {
    tasks: tasks.map(({ task }) => task).filter((task) => delegationAsksOwner(task, now)),
    sheets: open,
    questions: questions.filter(
      (question) =>
        question.status === 'open' && question.direction === 'upward' && question.currentTargetBotId === null
    ),
    schedules: needsOfSchedules.filter((need) => root.kind === 'schedule' && need.runId === root.run.id),
    workflows: workflows
      .filter(({ run }) => run.status === 'input-required' && !gated.has(run.runId))
      .map(({ run }) => ({
        runId: run.runId,
        title: run.pipelineName,
        reason: run.pausedReason,
        since: run.updatedAt
      }))
  }
}

/** Who else has to act, the longest wait first. */
export function otherWaitsOf(
  { tasks, sheets, questions, requests }: MatterRecords,
  nameOf: NameOf,
  now: number
): PelagoMatterWait[] {
  const titles = new Map(tasks.map(({ task }) => [task.delegationId, task.title]))
  const waits: PelagoMatterWait[] = []
  for (const { task } of tasks) {
    const isReported = task.status === 'submitted'
    const isStuck = isTroubleOpen(task)
    if (task.issuerBotId && (isReported || isStuck) && !delegationNeedsOwner(task, now)) {
      waits.push({
        kind: isReported ? 'review' : 'handle',
        who: nameOf(task.issuerBotId),
        title: task.title,
        since: task.updatedAt
      })
    }
  }
  for (const sheet of sheets) {
    if (sheet.status === 'pending' && sheet.approverBotId) {
      waits.push({
        kind: 'approval',
        who: nameOf(sheet.approverBotId),
        title: titles.get(sheet.delegationId ?? '') ?? sheet.actorBotName,
        since: sheet.createdAt
      })
    }
  }
  for (const question of questions) {
    if (question.status === 'open' && question.currentTargetBotId) {
      waits.push({
        kind: 'answer',
        who: nameOf(question.currentTargetBotId),
        title: question.taskTitle,
        since: question.createdAt
      })
    }
  }
  for (const request of requests) {
    waits.push({ kind: 'colleague', who: nameOf(request.toBotId), title: request.title, since: request.since })
  }
  return waits.toSorted((a, b) => a.since - b.since)
}

/** Work that really goes on: not a part that only waits for an answer, a yes or the parts below it. */
export function countRunning({ tasks, workflows, root, isChatWorking, sheets, questions }: MatterRecords): number {
  const held = new Set<string>()
  for (const sheet of sheets) {
    if (sheet.status === 'pending' && sheet.delegationId) {
      held.add(sheet.delegationId)
    }
  }
  for (const question of questions) {
    if (question.status === 'open' && question.direction === 'upward' && question.delegationId) {
      held.add(question.delegationId)
    }
  }
  const open = tasks.map(({ task }) => task).filter(isDelegationInProgress)
  const hasOpenPart = new Set(open.map((task) => task.parentDelegationId))
  const working = open.filter((task) => !held.has(task.delegationId) && !hasOpenPart.has(task.delegationId))
  const isRunGoingOn =
    root.kind === 'schedule' && !isFinalAutomationRunStatus(root.run.status) && working.length === 0
  return (
    working.length +
    workflows.filter(({ run }) => isRunActive(run)).length +
    (isRunGoingOn || (root.kind === 'chat' && isChatWorking && working.length === 0) ? 1 : 0)
  )
}

/** The chats of this matter the owner can have resumed. */
export function resumesOf({ tasks, root, isChatToResume }: MatterRecords): string[] {
  return [
    ...new Set([
      ...(root.kind === 'chat' && isChatToResume ? [root.order.sessionId] : []),
      ...tasks.flatMap(({ task }) => (isDelegationToResume(task) ? (task.liveProgress?.resumeSessionIds ?? []) : []))
    ])
  ]
}

function endOf({ root, tasks }: MatterRecords): 'done' | 'failed' | 'stopped' {
  const all = (match: (task: PelagoDelegationRecord) => boolean): boolean =>
    tasks.length > 0 && tasks.every(({ task }) => match(task))
  switch (root.kind) {
    case 'task':
      return root.task.status === 'canceled' ? 'stopped' : root.task.status === 'failed' ? 'failed' : 'done'
    case 'workflow':
      return root.run.status === 'canceled' ? 'stopped' : root.run.status === 'failed' ? 'failed' : 'done'
    case 'schedule':
      return wasRunStopped(root.run) ? 'stopped' : root.run.status === 'completed' ? 'done' : 'failed'
    case 'chat':
      return all((task) => task.status === 'canceled')
        ? 'stopped'
        : all((task) => task.status === 'failed')
          ? 'failed'
          : 'done'
  }
}

export function stateOf(
  records: MatterRecords,
  owner: PelagoMatterOwnerWaits,
  others: readonly PelagoMatterWait[],
  running: number
): PelagoMatterState {
  if (Object.values(owner).some((list) => list.length > 0)) {
    return 'needs_owner'
  }
  if (resumesOf(records).length > 0) {
    return 'to_resume'
  }
  if (others.some((wait) => wait.kind === 'handle')) {
    return 'stuck'
  }
  if (others.length > 0) {
    return 'waiting'
  }
  return running > 0 || records.tasks.some(({ task }) => isDelegationInProgress(task)) ? 'running' : endOf(records)
}
