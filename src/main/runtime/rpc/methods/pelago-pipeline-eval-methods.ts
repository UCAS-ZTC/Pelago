// RPC methods for Pelago SOP Pipeline Model-Swap Replay Eval (`pelago.pipelines.eval.*`).
import { resolveDynamicOrgBotTarget } from '../../../../shared/ztc-bots/pelago-org-tree'
import { applyModelOverridesToPipelineAst } from '../../../../shared/ztc-bots/pelago-pipeline-model-apply'
import {
  PelagoPipelineEvalApplyParams,
  PelagoPipelineEvalCompareParams,
  PelagoPipelineEvalGetParams,
  PelagoPipelineEvalListParams
} from '../../../../shared/ztc-bots/pelago-pipeline-rpc-params'
import { defineMethod, InvalidArgumentError } from '../core'
import { resolveRunCallerProvenance } from './pelago-pipeline-caller-provenance'

export const PELAGO_PIPELINE_EVAL_METHODS = [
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
      const caller = await resolveRunCallerProvenance(context, params)
      if (!caller.isOwner) {
        throw new InvalidArgumentError('Only the owner can inspect Model-Swap Eval reports.')
      }
      const report = await context.runtime.pelagoPipelines.getEvalReport(params.evalId)
      return { report }
    }
  }),

  defineMethod({
    name: 'pelago.pipelines.eval.list',
    permission: 'workspace',
    params: PelagoPipelineEvalListParams,
    handler: async (params, context) => {
      const caller = await resolveRunCallerProvenance(context, params)
      if (!caller.isOwner) {
        throw new InvalidArgumentError('Only the owner can list Model-Swap Eval reports.')
      }
      const reports = await context.runtime.pelagoPipelines.listEvalReports(
        params.pipelineId,
        params.limit
      )
      return { reports }
    }
  }),

  defineMethod({
    name: 'pelago.pipelines.eval.apply',
    permission: 'workspace',
    params: PelagoPipelineEvalApplyParams,
    handler: async (params, context) => {
      if (
        context.pairedDeviceId !== undefined ||
        context.plugin ||
        (context.callerScope && context.callerScope.kind !== 'owner')
      ) {
        throw new InvalidArgumentError(
          'Applying Model-Swap Eval overrides must be performed by the desktop owner.'
        )
      }
      const caller = await resolveRunCallerProvenance(context, params)
      if (!caller.isOwner) {
        throw new InvalidArgumentError(
          'Only the desktop owner can apply Model-Swap Eval overrides to a pipeline.'
        )
      }
      const report = await context.runtime.pelagoPipelines.getEvalReport(params.evalId)
      if (!report) {
        throw new InvalidArgumentError(`Eval report not found: ${params.evalId}`)
      }
      if (report.status !== 'completed') {
        throw new InvalidArgumentError(
          `Eval report "${report.evalId}" has not completed successfully (status: ${report.status}).`
        )
      }
      const existing = await context.runtime.pelagoPipelines.getDefinition(report.pipelineId)
      if (!existing) {
        throw new InvalidArgumentError(`Pipeline not found: ${report.pipelineId}`)
      }
      const bots = context.runtime.bots.list()
      const departments = context.runtime.pelagoOrg.listDepartmentsCached()
      const applied = applyModelOverridesToPipelineAst(existing.rootNode, report.overrides, {
        stepIds: params.stepIds,
        resolveBotId: (target) =>
          resolveDynamicOrgBotTarget(bots, target, existing.ownerBotId, departments)?.id ?? null
      })
      if (applied.updatedStepIds.length === 0) {
        throw new InvalidArgumentError(
          'Eval overrides did not match any agent steps in the current pipeline definition.'
        )
      }
      const saved = await context.runtime.pelagoPipelines.store().upsertDefinition({
        ...existing,
        rootNode: applied.rootNode,
        updatedAt: Date.now()
      })
      await context.runtime.pelagoPipelines.syncSchedule()
      const overrideLabel = report.overrides
        .map((o) => o.modelSpec || o.tier || 'override')
        .join(', ')
      const audit = await context.runtime.pelagoOrg.recordAudit({
        actorKind: 'owner',
        actorBotId: null,
        actorBotName: null,
        authorizedByBotId: null,
        delegationId: null,
        action: 'pipeline.upsert',
        targetId: saved.pipelineId,
        summary: `Applied eval ${report.evalId} (${overrideLabel}) to ${applied.updatedStepIds.length} step(s) in "${saved.name}"`,
        reason: params.reason ?? null,
        beforeJson: JSON.stringify({ pipeline: existing }),
        afterJson: JSON.stringify({ pipeline: saved })
      })
      context.runtime.notifyBotsChanged({ kinds: ['pipelines'] })
      return { pipeline: saved, updatedStepIds: applied.updatedStepIds, audit }
    }
  })
] as const
