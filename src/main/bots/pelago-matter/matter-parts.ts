// Who works on which part of a matter, as a tree, and which parts a stop has to start from.
import { claimsMarkOfResult } from '../../../shared/ztc-bots/pelago-claims-mark'
import type { PelagoDelegationStatus } from '../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoMatterDetails, PelagoMatterPart } from '../../../shared/ztc-bots/pelago-matter-contract'
import { OPEN_TASK_STATUSES } from '../../../shared/ztc-bots/pelago-matter-stop-contract'
import type { PelagoPipelineStepExecution } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type { MatterRecords } from './matter-records'

type NameOf = (botId: string | null | undefined) => string | null

const MAX_PARTS = 200

const STEP_STATUS: Record<PelagoPipelineStepExecution['status'], PelagoDelegationStatus> = {
  submitted: 'assigned',
  working: 'in_progress',
  'input-required': 'in_progress',
  completed: 'accepted',
  failed: 'failed',
  canceled: 'canceled'
}

export function partsOf({ tasks, workflows, root }: MatterRecords, nameOf: NameOf): PelagoMatterPart[] {
  const ofTask = ({ task, level }: MatterRecords['tasks'][number], deeper = 0): PelagoMatterPart => ({
    id: task.delegationId,
    kind: 'task',
    title: task.title,
    level: level + deeper,
    who: nameOf(task.assigneeBotId),
    botId: task.assigneeBotId,
    sessionId: task.assigneeSessionId,
    givenBy: nameOf(task.issuerBotId),
    status: task.status,
    progress: task.liveProgress ?? null,
    error: task.lastError,
    claimsMark: claimsMarkOfResult(task.resultJson)
  })
  const ofStep = (step: PelagoPipelineStepExecution, level: number): PelagoMatterPart => ({
    id: step.stepExecId,
    kind: 'step',
    title: step.nodeTitle,
    level,
    who: nameOf(step.botId),
    botId: step.botId,
    sessionId: step.sessionId,
    givenBy: null,
    status: STEP_STATUS[step.status],
    progress: null,
    error: step.errorMessage,
    claimsMark: claimsMarkOfResult(step.output ? JSON.stringify(step.output) : null)
  })
  const parts: PelagoMatterPart[] = []
  const used = new Set<string>()
  for (const { run, steps } of workflows) {
    const level = root.kind === 'workflow' && run.runId === root.run.runId ? 0 : 1
    for (const step of steps.filter((entry) => entry.nodeKind === 'agent_step')) {
      parts.push(ofStep(step, level))
      let isBelow = false
      for (const entry of tasks) {
        isBelow = entry.level === 0 ? entry.stepId === step.stepExecId : isBelow
        if (isBelow) {
          used.add(entry.task.delegationId)
          parts.push(ofTask(entry, level + 1))
        }
      }
    }
  }
  const own = tasks.filter(({ task }) => !used.has(task.delegationId)).map((entry) => ofTask(entry))
  return [...own, ...parts].slice(0, MAX_PARTS)
}

/** The topmost parts that are open; a stop of one reaches everything below it. */
export function openTopsOf({ tasks, workflows, root }: MatterRecords): PelagoMatterDetails['stops'] {
  const open = (at: number): boolean => {
    const { task, level } = tasks[at]!
    if (OPEN_TASK_STATUSES.includes(task.status) || task.status === 'failed') {
      return true
    }
    if (task.status !== 'submitted') {
      return false
    }
    // Handed in while parts below it go on.
    for (let next = at + 1; next < tasks.length && tasks[next]!.level > level; next += 1) {
      if (OPEN_TASK_STATUSES.includes(tasks[next]!.task.status)) {
        return true
      }
    }
    return false
  }
  const tops: string[] = []
  let coveredBelow = Infinity
  tasks.forEach(({ task, level }, at) => {
    if (level > coveredBelow) {
      return
    }
    coveredBelow = Infinity
    if (open(at)) {
      tops.push(task.delegationId)
      coveredBelow = level
    }
  })
  const active = workflows
    .filter(({ run }) => run.status === 'submitted' || run.status === 'working' || run.status === 'input-required')
    .map(({ run }) => ({ runId: run.runId, title: run.pipelineName }))
  // The stop of a task ends the workflows started for it; the stop of a workflow ends the tasks of its steps.
  return root.kind === 'task'
    ? { tasks: tops, workflows: tops.length > 0 ? [] : active }
    : root.kind === 'workflow'
      ? { tasks: active.length > 0 ? [] : tops, workflows: active.slice(0, 1) }
      : { tasks: tops, workflows: active }
}
