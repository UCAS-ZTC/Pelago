// RPC methods for Pelago SOP Pipeline runs, controls, and human-approval gates.
import { effectiveBotAuthority } from '../../../../shared/ztc-bots/pelago-org-authority'
import type { PelagoPipelineRun } from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import {
  PelagoPipelineGateDecideParams,
  PelagoPipelineRunCancelParams,
  PelagoPipelineRunGetParams,
  PelagoPipelineRunPauseParams,
  PelagoPipelineRunResumeParams,
  PelagoPipelineRunStartParams,
  PelagoPipelineRunsListParams
} from '../../../../shared/ztc-bots/pelago-pipeline-rpc-params'
import {
  assertBotAuthorizedForPipelineRun,
  assertEmployeeMayControlRun,
  type PelagoPipelineRunControl
} from '../../../bots/pelago-pipelines/pelago-pipeline-bot-auth'
import { analyzePipelineSecurityScope } from '../../../bots/pelago-pipelines/pelago-pipeline-security-scope'
import { readZtcSharedDefaults } from '../../../bots/ztc-shared/ztc-shared-defaults-and-skills'
import { assertHostDesktopOwner, isHostDesktopOwner } from './bots-caller-gates'
import { defineMethod, InvalidArgumentError, type RpcContext } from '../core'
import { resolveRunCallerProvenance } from './pelago-pipeline-caller-provenance'
import { PELAGO_PIPELINE_EVAL_METHODS } from './pelago-pipeline-eval-methods'
import { redactRunForBotCaller, redactStepsForBotCaller } from './pelago-pipeline-run-redaction'
import { PELAGO_PIPELINE_WORKSPACE_METHODS } from './pelago-pipeline-workspace-methods'

type RunCaller = Awaited<ReturnType<typeof resolveRunCallerProvenance>>

/** The owner controls every run; an employee the ones they started. A run nobody knows is no secret to hide. */
async function assertMayControlRun(
  context: RpcContext,
  caller: RunCaller,
  runId: string,
  control: PelagoPipelineRunControl
): Promise<void> {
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

export const PELAGO_PIPELINE_RUN_METHODS = [
  defineMethod({
    name: 'pelago.pipelines.run',
    permission: 'workspace',
    params: PelagoPipelineRunStartParams,
    handler: async (params, context) => {
      const caller = await resolveRunCallerProvenance(context, params)
      const allDefs = await context.runtime.pelagoPipelines.listDefinitions(false)
      const def = allDefs.find((d) => d.pipelineId === params.pipelineId) ?? null
      const scope = def ? analyzePipelineSecurityScope(allDefs, def.rootNode, def.pipelineId) : null

      if ((caller.isOwner || context.pairedDeviceId !== undefined) && !isHostDesktopOwner(context)) {
        if (params.modelOverrides && params.modelOverrides.length > 0) {
          assertHostDesktopOwner(
            context,
            'Pipeline modelOverrides must be launched from the desktop host.'
          )
        }
        if (scope?.hasShell || scope?.hasWriteFile) {
          assertHostDesktopOwner(
            context,
            'Pipelines containing shell gates or write_file sinks must be launched from the desktop host.'
          )
        }
      }

      let botCanManageEventRules = false
      if (!caller.isOwner) {
        const [defaults, departments] = await Promise.all([
          readZtcSharedDefaults().catch(() => null),
          context.runtime.pelagoOrg.listDepartments().catch(() => [])
        ])
        const activeInPipelineSession = caller.verifiedSessionId
          ? Boolean(context.runtime.pelagoPipelines.hasActivePipelinesForSession(caller.verifiedSessionId))
          : false
        try {
          botCanManageEventRules = assertBotAuthorizedForPipelineRun({
            callerBot: caller.callerBot,
            actsForOwner: caller.actsForOwner,
            def,
            scope,
            worktreeId: params.worktreeId,
            hasModelOverrides: Boolean(params.modelOverrides && params.modelOverrides.length > 0),
            activeInPipelineSession,
            policy: defaults?.governancePolicy ?? 'approval',
            bots: context.runtime.bots.list(),
            departments
          }).botCanManageEventRules
        } catch (error) {
          throw new InvalidArgumentError(error instanceof Error ? error.message : String(error))
        }
      }

      try {
        const canInheritDefaultWs = caller.isOwner || botCanManageEventRules
        const effectiveWorktreeId =
          params.worktreeId ?? (canInheritDefaultWs ? (def?.defaultWorktreeId ?? null) : null)
        const run = await context.runtime.pelagoPipelines.engine.startRun({
          pipelineId: params.pipelineId,
          input: params.input ?? {},
          worktreeId: effectiveWorktreeId,
          triggerKind: caller.isOwner ? 'owner' : 'bot',
          provenance: caller.provenance,
          actsForOwner: caller.actsForOwner,
          initiatedByBotId: caller.callerBotId,
          dryRunSinks: params.dryRunSinks === true,
          modelOverrides: caller.isOwner ? (params.modelOverrides ?? []) : []
        })
        return { run: caller.isOwner ? run : redactRunForBotCaller(run, botCanManageEventRules) }
      } catch (error) {
        throw new InvalidArgumentError(error instanceof Error ? error.message : String(error))
      }
    }
  }),

  defineMethod({
    name: 'pelago.pipelines.runs.list',
    permission: 'workspace',
    params: PelagoPipelineRunsListParams,
    handler: async (params, context) => {
      const caller = await resolveRunCallerProvenance(context, params)
      const filter = {
        pipelineId: params.pipelineId,
        status: params.status,
        limit: params.limit
      }
      if (caller.isOwner) {
        return context.runtime.pelagoPipelines.listRunsPage(filter)
      }
      if (!caller.actsForOwner) {
        return { runs: [] }
      }
      const defaults = await readZtcSharedDefaults().catch(() => null)
      const canSeeSecrets = Boolean(
        caller.callerBot &&
          effectiveBotAuthority(caller.callerBot, defaults?.governancePolicy ?? 'approval').manageEventRules
      )
      // The unfiltered total must not be exposed to callers with scoped visibility.
      const runs = await context.runtime.pelagoPipelines.listRuns(filter)
      const activeStep = caller.verifiedSessionId
        ? await context.runtime.pelagoPipelines.findActiveStepBySession(caller.verifiedSessionId)
        : null
      return {
        runs: runs
          .filter((r) => r.initiatedByBotId === caller.callerBotId || r.runId === activeStep?.runId)
          .map((r) => redactRunForBotCaller(r, canSeeSecrets))
      }
    }
  }),

  defineMethod({
    name: 'pelago.pipelines.runs.get',
    permission: 'workspace',
    params: PelagoPipelineRunGetParams,
    handler: async (params, context) => {
      const caller = await resolveRunCallerProvenance(context, params)
      const host = context.runtime.pelagoPipelines
      const run = await host.getRun(params.runId)
      if (!run) {
        return { run: null, steps: [], trajectory: [], artifacts: [] }
      }
      if (!caller.isOwner) {
        if (!caller.actsForOwner) {
          return { run: null, steps: [], trajectory: [], artifacts: [] }
        }
        if (run.initiatedByBotId !== caller.callerBotId) {
          const activeInRun = caller.verifiedSessionId
            ? await host.isSessionActiveInPipelineRun(caller.verifiedSessionId, run.runId)
            : false
          if (!activeInRun) {
            return { run: null, steps: [], trajectory: [], artifacts: [] }
          }
        }
      }
      const [steps, trajectory, artifacts] = await Promise.all([
        host.listStepExecutions(run.runId),
        params.includeTrajectory === false ? Promise.resolve([]) : host.listTrajectory(run.runId),
        run.artifactIds.length > 0
          ? context.runtime.pelagoArtifacts.getManySummaries(run.artifactIds).catch(() => [])
          : Promise.resolve([])
      ])
      if (caller.isOwner) {
        return { run, steps, trajectory, artifacts }
      }
      const defaults = await readZtcSharedDefaults().catch(() => null)
      const canSeeAll = Boolean(
        caller.callerBot &&
          effectiveBotAuthority(caller.callerBot, defaults?.governancePolicy ?? 'approval').manageEventRules
      )
      return {
        run: redactRunForBotCaller(run, canSeeAll),
        steps: redactStepsForBotCaller(steps, caller.callerBotId, canSeeAll),
        trajectory: canSeeAll ? trajectory : [],
        artifacts
      }
    }
  }),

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
      return { run: runForCaller(caller, run) }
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
  }),

  ...PELAGO_PIPELINE_EVAL_METHODS,
  ...PELAGO_PIPELINE_WORKSPACE_METHODS
] as const
