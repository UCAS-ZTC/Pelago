// RPC methods for reporting scheduled run outcomes and owner actions on `needs_owner` pauses.
import { automationDayKey } from '../../../../../shared/automations/automation-limits'
import {
  AutomationNeedsOwnerPauseBotToday,
  AutomationNeedsOwnerResolve,
  AutomationRunResultSet
} from '../../../../../shared/rpc-contract/automations/automation-params'
import { recordVerifiedAutomationRunResult } from '../../../../automations/run-history/automation-run-result-registry'
import { botTurnFor } from '../../../../bots/bot-turn-for'
import { resolveCallerBotFromRpc } from '../../../../bots/pelago-org/pelago-governance-runtime-auth'
import { defineMethod, InvalidArgumentError } from '../../core'
import { assertHumanOwner, assertNonBrowserNonPluginCaller } from '../bots-caller-gates'

export const AUTOMATION_OUTCOME_METHODS = [
  defineMethod({
    name: 'automation.runResult.set',
    permission: 'workspace',
    params: AutomationRunResultSet,
    handler: async (params, context) => {
      assertNonBrowserNonPluginCaller(context, 'automation.runResult.set')
      const resolved = resolveCallerBotFromRpc(context, {
        callerSessionId: params.callerSessionId
      })
      if (!resolved.isAgent || !resolved.callerBot || !resolved.verifiedSessionId) {
        throw new InvalidArgumentError(
          'run-result can only be called by an authenticated employee session during a scheduled run.'
        )
      }
      if (resolved.callerBot.paused) {
        throw new InvalidArgumentError(
          `${resolved.callerBot.name} is paused and cannot report scheduled run outcomes.`
        )
      }
      const turnFor = await botTurnFor(context.runtime, resolved.verifiedSessionId, {
        verifiedSessionId: resolved.verifiedSessionId
      })
      const fromExternalTrigger = turnFor !== 'owner'
      try {
        return recordVerifiedAutomationRunResult(context.runtime, {
          callerSessionId: resolved.verifiedSessionId,
          callerBotId: resolved.callerBot.id,
          result: params.result,
          summary: params.summary,
          needs: params.needs,
          deliverables: params.deliverables,
          runId: params.runId,
          fromExternalTrigger
        })
      } catch (error) {
        throw new InvalidArgumentError(error instanceof Error ? error.message : String(error))
      }
    }
  }),

  defineMethod({
    name: 'automation.needsOwner.resolve',
    permission: 'workspace',
    params: AutomationNeedsOwnerResolve,
    handler: async (params, context) => {
      assertHumanOwner(context, 'Only the owner can resume a scheduled task waiting on them.')
      const resolvedCount = await context.runtime.pelagoOrg.automationGuards.resolve({
        automationId: params.automationId,
        resolvedBy: 'owner_button'
      })
      context.runtime.notifyAutomationsChanged({ reason: 'run' })
      void context.runtime.replayDeferredAutomationEvents?.(params.automationId).catch(() => {})
      return { automationId: params.automationId, resolved: resolvedCount > 0, count: resolvedCount }
    }
  }),

  defineMethod({
    name: 'automation.needsOwner.pauseBotToday',
    permission: 'workspace',
    params: AutomationNeedsOwnerPauseBotToday,
    handler: async (params, context) => {
      assertHumanOwner(context, 'Only the owner can pause an employee\u2019s scheduled tasks for today.')
      const bot = context.runtime.bots.list().find((entry) => entry.id === params.botId)
      if (!bot) {
        throw new InvalidArgumentError(`Employee not found: ${params.botId}`)
      }
      const paused = params.paused !== false
      const dayKey =
        params.dayKey?.trim() ||
        automationDayKey(Intl.DateTimeFormat().resolvedOptions().timeZone, Date.now())
      const result = await context.runtime.pelagoOrg.automationGuards.setBotPausedForDay(
        bot.id,
        dayKey,
        paused,
        paused ? (params.sourceAutomationId ?? null) : null
      )
      context.runtime.notifyAutomationsChanged({ reason: 'run' })
      if (!paused) {
        void context.runtime.replayDeferredAutomationEvents?.().catch(() => {})
      }
      return result
    }
  })
] as const
