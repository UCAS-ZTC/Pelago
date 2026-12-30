// What each step of a running workflow really called. The host writes it where a call is made, so an employee
// who only says they used a tool leaves no trace here. Kept in memory while the step runs, then on the step.
import { BoundedMap } from '../../../shared/collections/bounded-map'
import type { PelagoWorkflowToolUse } from '../../../shared/ztc-bots/pelago-workflow-plan'

export type WorkflowStepSession = {
  stepExecId: string
  runId: string
  nodeId: string
  botId: string
}

export type StepToolCall = Pick<PelagoWorkflowToolUse, 'kind' | 'name' | 'operation'> & {
  /** What went wrong, in short; absent when the call succeeded. */
  error?: string
  /** What the owner's tool answered; the start of it is kept as proof for whoever checks the step. */
  answer?: string
}

type StepRecord = {
  uses: Map<string, PelagoWorkflowToolUse>
  uncounted: boolean
  subAgentModels: Set<string>
}

const MAX_STEPS = 256
const MAX_USES = 40
const MAX_ERROR_CHARS = 200
const MAX_ANSWER_CHARS = 300

const sessions = new Map<string, WorkflowStepSession>()
const records = new BoundedMap<string, StepRecord>({ maxEntries: MAX_STEPS })

function recordOf(stepExecId: string): StepRecord {
  let record = records.get(stepExecId)
  if (!record) {
    record = { uses: new Map(), uncounted: false, subAgentModels: new Set() }
    records.set(stepExecId, record)
  }
  return record
}

/** From here on the step is counted, also when it needs no chat of its own. */
export function openStepRecord(stepExecId: string): void {
  recordOf(stepExecId)
}

export function openStepSession(sessionId: string, step: WorkflowStepSession): void {
  sessions.set(sessionId, step)
  recordOf(step.stepExecId)
}

export function closeStepSession(sessionId: string): void {
  sessions.delete(sessionId)
}

/** The step a chat works on right now; null for every other chat. */
export function stepOfSession(sessionId: string): WorkflowStepSession | null {
  return sessions.get(sessionId) ?? null
}

export function recordStepToolCall(stepExecId: string, call: StepToolCall, at = Date.now()): void {
  const { uses } = recordOf(stepExecId)
  const key = JSON.stringify([call.kind, call.name, call.operation])
  const known = uses.get(key)
  if (!known && uses.size >= MAX_USES) {
    return
  }
  const failed = call.error === undefined ? 0 : 1
  const lastAnswer = call.answer?.replace(/\s+/g, ' ').trim().slice(0, MAX_ANSWER_CHARS) || known?.lastAnswer
  uses.set(key, {
    kind: call.kind,
    name: call.name,
    operation: call.operation,
    calls: (known?.calls ?? 0) + 1,
    failed: (known?.failed ?? 0) + failed,
    firstAt: known?.firstAt ?? at,
    lastAt: at,
    lastError:
      call.error === undefined ? (known?.lastError ?? null) : call.error.slice(0, MAX_ERROR_CHARS),
    ...(lastAnswer ? { lastAnswer } : {})
  })
}

/** This step's employee runs on a program whose calls the host cannot see. */
export function markStepUncounted(stepExecId: string): void {
  recordOf(stepExecId).uncounted = true
}

/** The employee started a sub-agent from the chat of a step; which model it ran on. */
export function recordStepSubAgent(sessionId: string | undefined, model: string): void {
  const step = sessionId ? stepOfSession(sessionId) : null
  if (step) {
    recordOf(step.stepExecId).subAgentModels.add(model)
  }
}

export type StepCalls = {
  /** Null: nobody could count. */
  toolUses: PelagoWorkflowToolUse[] | null
  subAgentModels: string[] | null
}

export function callsOfStep(stepExecId: string): StepCalls {
  const record = records.get(stepExecId)
  return {
    toolUses: !record || record.uncounted ? null : [...record.uses.values()],
    subAgentModels: record?.subAgentModels.size ? [...record.subAgentModels] : null
  }
}
