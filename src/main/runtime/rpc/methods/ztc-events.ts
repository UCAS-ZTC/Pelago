// RPC methods for the ZTC Result-Driven Event Engine (`events.*`).
import {
  ZtcBotReturnSetParams,
  ZtcEventEmitParams,
  ZtcEventLogListParams,
  ZtcEventReplayParams,
  ZtcEventRulesListParams,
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
import { defineMethod, InvalidArgumentError } from '../core'
import {
  assertHostDesktopOwner,
  assertNonBrowserNonPluginCaller,
  isHostDesktopOwner,
  isPairedBrowserCaller
} from './bots-caller-gates'
import { ZTC_EVENT_RULE_METHODS } from './ztc-events-rule-methods'

const RESERVED_INTERNAL_EVENT_PREFIXES = [
  'delegation.',
  'local.',
  'worker.',
  'automation.',
  'bot.turn.',
  'pipeline.',
  'card.'
] as const

export const ZTC_EVENTS_METHODS = [
  defineMethod({
    name: 'events.rules.list',
    permission: 'workspace',
    params: ZtcEventRulesListParams,
    handler: async (_params, { runtime }) => {
      const { engine } = runtime.ztcEvents
      const [rules, lastRuns] = await Promise.all([engine.listRules(), engine.latestRuleRuns()])
      return { rules, lastRuns }
    }
  }),
  ...ZTC_EVENT_RULE_METHODS,
  defineMethod({
    name: 'events.emit',
    permission: 'workspace',
    params: ZtcEventEmitParams,
    handler: async (params, context) => {
      if (!context.caller || context.plugin || isPairedBrowserCaller(context)) {
        throw new InvalidArgumentError('Unauthorized caller cannot emit events.')
      }
      const resolved = resolveCallerBotFromRpc(context, params)
      const isHumanCli = isLocalHumanCliCaller(context, params, resolved)
      const hostDesktopOwner = isHostDesktopOwner(context)
      if (!resolved.isAgent && !hostDesktopOwner) {
        assertHostDesktopOwner(
          context,
          'Emitting events requires desktop owner access or an authenticated bot/CLI caller.'
        )
      }
      const isHostHumanOwner = hostDesktopOwner || (isHumanCli && context.pairedDeviceId === undefined)
      const lowerType = params.type.toLowerCase()
      if (
        !isHostHumanOwner &&
        RESERVED_INTERNAL_EVENT_PREFIXES.some((prefix) => lowerType.startsWith(prefix))
      ) {
        throw new InvalidArgumentError(
          `Non-local or agent callers cannot emit reserved internal event type "${params.type}". Use "bot.custom" or a custom namespace.`
        )
      }
      const callerBot = resolved.callerBot
      const safeSource = isHostHumanOwner
        ? (params.source ?? (hostDesktopOwner ? 'owner' : 'cli'))
        : callerBot
          ? `bot:${callerBot.id}`
          : 'agent'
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
    handler: async (params, context) => context.runtime.ztcEvents.engine.listEventPage(params)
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
      const hasPrivilegedEnabledRoute = enabledRoutes.some(
        (route) =>
          route.action.kind === 'run_command' ||
          (route.action.kind === 'run_pipeline' && route.action.allowTrustedTools === true)
      )
      if (hasPrivilegedEnabledRoute) {
        assertHostDesktopOwner(
          context,
          'Replaying events when run_command or trusted-tool rules are active requires desktop owner access.'
        )
      }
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
      assertNonBrowserNonPluginCaller(
        context,
        'Unauthorized caller cannot record explicit event returns.'
      )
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
        assertHostDesktopOwner(
          context,
          'Only the desktop owner can reveal the local webhook token.'
        )
      }
      return { webhook: await context.runtime.ztcEvents.webhook.status(params.revealToken) }
    }
  }),
  defineMethod({
    name: 'events.webhook.set',
    permission: 'host-admin',
    params: ZtcEventWebhookSetParams,
    handler: async (params, context) => {
      assertHostDesktopOwner(
        context,
        'Only the desktop owner can configure the local webhook listener.'
      )
      return { webhook: await context.runtime.ztcEvents.webhook.configure(params) }
    }
  })
] as const
