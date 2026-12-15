// Owner-or-self-bot authorization helpers for `bots.composio.*` RPC mutations.
import type { Bot } from '../../../../shared/bot-types'
import { botOfCaller } from '../../../bots/bot-of-caller'
import { LOOK_AROUND_REFUSAL } from '../../../bots/bot-look-around-policy'
import {
  isLocalHumanCliCaller,
  resolveCallerBotFromRpc
} from '../../../bots/pelago-org/pelago-governance-runtime-auth'
import type { OrcaRuntimeService } from '../../orca-runtime'
import { isAgentRpcCaller } from '../callers/rpc-caller-identity'
import { InvalidArgumentError, type RpcContext } from '../core'
import { getContextBotCliAuth } from '../server/bot-cli-auth-tokens'

export function composioTargetBotOf(runtime: OrcaRuntimeService, botId: string): Bot {
  const bot = runtime.bots.list().find((entry) => entry.id === botId)
  if (!bot) {
    throw new InvalidArgumentError('bot_not_found')
  }
  return bot
}

export function assertOwnerOrSelfBotForComposio(
  context: RpcContext,
  targetBotId: string,
  callerFields: { callerSessionId?: string; botToken?: string } = {}
): void {
  const resolved = resolveCallerBotFromRpc(context, callerFields)
  if (!resolved.isAgent || isLocalHumanCliCaller(context, callerFields, resolved)) {
    return
  }
  if (!resolved.callerBot) {
    throw new InvalidArgumentError(
      'Only the owner or the bot itself can manage its Composio apps.'
    )
  }
  if (resolved.callerBot.id !== targetBotId) {
    throw new InvalidArgumentError('A bot can only manage its own Composio apps.')
  }
}

/** The bot a setup card is for: the chat the command ran from, or the bot named. */
export function setupBot(
  params: { callerSessionId?: string; botId?: string },
  context: RpcContext
): Bot {
  const { runtime } = context
  runtime.bots.assertEnabled()
  const botCliAuth = getContextBotCliAuth(context)
  if (botCliAuth) {
    const resolved = resolveCallerBotFromRpc(context, {
      callerSessionId: params.callerSessionId
    })
    if (!resolved.callerBot) {
      throw new InvalidArgumentError(
        'Only the owner or the bot itself can manage its Composio apps.'
      )
    }
    if (params.botId && params.botId !== resolved.callerBot.id) {
      throw new InvalidArgumentError('A bot can only manage its own Composio apps.')
    }
    if (resolved.verifiedSessionId && runtime.lookAround.botOfLook(resolved.verifiedSessionId)) {
      throw new InvalidArgumentError(LOOK_AROUND_REFUSAL)
    }
    return resolved.callerBot
  }
  if (isAgentRpcCaller(context.caller)) {
    if (params.callerSessionId) {
      const bot = botOfCaller(runtime, params.callerSessionId, context.pairedDeviceId)
      if (!bot) {
        throw new InvalidArgumentError(
          'Only the owner or the bot itself can manage its Composio apps.'
        )
      }
      if (params.botId && params.botId !== bot.id) {
        throw new InvalidArgumentError('A bot can only manage its own Composio apps.')
      }
      if (runtime.lookAround.botOfLook(params.callerSessionId)) {
        throw new InvalidArgumentError(LOOK_AROUND_REFUSAL)
      }
      return bot
    }
    if (context.pairedDeviceId === undefined && context.caller?.kind === 'local-cli') {
      if (!params.botId) {
        throw new InvalidArgumentError("Run this from a bot's chat, or name the bot.")
      }
      return composioTargetBotOf(runtime, params.botId)
    }
    throw new InvalidArgumentError(
      'Only the owner or the bot itself can manage its Composio apps.'
    )
  }
  const bot = botOfCaller(runtime, params.callerSessionId, context.pairedDeviceId)
  if (bot) {
    if (params.callerSessionId && runtime.lookAround.botOfLook(params.callerSessionId)) {
      throw new InvalidArgumentError(LOOK_AROUND_REFUSAL)
    }
    return bot
  }
  if (!params.botId) {
    throw new InvalidArgumentError("Run this from a bot's chat, or name the bot.")
  }
  return composioTargetBotOf(runtime, params.botId)
}
