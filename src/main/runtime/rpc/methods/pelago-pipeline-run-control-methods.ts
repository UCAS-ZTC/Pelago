// RPC methods for controlling Pelago SOP Pipeline runs and deciding human-approval gates.
import type { PelagoPipelineRun } from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import {
  PelagoPipelineGateDecideParams,
  PelagoPipelineRunCancelParams,
  PelagoPipelineRunPauseParams,
  PelagoPipelineRunResumeParams
} from '../../../../shared/ztc-bots/pelago-pipeline-rpc-params'
import {
  assertEmployeeMayControlRun,
  type PelagoPipelineRunControl
} from '../../../bots/pelago-pipelines/pelago-pipeline-bot-auth'
import { analyzePipelineSecurityScope } from '../../../bots/pelago-pipelines/pelago-pipeline-security-scope'
import { runStopResult } from '../../../bots/pelago-pipelines/pelago-pipeline-stop-results'
import { defineMethod, InvalidArgumentError, type RpcContext } from '../core'
import { assertHostDesktopOwner, isHostDesktopOwner } from './bots-caller-gates'
import { resolveRunCallerProvenance } from './pelago-pipeline-caller-provenance'
import { redactRunForBotCaller } from './pelago-pipeline-run-redaction'

type RunCaller = Awaited<ReturnType<typeof resolveRunCallerProvenance>>

/** The owner controls every run; an employee the ones they started. A run nobody knows is no secret to hide. */
async function assertMayControlRun(
  context: RpcContext,
  caller: RunCaller,
  runId: string,
  control: PelagoPipelineRunControl
): Promise<void> {
  if (caller.isHumanCli) {
    assertHostDesktopOwner(
      context,
      'Controlling a workflow run as owner requires Pelago on the desktop host, not the command line.'
    )
  }
  if (caller.isOwner) {
    return
  }
  const run = await context.runtime.pelagoPipelines.getRun(runId)
  if (!run) {
    return
  }
  try {
    assertEmployeeMayControlRun({
      bot: caller.callerBot,
      actsForOwner: caller.actsForOwner,
      run,
      control
    })
  } catch (error) {
    throw new InvalidArgumentError(error instanceof Error ? error.message : String(error))
  }
}

/** The definition a run goes on with: a trial's own copy, else the saved workflow. */
async function scopeOfRun(context: RpcContext, runId: string) {
  const { pelagoPipelines } = context.runtime
  const run = await pelagoPipelines.getRun(runId)
  if (!run) {
    return null
  }
  const allDefs = await pelagoPipelines.listDefinitions(false)
  const def =
    run.cursor.trialOfRevision === undefined
      ? (allDefs.find((d) => d.pipelineId === run.pipelineId) ?? null)
      : await pelagoPipelines.getDefinitionForRun(runId)
  return def ? analyzePipelineSecurityScope(allDefs, def.rootNode, def.pipelineId) : null
}

/** What an employee who controls a run gets back of it. */
function runForCaller<T extends PelagoPipelineRun | null>(caller: RunCaller, run: T): T {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the redaction keeps the run's type.
  return run && !caller.isOwner ? (redactRunForBotCaller(run, false) as T) : run
}

export const PELAGO_PIPELINE_RUN_CONTROL_METHODS = [
  defineMethod({
    name: 'pelago.pipelines.runs.pause',
    permission: 'workspace',
    params: PelagoPipelineRunPauseParams,
    handler: async (params, context) => {
      const caller = await resolveRunCallerProvenance(context, params)
      await assertMayControlRun(context, caller, params.runId, 'pause')
      const run = await context.runtime.pelagoPipelines.engine.pauseRun(
        params.runId,
        params.interrupt === true
      )
      return { run: runForCaller(caller, run) }
    }
  }),

  defineMethod({
    name: 'pelago.pipelines.runs.resume',
    permission: 'workspace',
    params: PelagoPipelineRunResumeParams,
    handler: async (params, context) => {
      const caller = await resolveRunCallerProvenance(context, params)
      await assertMayControlRun(context, caller, params.runId, 'resume')
      if (caller.isOwner && !isHostDesktopOwner(context)) {
        const scope = await scopeOfRun(context, params.runId)
        if (scope?.hasShell || scope?.hasWriteFile) {
          assertHostDesktopOwner(
            context,
            'Pipelines containing shell gates or write_file sinks must be resumed from the desktop host.'
          )
        }
      }
      try {
        const run = await context.runtime.pelagoPipelines.engine.resumeRun(
          params.runId,
          params.note
        )
        return { run: runForCaller(caller, run) }
      } catch (error) {
        throw new InvalidArgumentError(error instanceof Error ? error.message : String(error))
      }
    }
  }),

  defineMethod({
    name: 'pelago.pipelines.runs.cancel',
    permission: 'workspace',
    params: PelagoPipelineRunCancelParams,
    handler: async (params, context) => {
      const caller = await resolveRunCallerProvenance(context, params)
      await assertMayControlRun(context, caller, params.runId, 'cancel')
      const run = await context.runtime.pelagoPipelines.engine.cancelRun(
        params.runId,
        params.reason ?? (caller.isOwner ? undefined : `Canceled by ${caller.callerBot?.name}.`)
      )
      const stop = runStopResult(params.runId)
      return { run: runForCaller(caller, run), ...(stop && caller.isOwner ? { stop } : {}) }
    }
  }),

  defineMethod({
    name: 'pelago.pipelines.runs.decideGate',
    permission: 'workspace',
    params: PelagoPipelineGateDecideParams,
    handler: async (params, context) => {
      const caller = await resolveRunCallerProvenance(context, params)
      if (!caller.isOwner) {
        throw new InvalidArgumentError('Only the owner can approve or reject a pipeline gate.')
      }
      if (caller.isHumanCli) {
        assertHostDesktopOwner(
          context,
          'Approving or rejecting a workflow gate requires Pelago on the desktop host, not the command line.'
        )
      }
      if (!isHostDesktopOwner(context) && params.decision === 'approved') {
        const scope = await scopeOfRun(context, params.runId)
        if (scope?.hasShell || scope?.hasWriteFile) {
          assertHostDesktopOwner(
            context,
            'Pipelines containing shell gates or write_file sinks must be approved from the desktop host.'
          )
        }
      }
      const run = await context.runtime.pelagoPipelines.engine.decideGate(
        params.runId,
        params.decision,
        params.note
      )
      return { run }
    }
  })
] as const
