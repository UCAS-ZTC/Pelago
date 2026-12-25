// RPC methods for Pelago SOP Pipeline schedule, toggle, and delete mutations.
import {
  PelagoPipelineDeleteParams,
  PelagoPipelineScheduleSetParams,
  PelagoPipelineToggleParams
} from '../../../../shared/ztc-bots/pelago-pipeline-rpc-params'
import {
  authorizePelagoGovernance,
  resolveCallerBotFromRpc
} from '../../../bots/pelago-org/pelago-governance-runtime-auth'
import { PELAGO_MAX_SCHEDULED_PIPELINES } from '../../../bots/pelago-pipelines/pelago-pipeline-scheduler'
import {
  analyzePipelineSecurityScope,
  isReferencedByScheduledPipeline,
  isReferencedByTrustedToolEventRule
} from '../../../bots/pelago-pipelines/pelago-pipeline-security-scope'
import { defineMethod, InvalidArgumentError, type RpcContext } from '../core'
import { assertHostDesktopOwner } from './bots-caller-gates'

function isVerifiedLocalBotForGovernanceProposal(
  context: RpcContext,
  callerFields?: { callerSessionId?: string; botToken?: string }
): boolean {
  if (context.pairedDeviceId !== undefined || Boolean(context.plugin)) {
    return false
  }
  const resolved = resolveCallerBotFromRpc(context, callerFields ?? {})
  return resolved.isAgent && Boolean(resolved.callerBot)
}

export function assertDesktopOnlyForPrivilegedPipeline(
  context: RpcContext,
  flags: {
    hasShell: boolean
    hasWriteFile?: boolean
    hasIm: boolean
    hasSchedule: boolean
    hasRemote: boolean
  },
  callerFields?: { callerSessionId?: string; botToken?: string }
): void {
  if (!(flags.hasShell || flags.hasWriteFile || flags.hasIm || flags.hasSchedule || flags.hasRemote)) {
    return
  }
  // Verified local bots continue to authorizePelagoGovernance, which forces Mode A/B/C approval proposals.
  if (isVerifiedLocalBotForGovernanceProposal(context, callerFields)) {
    return
  }
  assertHostDesktopOwner(
    context,
    'Pipelines containing shell gates, write_file sinks, IM sinks, remote A2A steps, or autonomous schedules must be managed on the desktop host.'
  )
}

export const PELAGO_PIPELINE_SCHEDULE_METHODS = [
  defineMethod({
    name: 'pelago.pipelines.schedule.set',
    permission: 'workspace',
    params: PelagoPipelineScheduleSetParams,
    handler: async (params, context) => {
      if (!isVerifiedLocalBotForGovernanceProposal(context, params)) {
        assertHostDesktopOwner(
          context,
          'Pipeline schedules must be configured on the desktop host.'
        )
      }
      const allDefs = await context.runtime.pelagoPipelines.listDefinitions(false)
      const existing = allDefs.find((d) => d.pipelineId === params.pipelineId) ?? null
      if (!existing) {
        throw new InvalidArgumentError(`Pipeline not found: ${params.pipelineId}`)
      }
      if (params.schedule?.enabled === true && !existing.schedule?.enabled) {
        const currentEnabledCount = allDefs.filter((d) => d.schedule?.enabled === true).length
        if (currentEnabledCount >= PELAGO_MAX_SCHEDULED_PIPELINES) {
          throw new InvalidArgumentError(
            `Maximum number of scheduled pipelines (${PELAGO_MAX_SCHEDULED_PIPELINES}) reached.`
          )
        }
      }

      const scope = analyzePipelineSecurityScope(allDefs, existing.rootNode, existing.pipelineId)
      const gate = await authorizePelagoGovernance(context, params, {
        action: 'pipeline.upsert',
        pipelineContainsShell: scope.hasShell,
        pipelineContainsWriteFile: scope.hasWriteFile,
        pipelineContainsImSink: scope.hasIm,
        pipelineContainsSharedSink: scope.hasSharedSink,
        pipelineContainsSchedule: Boolean(params.schedule || existing.schedule),
        pipelineContainsSubpipeline: scope.hasSubpipeline,
        pipelineContainsRemoteAgent: scope.hasRemote,
        pipelineHasUnresolvedSubpipeline: scope.unresolvedChildIds.length > 0,
        pipelineOwnerBotId: existing.ownerBotId,
        pipelineExistingOwnerBotId: existing.ownerBotId,
        pipelineBotTargets: scope.botTargets
      })

      if (gate.verdict === 'propose') {
        const proposal = await context.runtime.pelagoOrg.createProposal({
          actorBotId: gate.actorBot.id,
          actorBotName: gate.actorBot.name,
          authorizedByBotId: gate.authorizedByBotId,
          delegationId: gate.delegationId,
          action: 'pipeline.upsert',
          targetId: existing.pipelineId,
          summary: `${params.schedule?.enabled ? `Schedule (${params.schedule.cron})` : 'Update/clear schedule for'} SOP pipeline "${existing.name}"`,
          reason: params.reason ?? null,
          payloadJson: JSON.stringify({
            schedulePatch: true,
            pipelineId: existing.pipelineId,
            expectedVersion: existing.version,
            schedule: params.schedule
          })
        })
        return { pipeline: existing, nextRunAt: null, proposed: true, proposal }
      }

      const updated = await context.runtime.pelagoPipelines
        .store()
        .setDefinitionSchedule(params.pipelineId, params.schedule)
      await context.runtime.pelagoPipelines.syncSchedule()
      const nextRunAt = context.runtime.pelagoPipelines.scheduler.getNextRunAt(params.pipelineId)
      await context.runtime.pelagoOrg.recordAudit({
        actorKind: gate.actorKind,
        actorBotId: gate.actorBot?.id ?? null,
        actorBotName: gate.actorBot?.name ?? null,
        authorizedByBotId: gate.authorizedByBotId,
        delegationId: gate.delegationId,
        action: 'pipeline.upsert',
        targetId: existing.pipelineId,
        summary: `${params.schedule?.enabled ? `Scheduled (${params.schedule.cron})` : 'Disabled schedule for'} SOP pipeline "${existing.name}"`,
        reason: params.reason ?? null,
        beforeJson: JSON.stringify({ pipeline: existing }),
        afterJson: JSON.stringify({ pipeline: updated })
      })
      context.runtime.notifyBotsChanged({ kinds: ['pipelines'] })
      return { pipeline: updated, nextRunAt, proposed: false }
    }
  }),

  defineMethod({
    name: 'pelago.pipelines.toggle',
    permission: 'workspace',
    params: PelagoPipelineToggleParams,
    handler: async (params, context) => {
      const allDefs = await context.runtime.pelagoPipelines.listDefinitions(false)
      const existing = allDefs.find((d) => d.pipelineId === params.pipelineId) ?? null
      if (!existing) {
        throw new InvalidArgumentError(`Pipeline not found: ${params.pipelineId}`)
      }
      const scope = analyzePipelineSecurityScope(allDefs, existing.rootNode, existing.pipelineId)
      const exposedByA2a = await context.runtime.pelagoA2a.isPipelineExposed(
        allDefs,
        existing.pipelineId
      )
      const eventRulesForScope = await context.runtime.ztcEvents.engine
        .listRules()
        .catch(() => null)
      const referencedByTrustedRule =
        eventRulesForScope === null
          ? true
          : isReferencedByTrustedToolEventRule(eventRulesForScope, allDefs, existing.pipelineId)
      const hasSchedule = Boolean(
        existing.schedule ||
        isReferencedByScheduledPipeline(allDefs, existing.pipelineId) ||
        exposedByA2a ||
        referencedByTrustedRule
      )
      assertDesktopOnlyForPrivilegedPipeline(
        context,
        {
          hasShell: scope.hasShell,
          hasWriteFile: scope.hasWriteFile,
          hasIm: scope.hasIm,
          hasSchedule,
          hasRemote: scope.hasRemote
        },
        params
      )
      const gate = await authorizePelagoGovernance(context, params, {
        action: 'pipeline.toggle',
        pipelineContainsShell: scope.hasShell,
        pipelineContainsWriteFile: scope.hasWriteFile,
        pipelineContainsImSink: scope.hasIm,
        pipelineContainsSharedSink: scope.hasSharedSink,
        pipelineContainsSchedule: hasSchedule,
        pipelineContainsSubpipeline: scope.hasSubpipeline,
        pipelineContainsRemoteAgent: scope.hasRemote,
        pipelineHasUnresolvedSubpipeline: scope.unresolvedChildIds.length > 0,
        pipelineOwnerBotId: existing.ownerBotId,
        pipelineExistingOwnerBotId: existing.ownerBotId,
        pipelineBotTargets: scope.botTargets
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
      await context.runtime.pelagoPipelines.syncSchedule()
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
      const allDefs = await context.runtime.pelagoPipelines.listDefinitions(false)
      const existing = allDefs.find((d) => d.pipelineId === params.pipelineId) ?? null
      if (!existing) {
        return { removed: false, proposed: false }
      }
      const scope = analyzePipelineSecurityScope(allDefs, existing.rootNode, existing.pipelineId)
      const exposedByA2a = await context.runtime.pelagoA2a.isPipelineExposed(
        allDefs,
        existing.pipelineId
      )
      const eventRulesForScope = await context.runtime.ztcEvents.engine
        .listRules()
        .catch(() => null)
      const referencedByTrustedRule =
        eventRulesForScope === null
          ? true
          : isReferencedByTrustedToolEventRule(eventRulesForScope, allDefs, existing.pipelineId)
      const hasSchedule = Boolean(
        existing.schedule ||
        isReferencedByScheduledPipeline(allDefs, existing.pipelineId) ||
        exposedByA2a ||
        referencedByTrustedRule
      )
      assertDesktopOnlyForPrivilegedPipeline(
        context,
        {
          hasShell: scope.hasShell,
          hasWriteFile: scope.hasWriteFile,
          hasIm: scope.hasIm,
          hasSchedule,
          hasRemote: scope.hasRemote
        },
        params
      )
      const gate = await authorizePelagoGovernance(context, params, {
        action: 'pipeline.delete',
        pipelineContainsShell: scope.hasShell,
        pipelineContainsWriteFile: scope.hasWriteFile,
        pipelineContainsImSink: scope.hasIm,
        pipelineContainsSharedSink: scope.hasSharedSink,
        pipelineContainsSchedule: hasSchedule,
        pipelineContainsSubpipeline: scope.hasSubpipeline,
        pipelineContainsRemoteAgent: scope.hasRemote,
        pipelineHasUnresolvedSubpipeline: scope.unresolvedChildIds.length > 0,
        pipelineOwnerBotId: existing.ownerBotId,
        pipelineExistingOwnerBotId: existing.ownerBotId,
        pipelineBotTargets: scope.botTargets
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
        await context.runtime.pelagoPipelines.syncSchedule()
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
  })
] as const
