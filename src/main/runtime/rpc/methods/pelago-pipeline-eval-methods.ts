// RPC methods for Pelago SOP Pipeline Model-Swap Replay Eval (`pelago.pipelines.eval.*`).
import { resolveDynamicOrgBotTarget } from '../../../../shared/ztc-bots/pelago-org-tree'
import type { PelagoPipelineDefinition } from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import {
  applyModelOverridesAcrossPipelines,
  type PipelineOverrideApplyPlanEntry
} from '../../../../shared/ztc-bots/pelago-pipeline-model-apply'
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
      const store = context.runtime.pelagoPipelines.store()
      const allDefs = await store.listDefinitions(false)
      const existing =
        allDefs.find((d) => d.pipelineId === report.pipelineId) ??
        (await context.runtime.pelagoPipelines.getDefinition(report.pipelineId))
      if (!existing) {
        throw new InvalidArgumentError(`Pipeline not found: ${report.pipelineId}`)
      }
      const defsForPlan = allDefs.some((d) => d.pipelineId === existing.pipelineId)
        ? allDefs
        : [existing, ...allDefs]
      const bots = context.runtime.bots.list()
      const departments = context.runtime.pelagoOrg.listDepartmentsCached()
      const plan = applyModelOverridesAcrossPipelines(
        existing.pipelineId,
        defsForPlan,
        report.overrides,
        {
          stepIds: params.stepIds,
          resolveBotId: (target, ownerBotId) =>
            resolveDynamicOrgBotTarget(bots, target, ownerBotId, departments)?.id ?? null
        }
      )
      if (plan.totalUpdatedSteps === 0) {
        throw new InvalidArgumentError(
          'Eval overrides did not match any agent steps in the current pipeline or its referenced subpipelines.'
        )
      }
      const targetsToSave: PipelineOverrideApplyPlanEntry[] = []
      if (plan.rootPlan && plan.rootPlan.updatedStepIds.length > 0) {
        targetsToSave.push(plan.rootPlan)
      }
      for (const child of plan.childPlans) {
        if (child.updatedStepIds.length > 0) {
          targetsToSave.push(child)
        }
      }
      const now = Date.now()
      const nextDefs: PelagoPipelineDefinition[] = targetsToSave.map((entry) => ({
        ...entry.pipeline,
        rootNode: entry.rootNode,
        updatedAt: now
      }))
      let savedDefs: PelagoPipelineDefinition[]
      if (typeof store.upsertDefinitionsAtomic === 'function') {
        savedDefs = await store.upsertDefinitionsAtomic(nextDefs)
      } else {
        savedDefs = []
        try {
          for (const def of nextDefs) {
            savedDefs.push(await store.upsertDefinition(def))
          }
        } catch (err) {
          for (let i = savedDefs.length - 1; i >= 0; i -= 1) {
            const orig = targetsToSave[i]?.pipeline
            if (orig) {
              await store.upsertDefinition(orig).catch(() => undefined)
            }
          }
          throw err
        }
      }
      await context.runtime.pelagoPipelines.syncSchedule()
      const overrideLabel = report.overrides
        .map((o) => o.modelSpec || o.tier || 'override')
        .join(', ')
      const savedById = new Map(savedDefs.map((d) => [d.pipelineId, d]))
      const savedRoot = savedById.get(existing.pipelineId) ?? existing
      let primaryAudit: Awaited<ReturnType<typeof context.runtime.pelagoOrg.recordAudit>> | null =
        null
      for (const entry of targetsToSave) {
        const after = savedById.get(entry.pipeline.pipelineId) ?? entry.pipeline
        const audit = await context.runtime.pelagoOrg.recordAudit({
          actorKind: 'owner',
          actorBotId: null,
          actorBotName: null,
          authorizedByBotId: null,
          delegationId: null,
          action: 'pipeline.upsert',
          targetId: after.pipelineId,
          summary: `Applied eval ${report.evalId} (${overrideLabel}) to ${entry.updatedStepIds.length} step(s) in "${after.name}"`,
          reason: params.reason ?? null,
          beforeJson: JSON.stringify({ pipeline: entry.pipeline }),
          afterJson: JSON.stringify({ pipeline: after })
        })
        if (entry.isRoot || !primaryAudit) {
          primaryAudit = audit
        }
      }
      context.runtime.notifyBotsChanged({ kinds: ['pipelines'] })
      const updatedPipelines = targetsToSave.map((entry) => {
        const after = savedById.get(entry.pipeline.pipelineId) ?? entry.pipeline
        return {
          pipelineId: after.pipelineId,
          name: after.name,
          version: after.version,
          updatedStepIds: entry.updatedStepIds
        }
      })
      return {
        pipeline: savedRoot,
        updatedStepIds: plan.updatedLabels,
        updatedPipelines,
        audit: primaryAudit
      }
    }
  })
] as const
