// RPC methods for Pelago SOP Pipeline definitions (`pelago.pipelines.{list,get,upsert,toggle,delete}`).
import { randomUUID } from 'node:crypto'
import {
  collectPipelineBotTargets,
  pipelineContainsImSink,
  pipelineContainsSharedSink,
  pipelineContainsShellGate,
  validatePipelineAstStructure
} from '../../../../shared/ztc-bots/pelago-pipeline-ast-checks'
import type { PelagoPipelineDefinition } from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import {
  PelagoPipelineDeleteParams,
  PelagoPipelineGetParams,
  PelagoPipelineListParams,
  PelagoPipelineToggleParams,
  PelagoPipelineUpsertParams
} from '../../../../shared/ztc-bots/pelago-pipeline-rpc-params'
import { authorizePelagoGovernance } from '../../../bots/pelago-org/pelago-governance-runtime-auth'
import { defineMethod, InvalidArgumentError } from '../core'
import { PELAGO_PIPELINE_RUN_METHODS } from './pelago-pipeline-run-methods'

function assertDesktopOnlyForPrivilegedPipeline(
  pairedDeviceId: string | undefined,
  hasShell: boolean,
  hasIm: boolean
): void {
  if (pairedDeviceId !== undefined && (hasShell || hasIm)) {
    throw new InvalidArgumentError(
      'Pipelines containing shell gates or IM notification sinks must be managed on the desktop host.'
    )
  }
}

export const PELAGO_PIPELINE_METHODS = [
  defineMethod({
    name: 'pelago.pipelines.list',
    permission: 'workspace',
    params: PelagoPipelineListParams,
    handler: async (params, context) => {
      const pipelines = await context.runtime.pelagoPipelines.listDefinitions(
        params.enabledOnly === true
      )
      return { pipelines }
    }
  }),

  defineMethod({
    name: 'pelago.pipelines.get',
    permission: 'workspace',
    params: PelagoPipelineGetParams,
    handler: async (params, context) => {
      const pipeline = await context.runtime.pelagoPipelines.getDefinition(params.pipelineId)
      return { pipeline }
    }
  }),

  defineMethod({
    name: 'pelago.pipelines.upsert',
    permission: 'workspace',
    params: PelagoPipelineUpsertParams,
    handler: async (params, context) => {
      const astErr = validatePipelineAstStructure(params.rootNode, params.defaultState)
      if (astErr) {
        throw new InvalidArgumentError(astErr)
      }
      const pipelineId = params.pipelineId ?? `pipe_${randomUUID().replace(/-/g, '').slice(0, 8)}`
      const existing = await context.runtime.pelagoPipelines.getDefinition(pipelineId)
      const hasShell =
        pipelineContainsShellGate(params.rootNode) ||
        (existing ? pipelineContainsShellGate(existing.rootNode) : false)
      const hasIm =
        pipelineContainsImSink(params.rootNode) ||
        (existing ? pipelineContainsImSink(existing.rootNode) : false)
      const hasSharedSink =
        pipelineContainsSharedSink(params.rootNode) ||
        (existing ? pipelineContainsSharedSink(existing.rootNode) : false)
      assertDesktopOnlyForPrivilegedPipeline(context.pairedDeviceId, hasShell, hasIm)

      const targets = [
        ...new Set([
          ...collectPipelineBotTargets(params.rootNode),
          ...(existing ? collectPipelineBotTargets(existing.rootNode) : [])
        ])
      ]
      const nextOwnerBotId =
        params.ownerBotId !== undefined ? params.ownerBotId : (existing?.ownerBotId ?? null)
      const gate = await authorizePelagoGovernance(context, params, {
        action: 'pipeline.upsert',
        pipelineContainsShell: hasShell,
        pipelineContainsImSink: hasIm,
        pipelineContainsSharedSink: hasSharedSink,
        pipelineOwnerBotId: nextOwnerBotId ?? existing?.ownerBotId ?? null,
        pipelineBotTargets: targets
      })

      const now = Date.now()
      const nextDescription =
        params.description === null || params.description === ''
          ? null
          : (params.description ?? existing?.description ?? null)
      const definition: PelagoPipelineDefinition = {
        pipelineId,
        name: params.name,
        description: nextDescription,
        version: existing ? existing.version + 1 : 1,
        enabled: params.enabled ?? existing?.enabled ?? true,
        rootNode: params.rootNode,
        defaultState: params.defaultState ?? existing?.defaultState ?? {},
        maxTotalCostUsd:
          params.maxTotalCostUsd !== undefined
            ? params.maxTotalCostUsd
            : (existing?.maxTotalCostUsd ?? 2),
        maxDurationMs:
          params.maxDurationMs !== undefined
            ? params.maxDurationMs
            : (existing?.maxDurationMs ?? 10 * 60_000),
        maxConcurrentRuns: params.maxConcurrentRuns ?? existing?.maxConcurrentRuns ?? 2,
        cooldownMs: params.cooldownMs ?? existing?.cooldownMs ?? 0,
        ownerBotId: nextOwnerBotId,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now
      }

      if (gate.verdict === 'propose') {
        const proposal = await context.runtime.pelagoOrg.createProposal({
          actorBotId: gate.actorBot.id,
          actorBotName: gate.actorBot.name,
          authorizedByBotId: gate.authorizedByBotId,
          delegationId: gate.delegationId,
          action: 'pipeline.upsert',
          targetId: pipelineId,
          summary: `${existing ? 'Update' : 'Create'} SOP pipeline "${definition.name}"${hasShell ? ' (contains shell gate)' : ''}`,
          reason: params.reason ?? null,
          payloadJson: JSON.stringify({ definition })
        })
        return { pipeline: null, proposed: true, proposal }
      }

      const saved = await context.runtime.pelagoPipelines.store().upsertDefinition(definition)
      await context.runtime.pelagoOrg.recordAudit({
        actorKind: gate.actorKind,
        actorBotId: gate.actorBot?.id ?? null,
        actorBotName: gate.actorBot?.name ?? null,
        authorizedByBotId: gate.authorizedByBotId,
        delegationId: gate.delegationId,
        action: 'pipeline.upsert',
        targetId: saved.pipelineId,
        summary: `${existing ? 'Updated' : 'Created'} SOP pipeline "${saved.name}" v${saved.version}`,
        reason: params.reason ?? null,
        beforeJson: JSON.stringify({ pipeline: existing }),
        afterJson: JSON.stringify({ pipeline: saved })
      })
      context.runtime.notifyBotsChanged({ kinds: ['pipelines'] })
      return { pipeline: saved, proposed: false }
    }
  }),

  defineMethod({
    name: 'pelago.pipelines.toggle',
    permission: 'workspace',
    params: PelagoPipelineToggleParams,
    handler: async (params, context) => {
      const existing = await context.runtime.pelagoPipelines.getDefinition(params.pipelineId)
      if (!existing) {
        throw new InvalidArgumentError(`Pipeline not found: ${params.pipelineId}`)
      }
      const hasShell = pipelineContainsShellGate(existing.rootNode)
      const hasIm = pipelineContainsImSink(existing.rootNode)
      assertDesktopOnlyForPrivilegedPipeline(context.pairedDeviceId, hasShell, hasIm)
      const gate = await authorizePelagoGovernance(context, params, {
        action: 'pipeline.toggle',
        pipelineContainsShell: hasShell,
        pipelineContainsImSink: hasIm,
        pipelineContainsSharedSink: pipelineContainsSharedSink(existing.rootNode),
        pipelineOwnerBotId: existing.ownerBotId,
        pipelineBotTargets: collectPipelineBotTargets(existing.rootNode)
      })
      if (gate.verdict === 'propose') {
        const proposal = await context.runtime.pelagoOrg.createProposal({
          actorBotId: gate.actorBot.id,
          actorBotName: gate.actorBot.name,
          authorizedByBotId: gate.authorizedByBotId,
          delegationId: gate.delegationId,
          action: 'pipeline.toggle',
          targetId: existing.pipelineId,
          summary: `${params.enabled ? 'Enable' : 'Disable'} SOP pipeline "${existing.name}"`,
          reason: params.reason ?? null,
          payloadJson: JSON.stringify({ pipelineId: existing.pipelineId, enabled: params.enabled })
        })
        return { pipeline: existing, proposed: true, proposal }
      }
      const updated = await context.runtime.pelagoPipelines
        .store()
        .toggleDefinition(params.pipelineId, params.enabled)
      await context.runtime.pelagoOrg.recordAudit({
        actorKind: gate.actorKind,
        actorBotId: gate.actorBot?.id ?? null,
        actorBotName: gate.actorBot?.name ?? null,
        authorizedByBotId: gate.authorizedByBotId,
        delegationId: gate.delegationId,
        action: 'pipeline.toggle',
        targetId: existing.pipelineId,
        summary: `${params.enabled ? 'Enabled' : 'Disabled'} SOP pipeline "${existing.name}"`,
        reason: params.reason ?? null,
        beforeJson: JSON.stringify({ pipeline: existing }),
        afterJson: JSON.stringify({ pipeline: updated })
      })
      context.runtime.notifyBotsChanged({ kinds: ['pipelines'] })
      return { pipeline: updated, proposed: false }
    }
  }),

  defineMethod({
    name: 'pelago.pipelines.delete',
    permission: 'workspace',
    params: PelagoPipelineDeleteParams,
    handler: async (params, context) => {
      const existing = await context.runtime.pelagoPipelines.getDefinition(params.pipelineId)
      if (!existing) {
        return { removed: false, proposed: false }
      }
      const hasShell = pipelineContainsShellGate(existing.rootNode)
      const hasIm = pipelineContainsImSink(existing.rootNode)
      assertDesktopOnlyForPrivilegedPipeline(context.pairedDeviceId, hasShell, hasIm)
      const gate = await authorizePelagoGovernance(context, params, {
        action: 'pipeline.delete',
        pipelineContainsShell: hasShell,
        pipelineContainsImSink: hasIm,
        pipelineContainsSharedSink: pipelineContainsSharedSink(existing.rootNode),
        pipelineOwnerBotId: existing.ownerBotId,
        pipelineBotTargets: collectPipelineBotTargets(existing.rootNode)
      })
      if (gate.verdict === 'propose') {
        const proposal = await context.runtime.pelagoOrg.createProposal({
          actorBotId: gate.actorBot.id,
          actorBotName: gate.actorBot.name,
          authorizedByBotId: gate.authorizedByBotId,
          delegationId: gate.delegationId,
          action: 'pipeline.delete',
          targetId: existing.pipelineId,
          summary: `Delete SOP pipeline "${existing.name}"`,
          reason: params.reason ?? null,
          payloadJson: JSON.stringify({ pipelineId: existing.pipelineId })
        })
        return { removed: false, proposed: true, proposal }
      }
      const removed = await context.runtime.pelagoPipelines
        .store()
        .deleteDefinition(params.pipelineId)
      if (removed) {
        await context.runtime.pelagoOrg.recordAudit({
          actorKind: gate.actorKind,
          actorBotId: gate.actorBot?.id ?? null,
          actorBotName: gate.actorBot?.name ?? null,
          authorizedByBotId: gate.authorizedByBotId,
          delegationId: gate.delegationId,
          action: 'pipeline.delete',
          targetId: existing.pipelineId,
          summary: `Deleted SOP pipeline "${existing.name}"`,
          reason: params.reason ?? null,
          beforeJson: JSON.stringify({ pipeline: existing }),
          afterJson: JSON.stringify({ removed: true })
        })
        context.runtime.notifyBotsChanged({ kinds: ['pipelines'] })
      }
      return { removed, proposed: false }
    }
  }),

  ...PELAGO_PIPELINE_RUN_METHODS
] as const
