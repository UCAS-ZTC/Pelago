// RPC methods for unified automatic run history (`automation.unifiedRuns.list`) and
// the global automation emergency stop switch (`automation.emergencyStop.get`, `automation.emergencyStop.set`).
import {
  AutomationEmergencyStopGetParams,
  AutomationEmergencyStopSetParams,
  AutomationUnifiedRunsBriefingRecentParams,
  AutomationUnifiedRunsListParams
} from '../../../../../shared/rpc-contract/automations/automation-unified-runs-params'
import {
  collectEmergencyStopHeldWork,
  getRuntimeEmergencyStopStatus,
  redactEmergencyStopStatusForCaller
} from '../../../../automations/emergency-stop/automation-emergency-stop-gate'
import {
  executeAutomationEmergencyStop,
  formatNeedsHeldChoiceMessage
} from '../../../../automations/emergency-stop/automation-emergency-stop-service'
import { hasOwnRunsAtWork } from '../../../../automations/emergency-stop/automation-own-runs'
import { queryBriefingRecentRuns } from '../../../../automations/unified-runs/unified-run-briefing-service'
import { queryUnifiedRunHistory } from '../../../../automations/unified-runs/unified-run-history-service'
import { botTurnFor } from '../../../../bots/bot-turn-for'
import {
  authorizePelagoGovernance,
  isLocalHumanCliCaller,
  resolveCallerBotFromRpc
} from '../../../../bots/pelago-org/pelago-governance-runtime-auth'
import { defineMethod, InvalidArgumentError } from '../../core'
import { assertNonBrowserNonPluginCaller } from '../bots-caller-gates'

async function resolveAuthorizedUnifiedRunsCaller(
  methodName: string,
  params: Record<string, unknown>,
  context: Parameters<typeof assertNonBrowserNonPluginCaller>[0] & {
    runtime: Parameters<typeof botTurnFor>[0]
  }
) {
  const resolved = resolveCallerBotFromRpc(context, params)
  if (resolved.isAgent && !resolved.callerBot && !isLocalHumanCliCaller(context, params, resolved)) {
    throw new InvalidArgumentError(
      `${methodName} requires the owner or a verified employee session.`
    )
  }
  if (resolved.callerBot) {
    if (resolved.callerBot.paused) {
      throw new InvalidArgumentError(
        `Paused employee "${resolved.callerBot.name}" cannot read run history.`
      )
    }
    const isLookAround = Boolean(
      resolved.verifiedSessionId &&
        context.runtime.lookAround?.botOfLook?.(resolved.verifiedSessionId) !== null
    )
    if (!isLookAround) {
      const turnFor = resolved.verifiedSessionId
        ? await botTurnFor(context.runtime, resolved.verifiedSessionId, {
            verifiedSessionId: resolved.verifiedSessionId
          })
        : 'none'
      if (turnFor !== 'owner') {
        throw new InvalidArgumentError(
          `${methodName} requires verified owner turn provenance (blocked for external triggers).`
        )
      }
    }
  }
  return resolved
}

export const AUTOMATION_UNIFIED_RUNS_METHODS = [
  defineMethod({
    name: 'automation.unifiedRuns.list',
    permission: 'workspace',
    params: AutomationUnifiedRunsListParams,
    handler: async (params, context) => {
      assertNonBrowserNonPluginCaller(
        context,
        'automation.unifiedRuns.list requires the desktop host, paired owner device, or a verified employee session.'
      )
      const resolved = await resolveAuthorizedUnifiedRunsCaller(
        'automation.unifiedRuns.list',
        params,
        context
      )
      return queryUnifiedRunHistory(context.runtime, resolved.callerBot, {
        kinds: params.kinds,
        botId: params.botId,
        outcomes: params.outcomes,
        timeRange: params.timeRange,
        sinceMs: params.sinceMs,
        untilMs: params.untilMs,
        query: params.query,
        limit: params.limit,
        cursor: params.cursor
      })
    }
  }),

  defineMethod({
    name: 'automation.unifiedRuns.briefingRecent',
    permission: 'workspace',
    params: AutomationUnifiedRunsBriefingRecentParams,
    handler: async (params, context) => {
      assertNonBrowserNonPluginCaller(
        context,
        'automation.unifiedRuns.briefingRecent requires the desktop host, paired owner device, or a verified employee session.'
      )
      const resolved = await resolveAuthorizedUnifiedRunsCaller(
        'automation.unifiedRuns.briefingRecent',
        params,
        context
      )
      return queryBriefingRecentRuns(context.runtime, resolved.callerBot, {
        sinceMs: params.sinceMs,
        untilMs: params.untilMs,
        limit: params.limit
      })
    }
  }),

  defineMethod({
    name: 'automation.emergencyStop.get',
    permission: 'workspace',
    params: AutomationEmergencyStopGetParams,
    handler: async (params, context) => {
      assertNonBrowserNonPluginCaller(
        context,
        'automation.emergencyStop.get requires the desktop host, paired owner device, or a verified employee session.'
      )
      const resolved = resolveCallerBotFromRpc(context, params)
      if (resolved.isAgent && !resolved.callerBot && !isLocalHumanCliCaller(context, params, resolved)) {
        throw new InvalidArgumentError(
          'automation.emergencyStop.get requires the owner or a verified employee session.'
        )
      }
      const [status, ownRunsGoOn] = await Promise.all([
        getRuntimeEmergencyStopStatus(context.runtime),
        // Only for the sentence in the owner's window; unknown, the window says nothing of it.
        resolved.callerBot ? false : hasOwnRunsAtWork(context.runtime).catch(() => false)
      ])
      return redactEmergencyStopStatusForCaller(ownRunsGoOn ? { ...status, ownRunsGoOn } : status, resolved.callerBot)
    }
  }),

  defineMethod({
    name: 'automation.emergencyStop.set',
    permission: 'workspace',
    params: AutomationEmergencyStopSetParams,
    handler: async (params, context) => {
      const action = params.stopped ? 'automation.emergency_stop' : 'automation.emergency_resume'
      const decision = await authorizePelagoGovernance(context, params, { action })
      if (decision.verdict === 'propose' && decision.actorBot) {
        const held = !params.stopped
          ? await collectEmergencyStopHeldWork(context.runtime)
          : null
        if (held && held.heldCount > 0 && !params.resumeHeldMode) {
          const status = await getRuntimeEmergencyStopStatus(context.runtime)
          return {
            ok: false as const,
            needsHeldChoice: true as const,
            state: status,
            message: formatNeedsHeldChoiceMessage(held)
          }
        }
        const heldCount = held?.heldCount ?? 0
        const summary = params.stopped
          ? 'Stop all automatic runs'
          : heldCount > 0
            ? params.resumeHeldMode === 'sequential'
              ? `Resume automatic runs and catch up ${heldCount} held items one by one`
              : `Resume automatic runs and skip ${heldCount} held items`
            : 'Resume all automatic runs'
        const proposal = await context.runtime.pelagoOrg.createProposal({
          actorBotId: decision.actorBot.id,
          actorBotName: decision.actorBot.name,
          authorizedByBotId: decision.authorizedByBotId,
          delegationId: decision.delegationId,
          action,
          targetId: 'global',
          summary,
          reason: params.reason ?? null,
          payloadJson: JSON.stringify({
            stopped: params.stopped,
            stopRunning: params.stopRunning !== false,
            ...(params.resumeHeldMode ? { resumeHeldMode: params.resumeHeldMode } : {}),
            ...(held
              ? {
                  heldCount: held.heldCount,
                  heldEventsCount: held.heldEventsCount,
                  heldOnceCount: held.heldOnceCount
                }
              : {}),
            ...(params.reason ? { reason: params.reason } : {})
          })
        })
        const status = await getRuntimeEmergencyStopStatus(context.runtime)
        return {
          ok: true as const,
          proposalCreated: true,
          proposalId: proposal.proposalId,
          state: status
        }
      }
      return executeAutomationEmergencyStop(
        context.runtime,
        {
          actorKind: decision.actorKind,
          actorBotId: decision.actorBot?.id ?? null,
          actorName: decision.actorBot?.name ?? null,
          authorizedByBotId: decision.authorizedByBotId,
          delegationId: decision.delegationId
        },
        {
          stopped: params.stopped,
          stopRunning: params.stopRunning,
          resumeHeldMode: params.resumeHeldMode,
          reason: params.reason
        }
      )
    }
  })
] as const
