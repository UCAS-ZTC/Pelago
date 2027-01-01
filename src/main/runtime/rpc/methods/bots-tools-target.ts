// Which bot a bots.tools.* call is about, and whether its caller may change that bot's tools.
import type { BotToolServer } from '../../../../shared/bot-tools'
import { parseBotToolPaste } from '../../../../shared/bot-tool-paste'
import type { Bot } from '../../../../shared/bot-types'
import type { BotToolsTargetParams } from '../../../../shared/rpc-contract/bots-tools-params'
import { hasVaultRefToken } from '../../../../shared/ztc-bots/pelago-credential-vault-proxy'
import { LOOK_AROUND_REFUSAL, REPLY_ONLY_REFUSAL } from '../../../bots/bot-look-around-policy'
import { botOfSession } from '../../../bots/bot-session-tabs'
import { sameSession } from '../../../bots/bot-turn-for'
import { InvalidArgumentError, type RpcContext } from '../core'
import { getContextBotCliAuth } from '../server/bot-cli-auth-tokens'
import {
  assertBotCliSelfTarget,
  assertNonBrowserNonPluginCaller,
  resolveBotForBotCliSession
} from './bots-caller-gates'
import { assertCanInspectBotReadOnly } from './bots-subordinate-inspect-gate'

/** A pasted URL, or the command line that starts a server; its name from the URL or package. */
export function botToolServerOf(source: string, name?: string): BotToolServer {
  const parsed = parseBotToolPaste(source, process.platform)
  return { ...parsed, name: name ?? parsed.name }
}

export function rejectVaultRefInBotPrivateTool(config: {
  env?: Record<string, string> | readonly { value?: string }[]
  headers?: Record<string, string> | readonly { value?: string }[]
  cwd?: string
}): void {
  if (config.cwd) {
    throw new InvalidArgumentError('Only a tool of the whole company can start in a folder of its own.')
  }
  const extract = (
    src: Record<string, string> | readonly { value?: string }[] | undefined
  ): (string | undefined)[] =>
    !src ? [] : Array.isArray(src) ? src.map((item) => item.value) : Object.values(src)
  const vals = [...extract(config.env), ...extract(config.headers)]
  if (vals.some((v) => hasVaultRefToken(v))) {
    throw new InvalidArgumentError(
      'Vault credential references (${vault:...}) are only permitted on owner-configured Host MCP servers in Automations -> Integrations -> Connected Tools.'
    )
  }
}

/** The bot named, or the one whose chat ran the command; a paired client's session names none. */
export function targetBot(
  params: BotToolsTargetParams,
  context: RpcContext,
  refusal = 'Only the owner or the bot itself can access its tools.'
): Bot {
  const { runtime } = context
  runtime.bots.assertEnabled()
  const botCliAuth = getContextBotCliAuth(context)
  if (botCliAuth !== null && botCliAuth.kind !== 'session') {
    throw new InvalidArgumentError(refusal)
  }
  const caller =
    botCliAuth?.kind === 'session'
      ? botCliAuth.sessionId
      : context.pairedDeviceId === undefined
        ? params.callerSessionId
        : undefined
  const bot = params.botId
    ? runtime.bots.list().find((entry) => entry.id === params.botId)
    : caller
      ? (resolveBotForBotCliSession(runtime, caller, context.pairedDeviceId) ??
        botOfSession(runtime.bots, caller))
      : null
  if (!bot) {
    throw new InvalidArgumentError(
      params.botId ? 'bot_not_found' : 'Name the bot with --bot, or run this from the bot’s chat.'
    )
  }
  return bot
}

/** A look-around or tidy-up run (and shared tool processes) changes and probes no tools. */
export function refuseFromLook(params: BotToolsTargetParams, context: RpcContext): void {
  const botCliAuth = getContextBotCliAuth(context)
  if (botCliAuth !== null && botCliAuth.kind !== 'session') {
    throw new InvalidArgumentError('Only the owner or the bot itself can manage its tools.')
  }
  const authSessionId = botCliAuth?.kind === 'session' ? botCliAuth.sessionId : undefined
  const caller = context.pairedDeviceId === undefined ? params.callerSessionId : undefined
  if (authSessionId && caller && !sameSession(authSessionId, caller)) {
    throw new InvalidArgumentError('callerSessionId does not match the authenticated bot session.')
  }
  for (const id of [authSessionId, caller]) {
    if (!id) {
      continue
    }
    if (context.runtime.lookAround?.botOfTidyUp?.(id)) {
      throw new InvalidArgumentError(REPLY_ONLY_REFUSAL)
    }
    if (context.runtime.lookAround?.botOfLook?.(id)) {
      throw new InvalidArgumentError(LOOK_AROUND_REFUSAL)
    }
  }
}

/** Resolves the target bot for a read-only `bots.tools.*` call (owner, self, or authorized manager). */
export async function readTargetBot(
  params: BotToolsTargetParams,
  context: RpcContext
): Promise<Bot> {
  const refusal = 'Only the owner, the bot itself, or an authorized manager can inspect its tools.'
  assertNonBrowserNonPluginCaller(context, refusal)
  const bot = targetBot(params, context, refusal)
  await assertCanInspectBotReadOnly(bot, params, context, refusal)
  return bot
}

/** Resolves the target bot for a mutating/probing `bots.tools.*` call and blocks browser/plugin/cross-bot/paused callers. */
export function mutationTargetBot(params: BotToolsTargetParams, context: RpcContext): Bot {
  assertNonBrowserNonPluginCaller(
    context,
    'Only the owner or the bot itself can manage its tools.'
  )
  if (context.caller?.kind === 'paired-device' && context.caller.agent === true) {
    throw new InvalidArgumentError('Only the owner or the bot itself can manage its tools.')
  }
  refuseFromLook(params, context)
  const bot = targetBot(params, context)
  assertBotCliSelfTarget(bot.id, context, 'A bot can only manage its own tools.')
  if (getContextBotCliAuth(context) !== null && bot.paused) {
    throw new InvalidArgumentError('Paused bots cannot manage their tools.')
  }
  const caller = context.pairedDeviceId === undefined ? params.callerSessionId : undefined
  const callerBot = caller ? botOfSession(context.runtime.bots, caller) : null
  if (callerBot && callerBot.id !== bot.id) {
    throw new InvalidArgumentError('A bot can only manage its own tools.')
  }
  return bot
}
