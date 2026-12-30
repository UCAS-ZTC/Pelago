// Rule-side and RPC-side guard for bot-emitted custom events (`events.emit`).
// Employees may emit custom events, but a bot-emitted custom event must never trigger rules
// carrying shell execution (`run_command`), outbound sends (`notify_im`), automations
// (`run_automation`), reserved internal event chains, or privileged workflows (shell / write_file /
// IM / remote A2A / `allowTrustedTools` / unresolved or unreadable pipelines).
import type { PelagoPipelineDefinition } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import {
  evaluateZtcCondition,
  matchesZtcEventType
} from '../../../shared/ztc-events/ztc-event-matcher'
import {
  ZTC_EVENT_HARD_MAX_DEPTH,
  type ZtcEventDispatchRecord,
  type ZtcEventEnvelope,
  type ZtcEventRoute,
  type ZtcEventRouteAction,
  type ZtcEventRule
} from '../../../shared/ztc-events/ztc-event-types'
import {
  buildZtcGuardDispatch,
  type PendingEarlyAsyncOutcome
} from './ztc-event-engine-guards'
import { executeZtcEventRoute, type ZtcEventActionExecutorDeps } from './ztc-event-route-runner'
import { analyzePipelineSecurityScope } from '../pelago-pipelines/pelago-pipeline-security-scope'

export const RESERVED_INTERNAL_EVENT_PREFIXES = [
  'delegation.',
  'local.',
  'worker.',
  'automation.',
  'bot.turn.',
  'pipeline.',
  'card.'
] as const

export function isReservedInternalEventType(eventType: string): boolean {
  const lower = eventType.trim().toLowerCase()
  return RESERVED_INTERNAL_EVENT_PREFIXES.some((prefix) => lower.startsWith(prefix))
}

export function isPipelineDefinitionPrivileged(
  allDefs: readonly PelagoPipelineDefinition[] | null,
  pipelineId: string
): boolean {
  if (!allDefs) {
    return true
  }
  const def = allDefs.find((entry) => entry.pipelineId === pipelineId)
  if (!def) {
    return true
  }
  const scope = analyzePipelineSecurityScope(allDefs, def.rootNode, def.pipelineId)
  return (
    scope.hasShell ||
    scope.hasWriteFile ||
    scope.hasIm ||
    scope.hasRemote ||
    scope.unresolvedChildIds.length > 0
  )
}

export async function isEventRouteBlockedForBotCustomEmit(
  action: ZtcEventRouteAction,
  isPipelinePrivileged?: (pipelineId: string) => Promise<boolean>
): Promise<string | null> {
  switch (action.kind) {
    case 'run_command':
      return 'runs a shell command'
    case 'notify_im':
      return 'sends an external IM message'
    case 'run_automation':
      return 'triggers an automation'
    case 'emit_event':
      return isReservedInternalEventType(action.eventType)
        ? `chains into reserved internal event "${action.eventType}"`
        : null
    case 'run_pipeline': {
      if (action.allowTrustedTools === true) {
        return `runs a trusted-tool workflow (${action.pipelineId})`
      }
      if (!isPipelinePrivileged) {
        return `runs a workflow (${action.pipelineId}) whose permissions could not be verified`
      }
      const privileged = await isPipelinePrivileged(action.pipelineId).catch(() => true)
      return privileged
        ? `runs a privileged workflow (${action.pipelineId}) with shell, file-write, IM, or remote actions`
        : null
    }
    default:
      return null
  }
}

export async function isPipelinePrivilegedForEvent(
  listDefinitions: () => Promise<readonly PelagoPipelineDefinition[]>,
  pipelineId: string
): Promise<boolean> {
  const defs = await listDefinitions().catch(() => null)
  return isPipelineDefinitionPrivileged(defs, pipelineId)
}

/** Builds action executor deps propagating `untrustedBotCustomEmit` across chained events. */
export function buildEventActionExecutorDeps(
  deps: Omit<ZtcEventActionExecutorDeps, 'emitChained'>,
  emitChained: ZtcEventActionExecutorDeps['emitChained'],
  untrustedBotCustomEmit: boolean
): ZtcEventActionExecutorDeps {
  return {
    botCards: deps.botCards,
    resolveBotId: deps.resolveBotId,
    locale: deps.locale,
    wakeBot: deps.wakeBot,
    runAutomation: deps.runAutomation,
    runCommand: deps.runCommand,
    emitChained: (chained) =>
      emitChained({
        ...chained,
        ...(untrustedBotCustomEmit ? { untrustedBotCustomEmit: true } : {})
      } as Parameters<ZtcEventActionExecutorDeps['emitChained']>[0]),
    ...(deps.notifyIm ? { notifyIm: deps.notifyIm } : {}),
    ...(deps.runPipeline ? { runPipeline: deps.runPipeline } : {})
  }
}

/** Runs matched routes for one rule, persisting dispatches and collecting any early async settlements. */
export async function executeMatchedRuleRoutes(args: {
  executorDeps: ZtcEventActionExecutorDeps
  rule: ZtcEventRule
  routes: readonly ZtcEventRoute[]
  envelope: ZtcEventEnvelope
  appendDispatch: (dispatch: ZtcEventDispatchRecord) => Promise<void>
  pendingEarlyAsyncOutcomes: Map<string, PendingEarlyAsyncOutcome>
}): Promise<{
  failedAny: boolean
  hasPendingAsync: boolean
  earlyOutcomesToReplay: ({ dispatchId: string } & PendingEarlyAsyncOutcome)[]
}> {
  let failedAny = false
  let hasPendingAsync = false
  const earlyOutcomesToReplay: ({ dispatchId: string } & PendingEarlyAsyncOutcome)[] = []
  for (const route of args.routes) {
    const dispatch = await executeZtcEventRoute(args.executorDeps, args.rule, route, args.envelope)
    await args.appendDispatch(dispatch)
    if (dispatch.status === 'failed') {
      failedAny = true
    } else if (dispatch.metadata?.asyncPending === true) {
      hasPendingAsync = true
      const early = args.pendingEarlyAsyncOutcomes.get(dispatch.dispatchId)
      if (early) {
        args.pendingEarlyAsyncOutcomes.delete(dispatch.dispatchId)
        earlyOutcomesToReplay.push({ dispatchId: dispatch.dispatchId, ...early })
      }
    }
  }
  return { failedAny, hasPendingAsync, earlyOutcomesToReplay }
}

/** Filters bot custom emit routes and records skipped guard dispatches without consuming rule cooldowns. */
export async function filterBotCustomEmitRoutes(args: {
  untrusted: boolean
  routes: readonly ZtcEventRoute[]
  envelope: ZtcEventEnvelope
  rule: Pick<ZtcEventRule, 'id' | 'name'>
  isPipelinePrivileged?: (pipelineId: string) => Promise<boolean>
  appendSkipped: (dispatch: ReturnType<typeof buildZtcGuardDispatch>) => Promise<void>
}): Promise<ZtcEventRoute[]> {
  if (!args.untrusted) {
    return [...args.routes]
  }
  const partitioned = await partitionRoutesForBotCustomEmit(args.routes, args.isPipelinePrivileged)
  for (const reason of partitioned.blocked) {
    await args.appendSkipped(buildZtcGuardDispatch(args.envelope, args.rule.id, args.rule.name, reason))
  }
  return partitioned.allowed
}

/** Partitions candidate routes into executable routes vs blocked guard reasons for bot custom emits. */
export async function partitionRoutesForBotCustomEmit(
  routes: readonly ZtcEventRoute[],
  isPipelinePrivileged?: (pipelineId: string) => Promise<boolean>
): Promise<{ allowed: ZtcEventRoute[]; blocked: string[] }> {
  const allowed: ZtcEventRoute[] = []
  const blocked: string[] = []
  for (const route of routes) {
    const reason = await isEventRouteBlockedForBotCustomEmit(route.action, isPipelinePrivileged)
    if (reason) {
      blocked.push(`bot_custom_emit_blocked:${reason}`)
    } else {
      allowed.push(route)
    }
  }
  return { allowed, blocked }
}

export type BotCustomEmitPrivilegeCheck =
  | { blocked: false }
  | {
      blocked: true
      ruleId: string
      ruleName: string
      actionKind: ZtcEventRouteAction['kind']
      reason: string
    }

/**
 * Inspects all enabled, non-circuit-broken rules (and transitive `emit_event` chains) that a
 * bot-emitted custom event would trigger, failing closed on any privileged route.
 */
export async function findPrivilegedRouteForBotCustomEmit(args: {
  rules: readonly ZtcEventRule[]
  envelope: ZtcEventEnvelope
  listPipelineDefinitions: () => Promise<readonly PelagoPipelineDefinition[] | null>
}): Promise<BotCustomEmitPrivilegeCheck> {
  const { rules, envelope } = args
  let cachedDefs: readonly PelagoPipelineDefinition[] | null | undefined
  const isPipelinePrivileged = async (pipelineId: string): Promise<boolean> => {
    if (cachedDefs === undefined) {
      cachedDefs = await args.listPipelineDefinitions().catch(() => null)
    }
    return isPipelineDefinitionPrivileged(cachedDefs, pipelineId)
  }

  const visitedTypes = new Set<string>([envelope.type.toLowerCase()])
  const queue: { eventType: string; depth: number; topLevel: boolean }[] = [
    { eventType: envelope.type, depth: 0, topLevel: true }
  ]

  while (queue.length > 0) {
    const current = queue.shift()!
    if (current.depth >= ZTC_EVENT_HARD_MAX_DEPTH) {
      continue
    }
    for (const rule of rules) {
      if (
        !rule.enabled ||
        rule.circuitBroken ||
        !matchesZtcEventType(rule.eventTypes, current.eventType)
      ) {
        continue
      }
      const candidateRoutes: readonly ZtcEventRoute[] = current.topLevel
        ? (() => {
            const matched = rule.routes.filter((route) => evaluateZtcCondition(route.when, envelope))
            return rule.matchMode === 'first' ? matched.slice(0, 1) : matched
          })()
        : rule.routes
      for (const route of candidateRoutes) {
        const blockDetail = await isEventRouteBlockedForBotCustomEmit(
          route.action,
          isPipelinePrivileged
        )
        if (blockDetail) {
          return {
            blocked: true,
            ruleId: rule.id,
            ruleName: rule.name,
            actionKind: route.action.kind,
            reason: `Cannot emit event "${envelope.type}": matching rule "${rule.name}" ${blockDetail}, which requires the owner.`
          }
        }
        if (route.action.kind === 'emit_event') {
          const nextKey = route.action.eventType.trim().toLowerCase()
          if (nextKey && !visitedTypes.has(nextKey)) {
            visitedTypes.add(nextKey)
            queue.push({
              eventType: route.action.eventType.trim(),
              depth: current.depth + 1,
              topLevel: false
            })
          }
        }
      }
    }
  }
  return { blocked: false }
}
