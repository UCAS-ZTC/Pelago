// RPC methods for Pelago SOP Pipeline runs, controls, gate approvals, and Model-Swap Replay Eval.
import { effectiveBotAuthority } from '../../../../shared/ztc-bots/pelago-org-authority'
import {
  pipelineContainsImSink,
  pipelineContainsShellGate
} from '../../../../shared/ztc-bots/pelago-pipeline-ast-checks'
import {
  PelagoPipelineEvalCompareParams,
  PelagoPipelineEvalGetParams,
  PelagoPipelineEvalListParams,
  PelagoPipelineGateDecideParams,
  PelagoPipelineRunCancelParams,
  PelagoPipelineRunGetParams,
  PelagoPipelineRunPauseParams,
  PelagoPipelineRunResumeParams,
  PelagoPipelineRunStartParams,
  PelagoPipelineRunsListParams
} from '../../../../shared/ztc-bots/pelago-pipeline-rpc-params'
import { botTurnFor } from '../../../bots/bot-turn-for'
import {
  isLocalHumanCliCaller,
  resolveCallerBotFromRpc
} from '../../../bots/pelago-org/pelago-governance-runtime-auth'
import { readZtcSharedDefaults } from '../../../bots/ztc-shared/ztc-shared-defaults-and-skills'
import { defineMethod, InvalidArgumentError } from '../core'

async function resolveRunCallerProvenance(
  context: Parameters<Parameters<typeof defineMethod>[0]['handler']>[1],
  params: { callerSessionId?: string; botToken?: string }
) {
  const resolved = resolveCallerBotFromRpc(context, params)
  const isHumanCli = isLocalHumanCliCaller(context, params, resolved)
  const isOwner = !resolved.isAgent || isHumanCli
  if (!isOwner && !resolved.callerBot) {
    throw new InvalidArgumentError(
      'Pipeline execution requires the owner desktop/CLI or a verified local bot session.'
    )
  }
  const turnActsForOwner =
    !isOwner && resolved.callerBot && resolved.verifiedSessionId
      ? (await botTurnFor(context.runtime, resolved.verifiedSessionId, {
          verifiedSessionId: resolved.verifiedSessionId
        })) === 'owner'
      : false
  const actsForOwner = isOwner || turnActsForOwner
  return {
    isOwner,
    actsForOwner,
    provenance: actsForOwner ? ('owner' as const) : ('external' as const),
    callerBot: resolved.callerBot,
    callerBotId: resolved.callerBot?.id ?? null,
    verifiedSessionId: resolved.verifiedSessionId ?? null
  }
}

export const PELAGO_PIPELINE_RUN_METHODS = [
  defineMethod({
    name: 'pelago.pipelines.run',
    permission: 'workspace',
    params: PelagoPipelineRunStartParams,
    handler: async (params, context) => {
      const caller = await resolveRunCallerProvenance(context, params)
      if (!caller.isOwner) {
        if (params.modelOverrides && params.modelOverrides.length > 0) {
          throw new InvalidArgumentError('Only the owner can pass modelOverrides to pipeline runs.')
        }
        const def = await context.runtime.pelagoPipelines.getDefinition(params.pipelineId)
        if (
          def &&
          (pipelineContainsShellGate(def.rootNode) || pipelineContainsImSink(def.rootNode))
        ) {
          const defaults = await readZtcSharedDefaults().catch(() => null)
          const policy = defaults?.governancePolicy ?? 'balanced'
          const auth = caller.callerBot ? effectiveBotAuthority(caller.callerBot, policy) : null
          if (!caller.actsForOwner || !auth?.manageEventRules) {
            throw new InvalidArgumentError(
              'Pipelines with shell gates or IM push sinks require owner authorization.'
            )
          }
        }
      }
      try {
        const run = await context.runtime.pelagoPipelines.engine.startRun({
          pipelineId: params.pipelineId,
          input: params.input ?? {},
          worktreeId: params.worktreeId ?? null,
          triggerKind: caller.isOwner ? 'owner' : 'bot',
          provenance: caller.provenance,
          actsForOwner: caller.actsForOwner,
          initiatedByBotId: caller.callerBotId,
          dryRunSinks: params.dryRunSinks === true,
          modelOverrides: caller.isOwner ? (params.modelOverrides ?? []) : []
        })
        return { run }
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
      const runs = await context.runtime.pelagoPipelines.listRuns({
        pipelineId: params.pipelineId,
        status: params.status,
        limit: params.limit
      })
      if (caller.isOwner) {
        return { runs }
      }
      const activeStep = caller.verifiedSessionId
        ? await context.runtime.pelagoPipelines.findActiveStepBySession(caller.verifiedSessionId)
        : null
      return {
        runs: runs.filter(
          (r) => r.initiatedByBotId === caller.callerBotId || r.runId === activeStep?.runId
        )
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
      if (!caller.isOwner && run.initiatedByBotId !== caller.callerBotId) {
        const activeInRun = caller.verifiedSessionId
          ? await host.isSessionActiveInPipelineRun(caller.verifiedSessionId, run.runId)
          : false
        if (!activeInRun) {
          return { run: null, steps: [], trajectory: [], artifacts: [] }
        }
      }
      const [steps, trajectory, artifacts] = await Promise.all([
        host.listStepExecutions(run.runId),
        params.includeTrajectory === false ? Promise.resolve([]) : host.listTrajectory(run.runId),
        run.artifactIds.length > 0
          ? context.runtime.pelagoArtifacts.getManySummaries(run.artifactIds).catch(() => [])
          : Promise.resolve([])
      ])
      return { run, steps, trajectory, artifacts }
    }
  }),

  defineMethod({
    name: 'pelago.pipelines.runs.pause',
    permission: 'workspace',
    params: PelagoPipelineRunPauseParams,
    handler: async (params, context) => {
      const caller = await resolveRunCallerProvenance(context, params)
      if (!caller.isOwner) {
        throw new InvalidArgumentError('Only the owner can pause a running SOP pipeline.')
      }
      const run = await context.runtime.pelagoPipelines.engine.pauseRun(
        params.runId,
        params.interrupt === true
      )
      return { run }
    }
  }),

  defineMethod({
    name: 'pelago.pipelines.runs.resume',
    permission: 'workspace',
    params: PelagoPipelineRunResumeParams,
    handler: async (params, context) => {
      const caller = await resolveRunCallerProvenance(context, params)
      if (!caller.isOwner) {
        throw new InvalidArgumentError('Only the owner can resume a paused SOP pipeline.')
      }
      try {
        const run = await context.runtime.pelagoPipelines.engine.resumeRun(
          params.runId,
          params.note
        )
        return { run }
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
      if (!caller.isOwner) {
        throw new InvalidArgumentError('Only the owner can cancel a running SOP pipeline.')
      }
      const run = await context.runtime.pelagoPipelines.engine.cancelRun(
        params.runId,
        params.reason
      )
      return { run }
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
      const run = await context.runtime.pelagoPipelines.engine.decideGate(
        params.runId,
        params.decision,
        params.note
      )
      return { run }
    }
  }),

  defineMethod({
    name: 'pelago.pipelines.eval.compare',
    permission: 'workspace',
    params: PelagoPipelineEvalCompareParams,
    handler: async (params, context) => {
      if (context.pairedDeviceId !== undefined) {
        throw new InvalidArgumentError(
          'Model-Swap Replay Evaluations must be launched from the desktop host.'
        )
      }
      const caller = await resolveRunCallerProvenance(context, params)
      if (!caller.isOwner) {
        throw new InvalidArgumentError('Only the owner can run Model-Swap Replay Evaluations.')
      }
      try {
        const report = await context.runtime.pelagoPipelines.evalRunner.startComparison({
          pipelineId: params.pipelineId,
          baselineRunIds: params.baselineRunIds,
          overrides: params.overrides,
          skipShellGates: params.skipShellGates,
          actsForOwner: caller.actsForOwner,
          initiatedByBotId: caller.callerBotId
        })
        return { report }
      } catch (error) {
        throw new InvalidArgumentError(error instanceof Error ? error.message : String(error))
      }
    }
  }),

  defineMethod({
    name: 'pelago.pipelines.eval.get',
    permission: 'workspace',
    params: PelagoPipelineEvalGetParams,
    handler: async (params, context) => {
      const report = await context.runtime.pelagoPipelines.getEvalReport(params.evalId)
      return { report }
    }
  }),

  defineMethod({
    name: 'pelago.pipelines.eval.list',
    permission: 'workspace',
    params: PelagoPipelineEvalListParams,
    handler: async (params, context) => {
      const reports = await context.runtime.pelagoPipelines.listEvalReports(
        params.pipelineId,
        params.limit
      )
      return { reports }
    }
  })
] as const
