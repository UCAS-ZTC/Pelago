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
import {
  authorizePelagoGovernance,
  resolveCallerBotFromRpc
} from '../../../bots/pelago-org/pelago-governance-runtime-auth'
import { isPipelineAuthorizedForBot } from '../../../bots/pelago-pipelines/pelago-pipeline-bot-auth'
import { PELAGO_MAX_SCHEDULED_PIPELINES } from '../../../bots/pelago-pipelines/pelago-pipeline-scheduler'
import { analyzePipelineSecurityScope } from '../../../bots/pelago-pipelines/pelago-pipeline-security-scope'
import { pipelineUpsertScope } from '../../../bots/pelago-pipelines/pelago-pipeline-upsert-scope'
import { handInWorkflowDefinition } from '../../../bots/pelago-pipelines/pelago-workflow-draft-save'
import { readZtcSharedDefaults } from '../../../bots/ztc-shared/ztc-shared-defaults-and-skills'
import { defineMethod, InvalidArgumentError } from '../core'
import { resolveRunCallerProvenance } from './pelago-pipeline-caller-provenance'
import { PELAGO_PIPELINE_RUN_METHODS } from './pelago-pipeline-run-methods'
import {
  assertDesktopOnlyForPrivilegedPipeline,
  PELAGO_PIPELINE_SCHEDULE_METHODS
} from './pelago-pipeline-schedule-methods'
import { describeFieldErrors } from './pelago-pipeline-field-errors'
import { PELAGO_WORKFLOW_DRAFT_METHODS_RPC } from './pelago-workflow-draft-methods'

function redactPipelineForRestrictedBot(def: PelagoPipelineDefinition): PelagoPipelineDefinition {
  return {
    ...def,
    defaultState: {},
    defaultWorktreeId: null,
    ...(def.schedule ? { schedule: { ...def.schedule, input: undefined, worktreeId: null } } : {})
  }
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
    describeParamsError: describeFieldErrors,
    handler: async (params, context) => {
      const pipelineId = params.pipelineId ?? `pipe_${randomUUID().replace(/-/g, '').slice(0, 8)}`
      const astErr = validatePipelineAstStructure(params.rootNode, params.defaultState, pipelineId)
      if (astErr) {
        throw new InvalidArgumentError(astErr)
      }
      const allDefs = await context.runtime.pelagoPipelines.listDefinitions(false)
      const existing = allDefs.find((d) => d.pipelineId === pipelineId) ?? null
      const nextSchedule =
        params.schedule !== undefined ? params.schedule : (existing?.schedule ?? null)
      const nextOwnerBotId =
        params.ownerBotId !== undefined ? params.ownerBotId : (existing?.ownerBotId ?? null)
      const scope = await pipelineUpsertScope(context.runtime, {
        allDefs,
        pipelineId,
        rootNode: params.rootNode,
        schedule: nextSchedule,
        existing,
        ownerBotId: nextOwnerBotId
      })
      assertDesktopOnlyForPrivilegedPipeline(context, scope, params)
      if (nextSchedule?.enabled === true && !existing?.schedule?.enabled) {
        const enabledSchedCount = allDefs.filter((d) => d.schedule?.enabled === true).length
        if (enabledSchedCount >= PELAGO_MAX_SCHEDULED_PIPELINES) {
          throw new InvalidArgumentError(
            `Maximum number of scheduled pipelines (${PELAGO_MAX_SCHEDULED_PIPELINES}) reached.`
          )
        }
      }
      const gate = await authorizePelagoGovernance(context, params, scope.request)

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
            : (existing?.maxDurationMs ?? null),
        maxConcurrentRuns: params.maxConcurrentRuns ?? existing?.maxConcurrentRuns ?? 2,
        cooldownMs: params.cooldownMs ?? existing?.cooldownMs ?? 0,
        ownerBotId: nextOwnerBotId,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now
      }

      // Whatever an employee saves waits for the owner; the version in use goes on.
      if (gate.actorBot) {
        const draft = await handInWorkflowDefinition(context.runtime, {
          definition,
          existing,
          bot: gate.actorBot,
          sessionId: resolveCallerBotFromRpc(context, params).verifiedSessionId ?? null
        })
        return { pipeline: null, proposed: true, draft }
      }

      const saved = await context.runtime.pelagoPipelines.store().upsertDefinition(definition)
      await context.runtime.pelagoPipelines.syncSchedule()
      await context.runtime.pelagoOrg.recordAudit({
        actorKind: gate.actorKind,
        actorBotId: null,
        actorBotName: null,
        authorizedByBotId: null,
        delegationId: null,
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
  ...PELAGO_PIPELINE_RUN_METHODS,
  ...PELAGO_WORKFLOW_DRAFT_METHODS_RPC
] as const
