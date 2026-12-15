// RPC methods for the ZTC Result-Driven Event Engine (`events.*`).
import {
  ZtcBotReturnSetParams,
  ZtcEventEmitParams,
  ZtcEventLogListParams,
  ZtcEventReplayParams,
  ZtcEventTraceGetParams,
  ZtcEventWebhookSetParams,
  ZtcEventWebhookStatusParams
} from '../../../../shared/ztc-events/ztc-event-schema'
import { isFinalAutomationRunStatus } from '../../../../shared/automations/history/automation-run'
import {
  authorizePelagoGovernance,
  isLocalHumanCliCaller,
  resolveCallerBotFromRpc
} from '../../../bots/pelago-org/pelago-governance-runtime-auth'
import { isAgentRpcCaller } from '../callers/rpc-caller-identity'
import { defineMethod, InvalidArgumentError } from '../core'
import { ZTC_EVENT_RULE_METHODS } from './ztc-events-rule-methods'

const RESERVED_INTERNAL_EVENT_PREFIXES = [
  'delegation.',
  'local.',
  'worker.',
  'automation.',
  'bot.turn.',
  'pipeline.'
] as const

function requireOwner(
  context: Parameters<Parameters<typeof defineMethod>[0]['handler']>[1],
  message: string
): void {
  if (!context.caller || isAgentRpcCaller(context.caller)) {
    throw new InvalidArgumentError(message)
  }
}

export const ZTC_EVENTS_METHODS = [
  ...ZTC_EVENT_RULE_METHODS,
  defineMethod({
    name: 'events.emit',
    permission: 'workspace',
    params: ZtcEventEmitParams,
    handler: async (params, context) => {
      const resolved = resolveCallerBotFromRpc(context, params)
      const isHumanOwner = !resolved.isAgent || isLocalHumanCliCaller(context, params, resolved)
      const lowerType = params.type.toLowerCase()
      if (
        !isHumanOwner &&
        RESERVED_INTERNAL_EVENT_PREFIXES.some((prefix) => lowerType.startsWith(prefix))
      ) {
        throw new InvalidArgumentError(
          `Agent callers cannot emit reserved internal event type "${params.type}". Use "bot.custom" or a custom namespace.`
        )
      }
      const callerBot = resolved.callerBot
      const safeSource = !isHumanOwner
        ? callerBot
          ? `bot:${callerBot.id}`
          : 'agent'
        : (params.source ?? (callerBot ? `bot:${callerBot.id}` : 'cli'))
      return context.runtime.ztcEvents.engine.emit({
        type: params.type,
        source: safeSource,
        subject: params.subject,
        actorBotId: callerBot?.id,
        payload: params.payload ?? {},
        result: params.result ?? params.payload ?? {},
        correlationId: params.correlationId
      })
    }
  }),
  defineMethod({
    name: 'events.log.list',
    permission: 'workspace',
    params: ZtcEventLogListParams,
    handler: async (params, context) => ({
      events: await context.runtime.ztcEvents.engine.listEvents(params)
    })
  }),
  defineMethod({
    name: 'events.trace.get',
    permission: 'workspace',
    params: ZtcEventTraceGetParams,
    handler: async (params, context) => ({
      trace: await context.runtime.ztcEvents.engine.getTrace(params.correlationId)
    })
  }),
  defineMethod({
    name: 'events.replay',
    permission: 'workspace',
    params: ZtcEventReplayParams,
    handler: async (params, context) => {
      const enabledRoutes = (await context.runtime.ztcEvents.engine.listRules())
        .filter((rule) => rule.enabled)
        .flatMap((rule) => rule.routes)
      const gate = await authorizePelagoGovernance(context, params, {
        action: 'event_rule.toggle',
        eventRoutes: enabledRoutes,
        requireGlobalEventRules: true
      })
      if (gate.verdict === 'propose') {
        throw new InvalidArgumentError(
          'Replaying events when shell rules or approval mode are active requires owner approval.'
        )
      }
      return context.runtime.ztcEvents.engine.replay(params.eventId)
    }
  }),
  defineMethod({
    name: 'events.return.set',
    permission: 'workspace',
    params: ZtcBotReturnSetParams,
    handler: async (params, context) => {
      const resolved = resolveCallerBotFromRpc(context, params)
      const key =
        params.callerSessionId?.trim() || params.runId?.trim() || resolved.verifiedSessionId
      if (!key) {
        throw new InvalidArgumentError(
          'events.return.set must be called from an active bot session or with callerSessionId / runId.'
        )
      }
      if (resolved.isAgent && !isLocalHumanCliCaller(context, params, resolved)) {
        const verified = resolved.verifiedSessionId
        const matchesOwnSession = Boolean(verified && key === verified)
        const matchesOwnRun =
          Boolean(verified) &&
          context.runtime
            .listAutomationRuns()
            .some(
              (run) =>
                !isFinalAutomationRunStatus(run.status) &&
                run.chatSessionId === verified &&
                (run.id === key || run.chatSessionId === key)
            )
        if (!matchesOwnSession && !matchesOwnRun) {
          throw new InvalidArgumentError(
            'Agent callers can only record explicit returns for their own active bot session or running automation.'
          )
        }
      }
      context.runtime.ztcEvents.engine.setExplicitReturn(key, params.result)
      return { recorded: true, sessionId: key }
    }
  }),
  defineMethod({
    name: 'events.webhook.status',
    permission: 'workspace',
    params: ZtcEventWebhookStatusParams,
    handler: async (params, context) => {
      if (params.revealToken) {
        requireOwner(context, 'Only the owner can reveal the local webhook token.')
      }
      return { webhook: await context.runtime.ztcEvents.webhook.status(params.revealToken) }
    }
  }),
  defineMethod({
    name: 'events.webhook.set',
    permission: 'workspace',
    params: ZtcEventWebhookSetParams,
    handler: async (params, context) => {
      requireOwner(context, 'Only the owner can configure the local webhook listener.')
      return { webhook: await context.runtime.ztcEvents.webhook.configure(params) }
    }
  })
] as const
