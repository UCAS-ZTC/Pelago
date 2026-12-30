// Shared caller-provenance helper for Pelago SOP Pipeline RPC handlers.
import { botTurnFor } from '../../../bots/bot-turn-for'
import {
  isLocalHumanCliCaller,
  resolveCallerBotFromRpc
} from '../../../bots/pelago-org/pelago-governance-runtime-auth'
import { InvalidArgumentError, type RpcContext } from '../core'
import { isPairedBrowserCaller } from './bots-caller-gates'

export async function resolveRunCallerProvenance(
  context: RpcContext,
  params: { callerSessionId?: string; botToken?: string }
) {
  if (!context.caller || Boolean(context.plugin) || isPairedBrowserCaller(context)) {
    throw new InvalidArgumentError(
      'Pipeline operation requires the owner desktop/CLI or a verified local bot session.'
    )
  }
  const resolved = resolveCallerBotFromRpc(context, params)
  const isHumanCli = isLocalHumanCliCaller(context, params, resolved)
  const isOwner = !resolved.isAgent || isHumanCli
  if (!isOwner && !resolved.callerBot) {
    throw new InvalidArgumentError(
      'Pipeline operation requires the owner desktop/CLI or a verified local bot session.'
    )
  }
  const turnActsForOwner =
    !isOwner && resolved.callerBot && resolved.verifiedSessionId
      ? (await botTurnFor(context.runtime, resolved.verifiedSessionId, {
          verifiedSessionId: resolved.verifiedSessionId
        })) === 'owner'
      : false
  const actsForOwner = isOwner || turnActsForOwner
  return {
    isOwner,
    isHumanCli,
    actsForOwner,
    provenance: actsForOwner ? ('owner' as const) : ('external' as const),
    callerBot: resolved.callerBot,
    callerBotId: resolved.callerBot?.id ?? null,
    verifiedSessionId: resolved.verifiedSessionId ?? null
  }
}
