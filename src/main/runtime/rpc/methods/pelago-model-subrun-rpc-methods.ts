// RPC methods for listing/inspecting and stopping model subtasks (`pelago.models.botRuns`, `pelago.models.botStop`).
import {
  PelagoModelBotRunsParams,
  PelagoModelBotStopParams
} from '../../../../shared/ztc-bots/pelago-model-routing-rpc-params'
import {
  listSubrunsForCaller,
  stopSubrunForCaller
} from '../../../bots/pelago-model-routing/pelago-model-subrun-registry'
import { deliverOrWakeSettledSubrunBatch } from '../../../bots/pelago-model-routing/pelago-model-subrun-wake'
import {
  isLocalHumanCliCaller,
  resolveCallerBotFromRpc
} from '../../../bots/pelago-org/pelago-governance-runtime-auth'
import { defineMethod, InvalidArgumentError, type RpcContext } from '../core'
import { assertNonBrowserNonPluginCaller } from './bots-caller-gates'
import { resolvePelagoActsForOwner } from './pelago-acts-for-owner'
import { findPelagoBotBySelector } from './pelago-model-bot-actions-methods'

async function resolveSubrunCaller(
  context: RpcContext,
  params: { botId?: string; botToken?: string; callerSessionId?: string },
  command: string,
  allowLocalHumanCli = false
): Promise<{
  isOwner: boolean
  botId: string | undefined
  verifiedSessionId: string | undefined
  actsForOwner: boolean
}> {
  assertNonBrowserNonPluginCaller(context, `Unauthorized caller for ${command}.`)
  const resolved = resolveCallerBotFromRpc(context, params)
  const isOwner =
    !resolved.isAgent || (allowLocalHumanCli && isLocalHumanCliCaller(context, params, resolved))
  if (isOwner) {
    const bot = params.botId ? findPelagoBotBySelector(context, params.botId) : null
    return { isOwner: true, botId: bot?.id, verifiedSessionId: undefined, actsForOwner: true }
  }
  const verifiedSessionId = resolved.verifiedSessionId
  if (
    verifiedSessionId &&
    (context.runtime.lookAround?.botOfLook(verifiedSessionId) ||
      context.runtime.lookAround?.botOfTidyUp(verifiedSessionId))
  ) {
    throw new InvalidArgumentError(
      'Model subtask commands are not permitted inside read-only Look around or Tidy-up runs.'
    )
  }
  const actsForOwner = await resolvePelagoActsForOwner(context, false, verifiedSessionId)
  if (!resolved.callerBot || (!params.botToken?.trim() && !(verifiedSessionId && actsForOwner))) {
    throw new InvalidArgumentError(`Run \`${command}\` inside an active bot session.`)
  }
  if (
    params.botId &&
    findPelagoBotBySelector(context, params.botId).id !== resolved.callerBot.id
  ) {
    throw new InvalidArgumentError('An employee can only inspect or stop their own model subtasks.')
  }
  return {
    isOwner: false,
    botId: resolved.callerBot.id,
    verifiedSessionId,
    actsForOwner
  }
}

export const PELAGO_MODEL_SUBRUN_RPC_METHODS = [
  defineMethod({
    name: 'pelago.models.botRuns',
    permission: 'workspace',
    params: PelagoModelBotRunsParams,
    handler: async (params, context) => {
      assertNonBrowserNonPluginCaller(context, 'Unauthorized caller for pelago bot model runs.')
      const caller = await resolveSubrunCaller(context, params, 'pelago bot model runs', true)
      const res = await listSubrunsForCaller({
        isOwner: caller.isOwner,
        botId: caller.botId,
        id: params.id,
        status: params.status,
        limit: params.limit
      })
      if (params.id && !res.run) {
        throw new InvalidArgumentError(
          `Model subtask "${params.id}" was not found or belongs to another employee.`
        )
      }
      return res
    }
  }),

  defineMethod({
    name: 'pelago.models.botStop',
    permission: 'workspace',
    params: PelagoModelBotStopParams,
    handler: async (params, context) => {
      assertNonBrowserNonPluginCaller(context, 'Unauthorized caller for pelago bot model stop.')
      const caller = await resolveSubrunCaller(context, params, 'pelago bot model stop')
      if (!caller.isOwner && !caller.actsForOwner) {
        throw new InvalidArgumentError(
          'Stopping a model subtask requires a turn acting for the owner.'
        )
      }
      try {
        const res = await stopSubrunForCaller(context.runtime, {
          isOwner: caller.isOwner,
          botId: caller.botId,
          id: params.id
        })
        if (res.batchToCheck) {
          void deliverOrWakeSettledSubrunBatch(
            context.runtime,
            res.batchToCheck.callerSessionId,
            res.batchToCheck.batchKey
          ).catch(() => undefined)
        }
        return { ok: true as const, stopped: res.stopped, run: res.run }
      } catch (error) {
        throw new InvalidArgumentError(error instanceof Error ? error.message : String(error))
      }
    }
  })
]
