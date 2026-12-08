// Governed bot self-routing RPC methods (`pelago.models.botRun` & `pelago.models.botSwitch`).
import type { Bot } from '../../../../shared/bot-types'
import { isBotGroupMemberSession } from '../../../../shared/bots/bot-group'
import {
  PelagoModelBotRunParams,
  PelagoModelBotSwitchParams
} from '../../../../shared/ztc-bots/pelago-model-routing-rpc-params'
import { requireStructuredHost } from '../../../bots/bot-structured-host'
import { botTurnFor } from '../../../bots/bot-turn-for'
import {
  switchBotSessionProviderInPlace,
  syncBotAfterOwnerModelUpdate
} from '../../../bots/pelago-bot-provider-switch'
import {
  cancelPendingNextTurnRestore,
  scheduleNextTurnModelRestore
} from '../../../bots/pelago-model-routing/pelago-model-next-turn-restore'
import {
  canAutoSwitch,
  recordAutoSwitch
} from '../../../bots/pelago-model-routing/pelago-model-router'
import { resolveBotModelRouteRuntime } from '../../../bots/pelago-model-routing/pelago-model-router-runtime'
import { executeBotModelSubrun } from '../../../bots/pelago-model-routing/pelago-model-subrun'
import {
  authorizePelagoGovernance,
  resolveCallerBotFromRpc
} from '../../../bots/pelago-org/pelago-governance-runtime-auth'
import { defineMethod, InvalidArgumentError, type RpcContext } from '../core'

export function findPelagoBotBySelector(context: RpcContext, selector: string): Bot {
  context.runtime.bots.assertEnabled()
  const key = selector.trim().toLowerCase()
  const bot =
    context.runtime.bots.list().find((entry) => entry.id === selector.trim()) ??
    context.runtime.bots.list().find((entry) => entry.name.toLowerCase() === key)
  if (!bot) {
    throw new InvalidArgumentError(`Bot not found: ${selector}`)
  }
  return bot
}

export async function resolvePelagoActsForOwner(
  context: RpcContext,
  isHumanOwner: boolean,
  verifiedSessionId: string | undefined
): Promise<boolean> {
  if (isHumanOwner) {
    return true
  }
  if (!verifiedSessionId) {
    return false
  }
  try {
    return (await botTurnFor(context.runtime, verifiedSessionId, { verifiedSessionId })) === 'owner'
  } catch {
    return false
  }
}

function resolveBotActionCaller(
  context: RpcContext,
  params: { botId?: string; botToken?: string; callerSessionId?: string },
  command: string
): { isOwner: boolean; bot: Bot; verifiedSessionId: string | undefined } {
  const resolved = resolveCallerBotFromRpc(context, params)
  const isOwner = !resolved.isAgent
  if (!isOwner && !params.botToken?.trim()) {
    throw new InvalidArgumentError(
      `Run \`${command}\` from an active bot session (verified ORCA_BOT_TOOLS_TOKEN required).`
    )
  }
  const bot = isOwner
    ? params.botId
      ? findPelagoBotBySelector(context, params.botId)
      : null
    : resolved.callerBot
  if (!bot) {
    throw new InvalidArgumentError(
      isOwner ? 'Pass botId.' : `Run \`${command}\` inside an active bot session.`
    )
  }
  if (!isOwner && params.botId && findPelagoBotBySelector(context, params.botId).id !== bot.id) {
    throw new InvalidArgumentError('A bot may only invoke model actions for itself.')
  }
  return { isOwner, bot, verifiedSessionId: resolved.verifiedSessionId }
}

function assertNotBackgroundReadOnlySession(context: RpcContext, sessionId?: string): void {
  if (
    sessionId &&
    (context.runtime.lookAround?.botOfLook(sessionId) ||
      context.runtime.lookAround?.botOfTidyUp(sessionId))
  ) {
    throw new InvalidArgumentError(
      'Model routing commands are not permitted inside read-only Look around or Tidy-up runs.'
    )
  }
}

export const PELAGO_MODEL_BOT_ACTION_METHODS = [
  defineMethod({
    name: 'pelago.models.botRun',
    permission: 'workspace',
    params: PelagoModelBotRunParams,
    handler: async (params, context) => {
      const { isOwner, bot, verifiedSessionId } = resolveBotActionCaller(
        context,
        params,
        'orca bot model run'
      )
      if (!isOwner && !verifiedSessionId) {
        throw new InvalidArgumentError(
          'Run `orca bot model run` inside a verified active bot session (ORCA_AGENT_SESSION_ID required).'
        )
      }
      assertNotBackgroundReadOnlySession(context, verifiedSessionId)
      const actsForOwner = await resolvePelagoActsForOwner(context, isOwner, verifiedSessionId)
      return executeBotModelSubrun(context.runtime, {
        bot,
        isOwner,
        callerSessionId: verifiedSessionId,
        actsForOwner,
        tier: params.tier,
        specialty: params.specialty,
        agent: params.agent,
        model: params.model,
        effort: params.effort,
        cwd: params.cwd,
        async: params.async,
        context: params.context,
        requiresTools: params.requiresTools,
        escalateOnFailure: params.escalateOnFailure,
        reason: params.reason,
        prompt: params.prompt
      })
    }
  }),

  defineMethod({
    name: 'pelago.models.botSwitch',
    permission: 'workspace',
    params: PelagoModelBotSwitchParams,
    handler: async (params, context) => {
      const { isOwner, bot, verifiedSessionId } = resolveBotActionCaller(
        context,
        params,
        'orca bot model switch'
      )
      const scope = params.scope ?? 'session'
      const actsForOwner = await resolvePelagoActsForOwner(context, isOwner, verifiedSessionId)
      const { decision, effective } = await resolveBotModelRouteRuntime(context.runtime, bot, {
        tier: params.tier,
        specialty: params.specialty,
        agent: params.agent,
        model: params.model,
        effort: params.effort,
        requiresTools: params.requiresTools,
        actsForOwner
      })
      const launch =
        decision.model || decision.effort
          ? {
              ...(decision.model ? { model: decision.model } : {}),
              ...(decision.effort ? { options: { effort: decision.effort } } : {})
            }
          : undefined

      if (scope === 'default') {
        if (!isOwner && !actsForOwner) {
          throw new InvalidArgumentError(
            'External non-owner turns cannot propose permanent default model changes.'
          )
        }
        const gate = await authorizePelagoGovernance(context, params, {
          action: 'bot.configure',
          targetBotId: bot.id,
          touchesDefaultModel: true
        })
        if (gate.verdict === 'propose') {
          const proposal = await context.runtime.pelagoOrg.createProposal({
            actorBotId: bot.id,
            actorBotName: bot.name,
            authorizedByBotId: gate.authorizedByBotId,
            delegationId: gate.delegationId,
            action: 'bot.configure',
            targetId: bot.id,
            summary: `Switch default model of ${bot.name} to ${decision.agent}${decision.model ? ` (${decision.model})` : ''}${bot.permissionMode === 'full-access' ? ' [keeps full-access]' : ''}`,
            reason: params.reason,
            payloadJson: JSON.stringify({
              botId: bot.id,
              agent: decision.agent,
              ...(launch ? { launch } : {}),
              reason: params.reason
            })
          })
          return { ok: true as const, scope, pendingApproval: true as const, proposal, decision }
        }
        const updated = await context.runtime.bots.update(bot.id, {
          agent: decision.agent,
          launch: launch ?? null,
          modelFabric: null
        })
        await syncBotAfterOwnerModelUpdate(context.runtime, bot, updated, {
          agent: true,
          launch: true,
          modelFabric: true
        })
        await context.runtime.pelagoOrg
          .recordAudit({
            actorKind: gate.actorKind,
            actorBotId: gate.actorBot?.id ?? null,
            actorBotName: gate.actorBot?.name ?? 'Owner',
            authorizedByBotId: gate.authorizedByBotId,
            delegationId: gate.delegationId,
            action: 'bot.configure',
            targetId: bot.id,
            summary: `Switched default model of ${bot.name} to ${decision.agent}${decision.model ? ` (${decision.model})` : ''}`,
            reason: params.reason,
            beforeJson: JSON.stringify({ agent: bot.agent, launch: bot.launch ?? null }),
            afterJson: JSON.stringify({ agent: updated.agent, launch: updated.launch ?? null })
          })
          .catch(() => undefined)
        return { ok: true as const, scope, applied: 'immediate' as const, decision }
      }

      if (!isOwner && effective.routingMode === 'fixed') {
        throw new InvalidArgumentError(
          'Autonomous model switching is disabled for this bot (routingMode is "fixed").'
        )
      }
      const targetSessionId = isOwner ? (verifiedSessionId ?? bot.chatSessionId) : verifiedSessionId
      if (!targetSessionId) {
        throw new InvalidArgumentError('No verified active session to switch.')
      }
      assertNotBackgroundReadOnlySession(context, targetSessionId)
      if (isBotGroupMemberSession(targetSessionId)) {
        throw new InvalidArgumentError(
          'Cannot switch model directly inside a group-member session.'
        )
      }
      if (!isOwner) {
        const throttle = canAutoSwitch(targetSessionId)
        if (!throttle.allowed) {
          throw new InvalidArgumentError(
            `Auto-switch limit reached (max 2 per 10 min). Use \`orca bot model run\` for a parallel subtask or retry in ${Math.ceil(throttle.retryAfterMs / 1000)}s.`
          )
        }
      }
      const host = await requireStructuredHost(context.runtime).catch(() => null)
      const prevRecord = host?.deps.store.getRecord(targetSessionId)
      const prevAgent = (prevRecord?.provider as Bot['agent'] | undefined) ?? bot.agent
      const fallbackPrevLaunch =
        prevAgent === bot.agent ? bot.launch : bot.launchByAgent?.[prevAgent]
      const prevOpts = prevRecord?.options
      const { model: prevRecModel, ...prevRestOpts } = prevOpts ?? {}
      const prevLaunch =
        prevOpts && Object.keys(prevOpts).length > 0
          ? {
              ...(prevRecModel ? { model: prevRecModel } : {}),
              ...(Object.keys(prevRestOpts).length > 0 ? { options: prevRestOpts } : {})
            }
          : fallbackPrevLaunch

      const switched = await switchBotSessionProviderInPlace(
        context.runtime,
        bot,
        targetSessionId,
        {
          targetAgent: decision.agent,
          launch,
          routingSource: isOwner ? 'user' : 'bot-self',
          routingReason: params.reason,
          tier: decision.tier,
          preservePermissionMode: isOwner || !decision.permissionStepDownRequired,
          resumePooledHandle: true,
          replaceOptions: true
        }
      )
      if (!switched.ok) {
        throw new InvalidArgumentError(switched.error)
      }
      if (!isOwner && switched.result.applied !== 'unchanged') {
        recordAutoSwitch(targetSessionId)
      }
      const changedTarget =
        prevAgent !== decision.agent ||
        (prevLaunch?.model ?? undefined) !== (launch?.model ?? undefined) ||
        (prevLaunch?.options?.effort ?? undefined) !== (launch?.options?.effort ?? undefined)
      if (scope === 'next-turn' && changedTarget) {
        scheduleNextTurnModelRestore(
          context.runtime,
          bot,
          targetSessionId,
          { agent: prevAgent, launch: prevLaunch },
          decision.agent,
          { expectedModel: launch?.model, applied: switched.result.applied }
        )
      } else {
        cancelPendingNextTurnRestore(targetSessionId)
      }
      return {
        ok: true as const,
        scope,
        sessionId: targetSessionId,
        applied: switched.result.applied,
        decision
      }
    }
  })
]
