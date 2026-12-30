// Governed bot self-routing RPC methods (`pelago.models.botRun` & `pelago.models.botSwitch`).
import type { Bot } from '../../../../shared/bot-types'
import { isBotGroupMemberSession } from '../../../../shared/bots/bot-group'
import {
  PelagoModelBotRunParams,
  PelagoModelBotSwitchParams
} from '../../../../shared/ztc-bots/pelago-model-routing-rpc-params'
import { requireStructuredHost } from '../../../bots/bot-structured-host'
import {
  switchBotSessionProviderInPlace,
  syncBotAfterOwnerModelUpdate
} from '../../../bots/pelago-bot-provider-switch'
import {
  cancelPendingNextTurnRestore,
  computeSessionModelSwitchPlan,
  scheduleNextTurnModelRestore
} from '../../../bots/pelago-model-routing/pelago-model-next-turn-restore'
import {
  canAutoSwitch,
  recordAutoSwitch
} from '../../../bots/pelago-model-routing/pelago-model-router'
import { resolveBotModelRouteRuntime } from '../../../bots/pelago-model-routing/pelago-model-router-runtime'
import { executeBotModelSubrun } from '../../../bots/pelago-model-routing/pelago-model-subrun'
import { recordStepSubAgent } from '../../../bots/pelago-pipelines/pelago-pipeline-tool-record'
import { describeBotModelChange } from '../../../bots/pelago-org/pelago-bot-model-change'
import {
  authorizePelagoGovernance,
  isLocalHumanCliCaller,
  resolveCallerBotFromRpc
} from '../../../bots/pelago-org/pelago-governance-runtime-auth'
import { defineMethod, InvalidArgumentError, type RpcContext } from '../core'
import { assertNonBrowserNonPluginCaller } from './bots-caller-gates'
import { resolvePelagoActsForOwner } from './pelago-acts-for-owner'

export function findPelagoBotBySelector(context: RpcContext, selector: string): Bot {
  context.runtime.bots.assertEnabled()
  const raw = selector.trim()
  const key = raw.toLowerCase()
  const bots = context.runtime.bots.list()
  const bot = bots.find((e) => e.id === raw) ?? bots.find((e) => e.name.toLowerCase() === key)
  if (!bot) {
    throw new InvalidArgumentError(`Bot not found: ${selector}`)
  }
  return bot
}

async function resolveBotActionCaller(
  context: RpcContext,
  params: { botId?: string; botToken?: string; callerSessionId?: string },
  command: string
): Promise<{ isOwner: boolean; bot: Bot; verifiedSessionId: string | undefined }> {
  assertNonBrowserNonPluginCaller(context, `Unauthorized caller for ${command}.`)
  const resolved = resolveCallerBotFromRpc(context, params)
  const isOwner = !resolved.isAgent || isLocalHumanCliCaller(context, params, resolved)
  const sealed = Boolean(resolved.callerBot && resolved.verifiedSessionId)
  // The transport pins a sealed shell to its chat, as `bot artifact` relies on. Pelago Direct
  // withholds the token on turns its owner did not start, so without one the turn must be the owner's.
  if (
    !isOwner && !params.botToken?.trim() &&
    !(sealed && (await resolvePelagoActsForOwner(context, false, resolved.verifiedSessionId)))
  ) {
    const why = sealed ? 'in a turn its owner started; an outside trigger started this one' : 'verified ORCA_BOT_TOOLS_TOKEN required'
    throw new InvalidArgumentError(`Run \`${command}\` from an active bot session (${why}).`)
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
      const { isOwner, bot, verifiedSessionId } = await resolveBotActionCaller(
        context,
        params,
        'pelago bot model run'
      )
      if (!isOwner && !verifiedSessionId) {
        throw new InvalidArgumentError(
          'Run `pelago bot model run` inside a verified active bot session (ORCA_AGENT_SESSION_ID required).'
        )
      }
      assertNotBackgroundReadOnlySession(context, verifiedSessionId)
      const actsForOwner = await resolvePelagoActsForOwner(context, isOwner, verifiedSessionId)
      const { botToken: _tok, botId: _bid, callerSessionId: _csid, ...runOpts } = params
      const result = await executeBotModelSubrun(context.runtime, {
        ...runOpts,
        bot,
        isOwner,
        callerSessionId: verifiedSessionId,
        actsForOwner
      })
      recordStepSubAgent(verifiedSessionId, [result.agent, result.model].filter(Boolean).join(' / '))
      return result
    }
  }),

  defineMethod({
    name: 'pelago.models.botSwitch',
    permission: 'workspace',
    params: PelagoModelBotSwitchParams,
    handler: async (params, context) => {
      const { isOwner, bot, verifiedSessionId } = await resolveBotActionCaller(
        context,
        params,
        'pelago bot model switch'
      )
      const scope = params.scope ?? 'session'
      const actsForOwner = await resolvePelagoActsForOwner(context, isOwner, verifiedSessionId)
      const { tier, specialty, agent, providerId, model, effort, requiresTools } = params
      const { decision, effective } = await resolveBotModelRouteRuntime(context.runtime, bot, {
        tier,
        specialty,
        agent,
        providerId,
        model,
        effort,
        requiresTools,
        allowHttpDirect: false,
        actsForOwner
      })
      const decisionFabric =
        decision.providerId && decision.model
          ? { providerId: decision.providerId, modelId: decision.model }
          : null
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
            summary: `Switch default model of ${bot.name} to ${decision.agent}${decision.providerId ? `@${decision.providerId}` : ''}${decision.model ? ` (${decision.model})` : ''}${bot.permissionMode === 'full-access' ? ' [keeps full-access]' : ''}`,
            reason: params.reason,
            payloadJson: JSON.stringify({
              botId: bot.id,
              agent: decision.agent,
              launch: launch ?? null,
              modelFabric: decisionFabric,
              modelChange: await describeBotModelChange(bot, { agent: decision.agent, launch: launch ?? null, modelFabric: decisionFabric }),
              reason: params.reason
            })
          })
          return { ok: true as const, scope, pendingApproval: true as const, proposal, decision }
        }
        const updated = await context.runtime.bots.update(bot.id, {
          agent: decision.agent,
          launch: launch ?? null,
          modelFabric: decisionFabric
        })
        const sync = await syncBotAfterOwnerModelUpdate(context.runtime, bot, updated, {
          agent: true,
          launch: true,
          modelFabric: true
        })
        const snap = (b: Bot) =>
          JSON.stringify({
            agent: b.agent,
            launch: b.launch ?? null,
            modelFabric: b.modelFabric ?? null
          })
        const label = `${decision.agent}${decision.providerId ? `@${decision.providerId}` : ''}${decision.model ? ` (${decision.model})` : ''}`
        await context.runtime.pelagoOrg
          .recordAudit({
            actorKind: gate.actorKind,
            actorBotId: gate.actorBot?.id ?? null,
            actorBotName: gate.actorBot?.name ?? 'Owner',
            authorizedByBotId: gate.authorizedByBotId,
            delegationId: gate.delegationId,
            action: 'bot.configure',
            targetId: bot.id,
            summary: `Switched default model of ${bot.name} to ${label}`,
            reason: params.reason,
            beforeJson: snap(bot),
            afterJson: snap(updated)
          })
          .catch(() => undefined)
        if (sync?.warning) {
          return { ok: true as const, scope, applied: 'partial' as const, decision, modelSyncWarning: sync.warning }
        }
        return { ok: true as const, scope, applied: 'immediate' as const, decision }
      }

      if (!isOwner && !actsForOwner) {
        throw new InvalidArgumentError(
          'Your own model is the owner\u2019s choice. Use `pelago bot model run` to give a part of the work to a sub-agent on another model.'
        )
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
            `Auto-switch limit reached (max 2 per 10 min). Use \`pelago bot model run\` for a parallel subtask or retry in ${Math.ceil(throttle.retryAfterMs / 1000)}s.`
          )
        }
      }
      const host = await requireStructuredHost(context.runtime).catch(() => null)
      const plan = computeSessionModelSwitchPlan({
        bot,
        prevRecord: host?.deps.store.getRecord(targetSessionId),
        targetAgent: decision.agent,
        launch,
        decisionFabric
      })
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
          replaceOptions: true,
          ...(plan.targetFabric !== undefined ? { modelFabric: plan.targetFabric } : {})
        }
      )
      if (!switched.ok) {
        throw new InvalidArgumentError(switched.error)
      }
      const { applied } = switched.result
      if (!isOwner && applied !== 'unchanged') {
        recordAutoSwitch(targetSessionId)
      }
      if (scope === 'next-turn' && plan.changedTarget) {
        scheduleNextTurnModelRestore(
          context.runtime,
          bot,
          targetSessionId,
          { agent: plan.prevAgent, launch: plan.prevLaunch, modelFabric: plan.prevModelFabric },
          decision.agent,
          { expectedModel: launch?.model, expectedModelFabric: plan.targetFabric, applied }
        )
      } else {
        cancelPendingNextTurnRestore(targetSessionId)
      }
      return { ok: true as const, scope, sessionId: targetSessionId, applied, decision }
    }
  })
]
