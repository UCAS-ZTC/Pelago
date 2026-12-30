// RPC methods for ZTC Event Engine rule CRUD (`events.rules.*`) with Pelago governance & audit hooks.
import { ZtcEventRuleDeleteParams, ZtcEventRuleToggleParams, ZtcEventRuleUpsertParams } from '../../../../shared/ztc-events/ztc-event-schema'
import { ZTC_EVENT_DEFAULT_COOLDOWN_MS, type ZtcEventRoute } from '../../../../shared/ztc-events/ztc-event-types'
import {
  authorizePelagoGovernance,
  resolveCallerBotFromRpc
} from '../../../bots/pelago-org/pelago-governance-runtime-auth'
import { assertValidEventRuleWakeTargets, routesWithEmployeeIds } from '../../../bots/pelago-org/pelago-governance-route-scope'
import { analyzePipelineSecurityScope } from '../../../bots/pelago-pipelines/pelago-pipeline-security-scope'
import { defineMethod, InvalidArgumentError } from '../core'
import { assertHostDesktopOwner } from './bots-caller-gates'

type RuleAction = 'event_rule.upsert' | 'event_rule.toggle' | 'event_rule.delete'
type RpcCtx = Parameters<Parameters<typeof defineMethod>[0]['handler']>[1]
type BotGate = Extract<Awaited<ReturnType<typeof authorizePelagoGovernance>>, { actorKind: 'bot' }>

function hasNotifyImRoute(routes: readonly ZtcEventRoute[] | undefined): boolean {
  return routes?.some((route) => route.action.kind === 'notify_im') ?? false
}

function hasRunCommandRoute(routes: readonly ZtcEventRoute[] | undefined): boolean {
  return routes?.some((route) => route.action.kind === 'run_command') ?? false
}

function hasTrustedToolPipelineRoute(routes: readonly ZtcEventRoute[] | undefined): boolean {
  return (
    routes?.some(
      (route) => route.action.kind === 'run_pipeline' && route.action.allowTrustedTools === true
    ) ?? false
  )
}

function assertCallerCanMutateRunCommandRoutes(
  context: RpcCtx,
  routes: readonly ZtcEventRoute[] | undefined,
  existingRoutes?: readonly ZtcEventRoute[]
): void {
  if (!hasRunCommandRoute(routes) && !hasRunCommandRoute(existingRoutes)) {
    return
  }
  assertHostDesktopOwner(
    context,
    'Event rules with run_command actions can only be modified by the desktop owner.'
  )
}

function assertCallerCanMutateTrustedToolRoutes(
  context: RpcCtx,
  routes: readonly ZtcEventRoute[] | undefined,
  existingRoutes?: readonly ZtcEventRoute[]
): void {
  if (!hasTrustedToolPipelineRoute(routes) && !hasTrustedToolPipelineRoute(existingRoutes)) {
    return
  }
  assertHostDesktopOwner(
    context,
    'Event rules enabling trusted local tool pipelines can only be modified by the desktop owner.'
  )
}

async function routesTargetShellPipeline(
  context: RpcCtx,
  routes: readonly ZtcEventRoute[] | undefined,
  existingRoutes?: readonly ZtcEventRoute[]
): Promise<boolean> {
  const all = [...(routes ?? []), ...(existingRoutes ?? [])]
  const pipelineIds = new Set<string>()
  for (const route of all) {
    if (route.action.kind === 'run_pipeline' && route.action.pipelineId) {
      pipelineIds.add(route.action.pipelineId)
    }
  }
  if (pipelineIds.size === 0) {
    return false
  }
  const allDefs = await context.runtime.pelagoPipelines.listDefinitions(false).catch(() => null)
  if (!allDefs) {
    // Fail closed if pipeline definitions cannot be enumerated.
    return true
  }
  const byId = new Map(allDefs.map((entry) => [entry.pipelineId, entry]))
  for (const id of pipelineIds) {
    const def = byId.get(id)
    if (!def) {
      // Fail closed on missing or unregistered target pipeline IDs.
      return true
    }
    const scope = analyzePipelineSecurityScope(allDefs, def.rootNode, def.pipelineId)
    if (
      scope.hasShell ||
      scope.hasWriteFile ||
      scope.hasRemote ||
      scope.unresolvedChildIds.length > 0
    ) {
      return true
    }
  }
  return false
}

function assertCallerCanMutateNotifyImRoutes(
  context: RpcCtx,
  authParams: { callerSessionId?: string; botToken?: string },
  routes: readonly ZtcEventRoute[] | undefined,
  existingRoutes?: readonly ZtcEventRoute[]
): void {
  if (!hasNotifyImRoute(routes) && !hasNotifyImRoute(existingRoutes)) {
    return
  }
  const resolved = resolveCallerBotFromRpc(context, authParams)
  if (!resolved.isAgent) {
    assertHostDesktopOwner(
      context,
      'Event rules using notify_im can only be managed by the desktop owner.'
    )
    return
  }
  if (context.caller?.kind === 'local-cli' && !authParams.callerSessionId && !authParams.botToken) {
    throw new InvalidArgumentError(
      'Event rules using notify_im require desktop owner access or an authenticated Chief session.'
    )
  }
}

async function queueOrAuditRule(
  context: RpcCtx,
  gate: BotGate,
  action: RuleAction,
  meta: {
    targetId: string
    summary: string
    reason?: string
    payload?: unknown
    before?: unknown
    after?: unknown
  }
) {
  if (gate.verdict === 'propose') {
    return context.runtime.pelagoOrg.createProposal({
      actorBotId: gate.actorBot.id,
      actorBotName: gate.actorBot.name,
      authorizedByBotId: gate.authorizedByBotId,
      delegationId: gate.delegationId,
      action,
      targetId: meta.targetId,
      summary: meta.summary,
      reason: meta.reason ?? null,
      payloadJson: JSON.stringify(meta.payload ?? {})
    })
  }
  await context.runtime.pelagoOrg.recordAudit({
    actorKind: 'bot',
    actorBotId: gate.actorBot.id,
    actorBotName: gate.actorBot.name,
    authorizedByBotId: gate.authorizedByBotId,
    delegationId: gate.delegationId,
    action,
    targetId: meta.targetId,
    summary: meta.summary,
    reason: meta.reason ?? null,
    beforeJson: JSON.stringify(meta.before ?? null),
    afterJson: JSON.stringify(meta.after ?? null)
  })
  return null
}

export const ZTC_EVENT_RULE_METHODS = [
  defineMethod({
    name: 'events.rules.upsert',
    permission: 'workspace',
    params: ZtcEventRuleUpsertParams,
    handler: async (params, context) => {
      const { callerSessionId, botToken, reason, ...given } = params
      const ruleInput = { ...given, routes: routesWithEmployeeIds(given.routes, context.runtime.bots.list()) }
      const prev = ruleInput.id
        ? ((await context.runtime.ztcEvents.engine.listRules()).find(
            (r) => r.id === ruleInput.id
          ) ?? null)
        : null
      assertCallerCanMutateNotifyImRoutes(context, { callerSessionId, botToken }, ruleInput.routes, prev?.routes)
      assertCallerCanMutateRunCommandRoutes(context, ruleInput.routes, prev?.routes)
      assertCallerCanMutateTrustedToolRoutes(context, ruleInput.routes, prev?.routes)
      const targetsShellPipeline = await routesTargetShellPipeline(context, ruleInput.routes, prev?.routes)
      const gate = await authorizePelagoGovernance(context, { callerSessionId, botToken }, {
        action: 'event_rule.upsert',
        eventRoutes: ruleInput.routes,
        ...(prev ? { existingEventRoutes: prev.routes, existingEventRuleCreatorBotId: prev.createdByBotId ?? null } : {}),
        ...(targetsShellPipeline ? { pipelineContainsShell: true } : {})
      })
      const warnings = await assertValidEventRuleWakeTargets(context.runtime, ruleInput.routes)
      const extra = warnings.length > 0 ? { warnings } : {}
      if (gate.verdict === 'propose') {
        const cooldownMs = ruleInput.cooldownMs ?? prev?.cooldownMs ?? ZTC_EVENT_DEFAULT_COOLDOWN_MS
        const proposal = await queueOrAuditRule(context, gate, 'event_rule.upsert', {
          targetId: ruleInput.id ?? ruleInput.name,
          summary: `Upsert event rule "${ruleInput.name}"`,
          reason,
          // A new rule's sheet names its wait; an edit that names none keeps the one saved by then.
          payload: prev ? ruleInput : { ...ruleInput, cooldownMs }
        })
        return { rule: prev, pendingApproval: true, proposal, cooldownMs, ...extra }
      }
      const rule = await context.runtime.ztcEvents.engine.upsertRule({
        ...ruleInput,
        ...(!prev && gate.actorKind === 'bot' ? { createdByBotId: gate.actorBot.id } : {})
      })
      if (gate.actorKind === 'bot') {
        await queueOrAuditRule(context, gate, 'event_rule.upsert', {
          targetId: rule.id,
          summary: `${prev ? 'Updated' : 'Created'} event rule "${rule.name}"`,
          reason,
          before: { rule: prev },
          after: { rule }
        })
      }
      return { rule, ...extra }
    }
  }),
  defineMethod({
    name: 'events.rules.toggle',
    permission: 'workspace',
    params: ZtcEventRuleToggleParams,
    handler: async (params, context) => {
      const prev =
        (await context.runtime.ztcEvents.engine.listRules()).find((r) => r.id === params.id) ?? null
      assertCallerCanMutateNotifyImRoutes(context, params, prev?.routes)
      assertCallerCanMutateRunCommandRoutes(context, prev?.routes)
      assertCallerCanMutateTrustedToolRoutes(context, prev?.routes)
      const targetsShellPipeline = await routesTargetShellPipeline(context, prev?.routes)
      const gate = await authorizePelagoGovernance(context, params, {
        action: 'event_rule.toggle',
        eventRoutes: prev?.routes,
        ...(prev ? { existingEventRuleCreatorBotId: prev.createdByBotId ?? null } : {}),
        ...(targetsShellPipeline ? { pipelineContainsShell: true } : {})
      })
      if (gate.verdict === 'propose') {
        const proposal = await queueOrAuditRule(context, gate, 'event_rule.toggle', {
          targetId: params.id,
          summary: `${params.enabled ? 'Enable' : 'Disable'} event rule "${prev?.name ?? params.id}"`,
          reason: params.reason,
          payload: {
            id: params.id,
            enabled: params.enabled,
            resetCircuitBreaker: params.resetCircuitBreaker ?? true
          }
        })
        return { rule: prev, pendingApproval: true, proposal }
      }
      const rule = await context.runtime.ztcEvents.engine.toggleRule(
        params.id,
        params.enabled,
        params.resetCircuitBreaker ?? true
      )
      if (!rule) {
        throw new InvalidArgumentError(`Event rule not found: ${params.id}`)
      }
      if (gate.actorKind === 'bot') {
        await queueOrAuditRule(context, gate, 'event_rule.toggle', {
          targetId: rule.id,
          summary: `${rule.enabled ? 'Enabled' : 'Disabled'} event rule "${rule.name}"`,
          reason: params.reason,
          before: { rule: prev },
          after: { rule }
        })
      }
      return { rule }
    }
  }),
  defineMethod({
    name: 'events.rules.delete',
    permission: 'workspace',
    params: ZtcEventRuleDeleteParams,
    handler: async (params, context) => {
      const prev =
        (await context.runtime.ztcEvents.engine.listRules()).find((r) => r.id === params.id) ?? null
      assertCallerCanMutateNotifyImRoutes(context, params, prev?.routes)
      assertCallerCanMutateRunCommandRoutes(context, prev?.routes)
      assertCallerCanMutateTrustedToolRoutes(context, prev?.routes)
      const targetsShellPipeline = await routesTargetShellPipeline(context, prev?.routes)
      const gate = await authorizePelagoGovernance(context, params, {
        action: 'event_rule.delete',
        eventRoutes: prev?.routes,
        ...(prev ? { existingEventRuleCreatorBotId: prev.createdByBotId ?? null } : {}),
        ...(targetsShellPipeline ? { pipelineContainsShell: true } : {})
      })
      if (gate.verdict === 'propose') {
        const proposal = await queueOrAuditRule(context, gate, 'event_rule.delete', {
          targetId: params.id,
          summary: `Delete event rule "${prev?.name ?? params.id}"`,
          reason: params.reason,
          payload: { id: params.id }
        })
        return { removed: false, pendingApproval: true, proposal }
      }
      const removed = await context.runtime.ztcEvents.engine.deleteRule(params.id)
      if (removed && gate.actorKind === 'bot') {
        await queueOrAuditRule(context, gate, 'event_rule.delete', {
          targetId: params.id,
          summary: `Deleted event rule "${prev?.name ?? params.id}"`,
          reason: params.reason,
          before: { rule: prev },
          after: { removed: true }
        })
      }
      return { removed }
    }
  })
] as const
