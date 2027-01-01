// RPC methods for Pelago SOP Pipeline run startup and read queries (re-exporting run controls, evals, and workspace methods).
import { effectiveBotAuthority } from '../../../../shared/ztc-bots/pelago-org-authority'
import {
  PelagoPipelineRunGetParams,
  PelagoPipelineRunStartParams,
  PelagoPipelineRunsListParams
} from '../../../../shared/ztc-bots/pelago-pipeline-rpc-params'
import { mainSessionOf } from '../../../bots/pelago-model-routing/pelago-model-subrun-slots'
import { recordPipelineRunOriginSession } from '../../../bots/pelago-org/pelago-matter-request-grants'
import { assertBotAuthorizedForPipelineRun } from '../../../bots/pelago-pipelines/pelago-pipeline-bot-auth'
import { analyzePipelineSecurityScope } from '../../../bots/pelago-pipelines/pelago-pipeline-security-scope'
import { readZtcSharedDefaults } from '../../../bots/ztc-shared/ztc-shared-defaults-and-skills'
import { assertHostDesktopOwner, isHostDesktopOwner } from './bots-caller-gates'
import { defineMethod, InvalidArgumentError } from '../core'
import { resolveRunCallerProvenance } from './pelago-pipeline-caller-provenance'
import { PELAGO_PIPELINE_EVAL_METHODS } from './pelago-pipeline-eval-methods'
import { PELAGO_PIPELINE_RUN_CONTROL_METHODS } from './pelago-pipeline-run-control-methods'
import { redactRunForBotCaller, redactStepsForBotCaller } from './pelago-pipeline-run-redaction'
import { PELAGO_PIPELINE_WORKSPACE_METHODS } from './pelago-pipeline-workspace-methods'

export const PELAGO_PIPELINE_RUN_METHODS = [
  defineMethod({
    name: 'pelago.pipelines.run',
    permission: 'workspace',
    params: PelagoPipelineRunStartParams,
    handler: async (params, context) => {
      const caller = await resolveRunCallerProvenance(context, params)
      if (caller.isHumanCli) {
        assertHostDesktopOwner(
          context,
          'Starting a workflow as owner requires Pelago on the desktop host, not the command line.'
        )
      }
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
          ...(caller.verifiedSessionId ? { originSessionId: mainSessionOf(caller.verifiedSessionId) } : {}),
          dryRunSinks: params.dryRunSinks === true,
          modelOverrides: caller.isOwner ? (params.modelOverrides ?? []) : []
        })
        if (caller.verifiedSessionId) {
          recordPipelineRunOriginSession(run.runId, caller.verifiedSessionId)
        }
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

  ...PELAGO_PIPELINE_RUN_CONTROL_METHODS,
  ...PELAGO_PIPELINE_EVAL_METHODS,
  ...PELAGO_PIPELINE_WORKSPACE_METHODS
] as const
