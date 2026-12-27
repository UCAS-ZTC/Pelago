// Owner-or-self-bot authorization helpers for `bots.composio.*` RPC mutations.
import type { Bot } from '../../../../shared/bot-types'
import { botOfCaller } from '../../../bots/bot-of-caller'
import { LOOK_AROUND_REFUSAL, REPLY_ONLY_REFUSAL } from '../../../bots/bot-look-around-policy'
import {
  isLocalHumanCliCaller,
  resolveCallerBotFromRpc
} from '../../../bots/pelago-org/pelago-governance-runtime-auth'
import type { OrcaRuntimeService } from '../../orca-runtime'
import { isAgentRpcCaller } from '../callers/rpc-caller-identity'
import { InvalidArgumentError, type RpcContext } from '../core'
import { getContextBotCliAuth } from '../server/bot-cli-auth-tokens'
import {
  assertNonBrowserNonPluginCaller,
  resolveBotForBotCliSession,
  resolveBotSessionIdFromRpcContext
} from './bots-caller-gates'

function refuseReadOnlySessionForComposio(
  runtime: Pick<OrcaRuntimeService, 'lookAround'>,
  sessionIds: readonly (string | undefined)[]
): void {
  for (const id of sessionIds) {
    if (!id) {
      continue
    }
    if (runtime.lookAround?.botOfTidyUp?.(id)) {
      throw new InvalidArgumentError(REPLY_ONLY_REFUSAL)
    }
    if (runtime.lookAround?.botOfLook?.(id)) {
      throw new InvalidArgumentError(LOOK_AROUND_REFUSAL)
    }
  }
}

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
  assertNonBrowserNonPluginCaller(
    context,
    'Only the owner or the bot itself can manage its Composio apps.'
  )
  const botCliAuth = getContextBotCliAuth(context)
  if (botCliAuth?.kind === 'shared-tool-process') {
    throw new InvalidArgumentError(
      'Only the owner or the bot itself can manage its Composio apps.'
    )
  }
  const resolved = resolveCallerBotFromRpc(context, callerFields)
  refuseReadOnlySessionForComposio(context.runtime, [
    botCliAuth?.kind === 'session' ? botCliAuth.sessionId : undefined,
    resolved.verifiedSessionId,
    context.pairedDeviceId === undefined ? callerFields.callerSessionId : undefined
  ])
  if (!resolved.isAgent || isLocalHumanCliCaller(context, callerFields, resolved)) {
    return
  }
  if (!resolved.callerBot) {
    throw new InvalidArgumentError(
      'Only the owner or the bot itself can manage its Composio apps.'
    )
  }
  if (resolved.callerBot.paused) {
    throw new InvalidArgumentError('Paused bots cannot manage their Composio apps.')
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
  assertNonBrowserNonPluginCaller(
    context,
    'Only the owner or the bot itself can manage its Composio apps.'
  )
  const { runtime } = context
  runtime.bots.assertEnabled()
  const botCliAuth = getContextBotCliAuth(context)
  if (botCliAuth) {
    const authSessionId = resolveBotSessionIdFromRpcContext(
      context,
      params.callerSessionId,
      'Only the owner or the bot itself can manage its Composio apps.'
    )
    const resolved = resolveCallerBotFromRpc(context, {
      callerSessionId: authSessionId
    })
    refuseReadOnlySessionForComposio(runtime, [authSessionId, resolved.verifiedSessionId])
    const callerBot =
      resolved.callerBot ??
      (typeof runtime.bots.enabled === 'function'
        ? resolveBotForBotCliSession(runtime, authSessionId, context.pairedDeviceId)
        : null)
    if (!callerBot) {
      throw new InvalidArgumentError(
        'Only the owner or the bot itself can manage its Composio apps.'
      )
    }
    if (callerBot.paused) {
      throw new InvalidArgumentError('Paused bots cannot manage their Composio apps.')
    }
    if (params.botId && params.botId !== callerBot.id) {
      throw new InvalidArgumentError('A bot can only manage its own Composio apps.')
    }
    return callerBot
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
      refuseReadOnlySessionForComposio(runtime, [params.callerSessionId])
      if (bot.paused) {
        throw new InvalidArgumentError('Paused bots cannot manage their Composio apps.')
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
    refuseReadOnlySessionForComposio(runtime, [params.callerSessionId])
    return bot
  }
  if (!params.botId) {
    throw new InvalidArgumentError("Run this from a bot's chat, or name the bot.")
  }
  return composioTargetBotOf(runtime, params.botId)
}
