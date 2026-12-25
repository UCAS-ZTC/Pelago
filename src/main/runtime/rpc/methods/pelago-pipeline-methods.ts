// RPC methods for Pelago SOP Pipeline reads and definition upsert (`pelago.pipelines.{list,get,upsert}`).
import { randomUUID } from 'node:crypto'
import { effectiveBotAuthority } from '../../../../shared/ztc-bots/pelago-org-authority'
import { validatePipelineAstStructure } from '../../../../shared/ztc-bots/pelago-pipeline-ast-checks'
import type { PelagoPipelineDefinition } from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import {
  PelagoPipelineGetParams,
  PelagoPipelineListParams,
  PelagoPipelineUpsertParams
} from '../../../../shared/ztc-bots/pelago-pipeline-rpc-params'
import { authorizePelagoGovernance } from '../../../bots/pelago-org/pelago-governance-runtime-auth'
import { isPipelineAuthorizedForBot } from '../../../bots/pelago-pipelines/pelago-pipeline-bot-auth'
import { PELAGO_MAX_SCHEDULED_PIPELINES } from '../../../bots/pelago-pipelines/pelago-pipeline-scheduler'
import {
  analyzePipelineSecurityScope,
  isReferencedByScheduledPipeline,
  isReferencedByTrustedToolEventRule
} from '../../../bots/pelago-pipelines/pelago-pipeline-security-scope'
import { readZtcSharedDefaults } from '../../../bots/ztc-shared/ztc-shared-defaults-and-skills'
import { defineMethod, InvalidArgumentError } from '../core'
import { resolveRunCallerProvenance } from './pelago-pipeline-caller-provenance'
import { PELAGO_PIPELINE_RUN_METHODS } from './pelago-pipeline-run-methods'
import {
  assertDesktopOnlyForPrivilegedPipeline,
  PELAGO_PIPELINE_SCHEDULE_METHODS
} from './pelago-pipeline-schedule-methods'

function redactPipelineForRestrictedBot(def: PelagoPipelineDefinition): PelagoPipelineDefinition {
  return {
    ...def,
    defaultState: {},
    defaultWorktreeId: null,
    ...(def.schedule ? { schedule: { ...def.schedule, input: undefined, worktreeId: null } } : {})
  }
}

function summarizeCapabilities(flags: {
  hasShell: boolean
  hasWriteFile: boolean
  hasIm: boolean
  hasSharedSink: boolean
  hasSchedule: boolean
  hasSubpipeline: boolean
  hasRemote: boolean
  maxTotalCostUsd: number | null
}): string {
  const tags: string[] = []
  if (flags.hasShell) {
    tags.push('shell gate')
  }
  if (flags.hasWriteFile) {
    tags.push('file sink')
  }
  if (flags.hasIm) {
    tags.push('IM sink')
  }
  if (flags.hasSharedSink) {
    tags.push('shared sink')
  }
  if (flags.hasSchedule) {
    tags.push('schedule')
  }
  if (flags.hasSubpipeline) {
    tags.push('subpipeline')
  }
  if (flags.hasRemote) {
    tags.push('A2A remote')
  }
  if (flags.maxTotalCostUsd !== null) {
    tags.push(`cap $${flags.maxTotalCostUsd}`)
  }
  return tags.length > 0 ? ` (${tags.join(', ')})` : ''
}

export const PELAGO_PIPELINE_METHODS = [
  defineMethod({
    name: 'pelago.pipelines.list',
    permission: 'workspace',
    params: PelagoPipelineListParams,
    handler: async (params, context) => {
      const caller = await resolveRunCallerProvenance(context, params)
      const pipelines = await context.runtime.pelagoPipelines.listDefinitions(
        params.enabledOnly === true
      )
      if (caller.isOwner) {
        return { pipelines }
      }
      if (!caller.actsForOwner || !caller.callerBot || caller.callerBot.paused) {
        return { pipelines: [] }
      }
      const [defaults, allDefs, departments] = await Promise.all([
        readZtcSharedDefaults().catch(() => null),
        context.runtime.pelagoPipelines.listDefinitions(false),
        context.runtime.pelagoOrg.listDepartments().catch(() => [])
      ])
      const auth = effectiveBotAuthority(caller.callerBot, defaults?.governancePolicy ?? 'approval')
      if (auth.manageEventRules) {
        return { pipelines }
      }
      const bots = context.runtime.bots.list()
      return {
        pipelines: pipelines
          .filter((def) =>
            isPipelineAuthorizedForBot({
              callerBot: caller.callerBot!,
              def,
              scope: analyzePipelineSecurityScope(allDefs, def.rootNode, def.pipelineId),
              bots,
              departments,
              manageEventRules: false
            })
          )
          .map(redactPipelineForRestrictedBot)
      }
    }
  }),

  defineMethod({
    name: 'pelago.pipelines.get',
    permission: 'workspace',
    params: PelagoPipelineGetParams,
    handler: async (params, context) => {
      const caller = await resolveRunCallerProvenance(context, params)
      const pipeline = await context.runtime.pelagoPipelines.getDefinition(params.pipelineId)
      if (!pipeline || caller.isOwner) {
        return { pipeline }
      }
      if (!caller.actsForOwner || !caller.callerBot || caller.callerBot.paused) {
        return { pipeline: null }
      }
      const [defaults, allDefs, departments] = await Promise.all([
        readZtcSharedDefaults().catch(() => null),
        context.runtime.pelagoPipelines.listDefinitions(false),
        context.runtime.pelagoOrg.listDepartments().catch(() => [])
      ])
      const auth = effectiveBotAuthority(caller.callerBot, defaults?.governancePolicy ?? 'approval')
      if (auth.manageEventRules) {
        return { pipeline }
      }
      const allowed = isPipelineAuthorizedForBot({
        callerBot: caller.callerBot,
        def: pipeline,
        scope: analyzePipelineSecurityScope(allDefs, pipeline.rootNode, pipeline.pipelineId),
        bots: context.runtime.bots.list(),
        departments,
        manageEventRules: false
      })
      return {
        pipeline: allowed ? redactPipelineForRestrictedBot(pipeline) : null
      }
    }
  }),

  defineMethod({
    name: 'pelago.pipelines.upsert',
    permission: 'workspace',
    params: PelagoPipelineUpsertParams,
    handler: async (params, context) => {
      const pipelineId = params.pipelineId ?? `pipe_${randomUUID().replace(/-/g, '').slice(0, 8)}`
      const astErr = validatePipelineAstStructure(params.rootNode, params.defaultState, pipelineId)
      if (astErr) {
        throw new InvalidArgumentError(astErr)
      }
      const allDefs = await context.runtime.pelagoPipelines.listDefinitions(false)
      const existing = allDefs.find((d) => d.pipelineId === pipelineId) ?? null
      const nextScope = analyzePipelineSecurityScope(allDefs, params.rootNode, pipelineId)
      const prevScope = existing
        ? analyzePipelineSecurityScope(allDefs, existing.rootNode, pipelineId)
        : null
      const hasShell = nextScope.hasShell || Boolean(prevScope?.hasShell)
      const hasWriteFile = nextScope.hasWriteFile || Boolean(prevScope?.hasWriteFile)
      const hasIm = nextScope.hasIm || Boolean(prevScope?.hasIm)
      const hasSharedSink = nextScope.hasSharedSink || Boolean(prevScope?.hasSharedSink)
      const hasSubpipeline = nextScope.hasSubpipeline || Boolean(prevScope?.hasSubpipeline)
      const hasRemote = nextScope.hasRemote || Boolean(prevScope?.hasRemote)
      const hasUnresolvedSub =
        nextScope.unresolvedChildIds.length > 0 || (prevScope?.unresolvedChildIds.length ?? 0) > 0
      const nextSchedule =
        params.schedule !== undefined ? params.schedule : (existing?.schedule ?? null)
      const referencedByScheduled = existing
        ? isReferencedByScheduledPipeline(allDefs, pipelineId)
        : false
      const exposedByA2a = existing
        ? await context.runtime.pelagoA2a.isPipelineExposed(allDefs, pipelineId)
        : false
      const eventRules = existing
        ? await context.runtime.ztcEvents.engine.listRules().catch(() => null)
        : []
      const referencedByTrustedRule = existing
        ? eventRules === null
          ? true
          : isReferencedByTrustedToolEventRule(eventRules, allDefs, pipelineId)
        : false
      const hasSchedule = Boolean(
        nextSchedule ||
        existing?.schedule ||
        referencedByScheduled ||
        exposedByA2a ||
        referencedByTrustedRule
      )

      assertDesktopOnlyForPrivilegedPipeline(
        context,
        {
          hasShell,
          hasWriteFile,
          hasIm,
          hasSchedule,
          hasRemote
        },
        params
      )
      if (nextSchedule?.enabled === true && !existing?.schedule?.enabled) {
        const enabledSchedCount = allDefs.filter((d) => d.schedule?.enabled === true).length
        if (enabledSchedCount >= PELAGO_MAX_SCHEDULED_PIPELINES) {
          throw new InvalidArgumentError(
            `Maximum number of scheduled pipelines (${PELAGO_MAX_SCHEDULED_PIPELINES}) reached.`
          )
        }
      }

      const targets = [
        ...new Set([...nextScope.botTargets, ...(prevScope ? prevScope.botTargets : [])])
      ]
      const nextOwnerBotId =
        params.ownerBotId !== undefined ? params.ownerBotId : (existing?.ownerBotId ?? null)
      const gate = await authorizePelagoGovernance(context, params, {
        action: 'pipeline.upsert',
        pipelineContainsShell: hasShell,
        pipelineContainsWriteFile: hasWriteFile,
        pipelineContainsImSink: hasIm,
        pipelineContainsSharedSink: hasSharedSink,
        pipelineContainsSchedule: hasSchedule,
        pipelineContainsSubpipeline: hasSubpipeline,
        pipelineContainsRemoteAgent: hasRemote,
        pipelineHasUnresolvedSubpipeline: hasUnresolvedSub,
        pipelineOwnerBotId: nextOwnerBotId,
        pipelineExistingOwnerBotId: existing ? existing.ownerBotId : undefined,
        pipelineBotTargets: targets
      })

      const now = Date.now()
      const nextDescription =
        params.description === null || params.description === ''
          ? null
          : (params.description ?? existing?.description ?? null)
      const nextDefaultWorktreeId =
        params.defaultWorktreeId !== undefined
          ? params.defaultWorktreeId
          : (existing?.defaultWorktreeId ?? null)
      const nextRequiresWorkspace =
        params.requiresWorkspace !== undefined
          ? params.requiresWorkspace
          : (existing?.requiresWorkspace ?? false)
      const definition: PelagoPipelineDefinition = {
        pipelineId,
        name: params.name,
        description: nextDescription,
        version: existing ? existing.version + 1 : 1,
        enabled: params.enabled ?? existing?.enabled ?? true,
        rootNode: params.rootNode,
        defaultState: params.defaultState ?? existing?.defaultState ?? {},
        defaultWorktreeId: nextDefaultWorktreeId,
        requiresWorkspace: nextRequiresWorkspace,
        schedule: nextSchedule,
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
        const caps = summarizeCapabilities({
          hasShell,
          hasWriteFile,
          hasIm,
          hasSharedSink,
          hasSchedule,
          hasSubpipeline,
          hasRemote,
          maxTotalCostUsd: definition.maxTotalCostUsd
        })
        const proposal = await context.runtime.pelagoOrg.createProposal({
          actorBotId: gate.actorBot.id,
          actorBotName: gate.actorBot.name,
          authorizedByBotId: gate.authorizedByBotId,
          delegationId: gate.delegationId,
          action: 'pipeline.upsert',
          targetId: pipelineId,
          summary: `${existing ? 'Update' : 'Create'} SOP pipeline "${definition.name}"${caps}`,
          reason: params.reason ?? null,
          payloadJson: JSON.stringify({ definition, expectedVersion: existing?.version ?? 0 })
        })
        return { pipeline: null, proposed: true, proposal }
      }

      const saved = await context.runtime.pelagoPipelines.store().upsertDefinition(definition)
      await context.runtime.pelagoPipelines.syncSchedule()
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

  ...PELAGO_PIPELINE_SCHEDULE_METHODS,
  ...PELAGO_PIPELINE_RUN_METHODS
] as const
