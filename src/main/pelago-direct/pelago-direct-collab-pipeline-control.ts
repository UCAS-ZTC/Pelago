// What an employee may do with a run they started and with a plan they handed in, and what tools a colleague has.
import type { Bot } from '../../shared/bot-types'
import { managerMayReadEmployee } from '../../shared/ztc-bots/pelago-org-authority'
import {
  assertEmployeeMayControlRun,
  type PelagoPipelineRunControl
} from '../bots/pelago-pipelines/pelago-pipeline-bot-auth'
import {
  confirmWorkflowDraft,
  discardWorkflowDraft,
  tryWorkflowDraft,
  type WorkflowDraftAnswer
} from '../bots/pelago-pipelines/pelago-workflow-draft-answer'
import { readInstalledOwnTools } from '../bots/pelago-pipelines/pelago-workflow-own-tools'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { resolveOwnerWorkflowLocale } from './pelago-direct-collab-pipeline-create'
import { resolveEmployeeByName } from './pelago-direct-collab-pipeline-create-format'

export async function controlCollabPipelineRun(
  runtime: OrcaRuntimeService,
  callerBot: Bot,
  input: { runId: string; control: PelagoPipelineRunControl }
): Promise<Record<string, unknown>> {
  const { runId, control } = input
  const run = await runtime.pelagoPipelines.getRun(runId)
  if (!run) {
    throw new Error(`Run not found: ${runId}`)
  }
  // The collaboration bridge lets only turns through that act for the owner.
  assertEmployeeMayControlRun({ bot: callerBot, actsForOwner: true, run, control })
  const { engine } = runtime.pelagoPipelines
  const after =
    control === 'cancel'
      ? await engine.cancelRun(runId, `Canceled by ${callerBot.name}.`)
      : control === 'pause'
        ? await engine.pauseRun(runId)
        : await engine.resumeRun(runId)
  return {
    ok: true,
    runId,
    status: after?.status ?? null,
    ...(control === 'pause' && after?.status === 'working'
      ? { note: 'It pauses once the step in progress is done.' }
      : {})
  }
}

/** An employee passes on what the owner answered in the chat of the plan; the host checks that they did. */
export async function answerCollabWorkflowPlan(
  runtime: OrcaRuntimeService,
  callerBot: Bot,
  sessionId: string,
  input: { pipelineId: string; revision: number; answer: WorkflowDraftAnswer }
): Promise<Record<string, unknown>> {
  const { pipelineId, revision, answer } = input
  const by = { kind: 'employee' as const, bot: callerBot, sessionId }
  switch (answer) {
    case 'confirm': {
      const pipeline = await confirmWorkflowDraft(runtime, {
        pipelineId,
        revision,
        by,
        source: 'employee_chat'
      })
      return {
        ok: true,
        pipelineId,
        name: pipeline.name,
        version: pipeline.version,
        active: pipeline.enabled,
        nextRunAt: runtime.pelagoPipelines.scheduler.getNextRunAt(pipelineId)
      }
    }
    case 'trial':
      return {
        ok: true,
        runId: await tryWorkflowDraft(runtime, { pipelineId, revision, by }),
        note: 'One trial run has started; nothing was switched on. Its report comes into this chat by itself.'
      }
    case 'discard':
      await discardWorkflowDraft(runtime, { pipelineId, revision, by })
      return { ok: true, discarded: true, pipelineId }
  }
}

/** The tools the owner added that this colleague can use, with what each can do. */
export async function listCollabOwnTools(
  runtime: OrcaRuntimeService,
  callerBot: Bot,
  employeeName: string
): Promise<Record<string, unknown>> {
  const bots = runtime.bots.list()
  const employee = resolveEmployeeByName(bots, employeeName, resolveOwnerWorkflowLocale(runtime))
  const departments = await runtime.pelagoOrg.listDepartments().catch(() => [])
  if (
    employee.id !== callerBot.id &&
    !managerMayReadEmployee(callerBot, employee, bots, departments)
  ) {
    throw new Error(`You may only look at your own tools and those of the people you lead.`)
  }
  const installed = await readInstalledOwnTools(runtime, employee)
  return {
    employee: employee.name,
    mcp: installed.servers.map(({ name, operations }) => ({
      name,
      operations: operations.map(({ name: operation, does, changesThings }) => ({
        name: operation,
        does,
        changesThings
      }))
    })),
    skills: installed.skills,
    ...(installed.unreachable.length > 0 ? { notAnswering: installed.unreachable } : {})
  }
}
