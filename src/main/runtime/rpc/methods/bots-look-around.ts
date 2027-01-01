// Look around over RPC: a look's `orca bot suggest`, the owner's Start and Dismiss, and the bot
// changing its own Look around when its owner asks in chat.
import {
  BotLookAroundSet,
  BotLookNow,
  BotSuggest,
  BotSuggestionAct,
  BotUpNextSeen,
  type BotLookAroundSetParams
} from '../../../../shared/rpc-contract/bots-look-around-params'
import {
  botLookAround,
  lookAroundSupported,
  LOOK_AROUND_EVERY_LABELS,
  type BotLookAround
} from '../../../../shared/bots/bot-look-around'
import type { Bot } from '../../../../shared/bot-types'
import { resolve, suggest } from '../../../bots/bot-look-around-state'
import { LOOK_AROUND_REFUSAL } from '../../../bots/bot-look-around-policy'
import { hasLookAroundReadOnlyViolation } from '../../../bots/bot-look-around-violation'
import { markUpNextSeen, upNextByBot, upNextUnseenByBot } from '../../../bots/bot-look-around-seen'
import { botOfSession } from '../../../bots/bot-session-tabs'
import { runtimeLookAroundRunner } from '../../../bots/bot-look-around-runtime'
import { noteInChat } from '../../../bots/bot-chat-status-line'
import { defineMethod, InvalidArgumentError, type RpcContext } from '../core'
import { isAgentRpcCaller } from '../callers/rpc-caller-identity'
import { getContextBotCliAuth } from '../server/bot-cli-auth-tokens'
import {
  assertBotCliSelfTarget,
  assertBotManagementOwner,
  assertNonBrowserNonPluginCaller
} from './bots-caller-gates'

/** A session id names a chat only on its own host, so a paired client's claim names none. */
function callerOf(
  callerSessionId: string | undefined,
  context: Pick<RpcContext, 'pairedDeviceId'>
): string | undefined {
  return context.pairedDeviceId === undefined ? callerSessionId : undefined
}

function botById(context: RpcContext, botId: string): Bot {
  const bot = context.runtime.bots.list().find((entry) => entry.id === botId)
  if (!bot) {
    throw new InvalidArgumentError('bot_not_found')
  }
  return bot
}

/** What changed, in the words the chat line shows. */
export function lookAroundChangeText(before: BotLookAround, after: BotLookAround): string {
  if (before.on !== after.on) {
    return after.on ? 'Look around turned on' : 'Look around turned off'
  }
  const parts: string[] = []
  if (before.focus !== after.focus) {
    parts.push(after.focus ? `looks for: ${after.focus}` : 'looks for anything waiting on you')
  }
  if (before.every !== after.every || before.weekdaysOnly !== after.weekdaysOnly) {
    parts.push(
      `${LOOK_AROUND_EVERY_LABELS[after.every]}${after.weekdaysOnly ? ', weekdays' : ', every day'}`
    )
  }
  return parts.length > 0 ? `Look around updated: ${parts.join('; ')}` : 'Look around unchanged'
}

async function setLookAround(params: BotLookAroundSetParams, context: RpcContext) {
  assertNonBrowserNonPluginCaller(
    context,
    'Only the owner or the bot itself can update Look around.'
  )
  const { runtime } = context
  runtime.bots.assertEnabled()
  const botCliAuth = getContextBotCliAuth(context)
  if (botCliAuth !== null && botCliAuth.kind !== 'session') {
    throw new InvalidArgumentError('A bot can only update its own Look around.')
  }
  const caller = callerOf(
    params.callerSessionId ?? (botCliAuth?.kind === 'session' ? botCliAuth.sessionId : undefined),
    context
  )
  // A look itself only reads, so it can't widen or turn off what it is.
  if (caller && runtime.lookAround.botOfLook(caller)) {
    throw new InvalidArgumentError('Looking around can only read.')
  }
  const bot = params.botId
    ? botById(context, params.botId)
    : caller
      ? botOfSession(runtime.bots, caller)
      : null
  if (!bot) {
    throw new InvalidArgumentError('Name the bot with --bot, or run this from the bot’s chat.')
  }
  if (botCliAuth !== null) {
    assertBotCliSelfTarget(bot.id, context, 'A bot can only update its own Look around.')
  } else if (isAgentRpcCaller(context.caller)) {
    const callerBot = caller ? botOfSession(runtime.bots, caller) : null
    if (callerBot) {
      if (callerBot.id !== bot.id) {
        throw new InvalidArgumentError('A bot can only update its own Look around.')
      }
    } else if (
      context.pairedDeviceId !== undefined ||
      context.caller?.kind !== 'local-cli' ||
      params.callerSessionId !== undefined
    ) {
      throw new InvalidArgumentError('Only the owner or the bot itself can update Look around.')
    }
  }
  if (!lookAroundSupported(bot.agent)) {
    throw new InvalidArgumentError(
      'Look around needs an Antigravity, Claude Code, Codex, or Pelago Direct bot.'
    )
  }
  const { on, every, weekdaysOnly, focus } = params
  // Read as saved, inside the update queue, so an owner's edit in Settings is not undone.
  let before = botLookAround(bot)
  const saved = await runtime.bots.update(bot.id, (current) => {
    before = botLookAround(current)
    return { lookAround: { on, every, weekdaysOnly, focus } }
  })
  const change = lookAroundChangeText(before, botLookAround(saved))
  noteInChat(caller, change)
  return { bot: saved, change }
}

export const BOT_LOOK_AROUND_METHODS = [
  defineMethod({
    name: 'bots.suggest',
    permission: 'workspace',
    params: BotSuggest,
    handler: (params, context) => {
      assertNonBrowserNonPluginCaller(context, 'Only a look-around run can suggest next steps.')
      const { runtime } = context
      const botCliAuth = getContextBotCliAuth(context)
      if (botCliAuth !== null && botCliAuth.kind !== 'session') {
        throw new InvalidArgumentError('Only a look-around run can suggest next steps.')
      }
      const caller = callerOf(
        params.callerSessionId ?? (botCliAuth?.kind === 'session' ? botCliAuth.sessionId : undefined),
        context
      )
      const botId = caller ? runtime.lookAround.botOfLook(caller) : null
      if (!caller || !botId) {
        throw new InvalidArgumentError('Only a look-around run can suggest next steps.')
      }
      assertBotCliSelfTarget(botId, context, 'A bot can only suggest next steps for itself.')
      if (hasLookAroundReadOnlyViolation(caller)) {
        throw new InvalidArgumentError(LOOK_AROUND_REFUSAL)
      }
      const { callerSessionId: _caller, ...input } = params
      const outcome = runtime.lookAround.update(botId, (state) => {
        const next = suggest(state, caller, input, Date.now())
        return { state: next.state, result: next.outcome }
      })
      if (!outcome.ok) {
        throw new InvalidArgumentError(outcome.refusal)
      }
      return { suggestion: { id: outcome.suggestion.id, title: outcome.suggestion.title } }
    }
  }),
  defineMethod({
    name: 'bots.suggestions.start',
    permission: 'workspace',
    params: BotSuggestionAct,
    handler: (params, context) => {
      assertBotManagementOwner(context, 'Only the owner can act on Look around suggestions.')
      botById(context, params.botId)
      const outcome = context.runtime.lookAround.update(params.botId, (state) => {
        const next = resolve(state, params.suggestionId, 'started', Date.now())
        return { state: next.state, result: next.outcome }
      })
      if (!outcome.ok) {
        throw new InvalidArgumentError(outcome.refusal)
      }
      // The client puts this in the bot's message box, unsent.
      return { ask: outcome.suggestion.ask }
    }
  }),
  defineMethod({
    name: 'bots.suggestions.dismiss',
    permission: 'workspace',
    params: BotSuggestionAct,
    handler: (params, context) => {
      assertBotManagementOwner(context, 'Only the owner can act on Look around suggestions.')
      botById(context, params.botId)
      const outcome = context.runtime.lookAround.update(params.botId, (state) => {
        const next = resolve(state, params.suggestionId, 'dismissed', Date.now())
        return { state: next.state, result: next.outcome }
      })
      if (!outcome.ok) {
        throw new InvalidArgumentError(outcome.refusal)
      }
      return { dismissed: true }
    }
  }),
  defineMethod({
    name: 'bots.lookAround.lookNow',
    permission: 'workspace',
    params: BotLookNow,
    handler: (params, context) => {
      assertBotManagementOwner(context, 'Only the owner can trigger Look around.')
      context.runtime.bots.assertEnabled()
      const outcome = runtimeLookAroundRunner(context.runtime).lookNow(params.botId)
      if ('refused' in outcome) {
        throw new InvalidArgumentError(`look_now_${outcome.refused}`)
      }
      return outcome
    }
  }),
  defineMethod({
    name: 'bots.upNext.list',
    permission: 'workspace',
    params: null,
    handler: (_params, { runtime }) => ({
      suggestions: upNextByBot(runtime.lookAround, runtime.bots.list(), Date.now())
    })
  }),
  defineMethod({
    name: 'bots.upNext.unseen',
    permission: 'workspace',
    params: null,
    // Each bot's new Up next count, for its sidebar dot and Activity tab.
    handler: (_params, { runtime }) => ({
      unseen: upNextUnseenByBot(runtime.lookAround, runtime.bots.list(), Date.now())
    })
  }),
  defineMethod({
    name: 'bots.upNext.seen',
    permission: 'workspace',
    params: BotUpNextSeen,
    handler: (params, context) => {
      assertBotManagementOwner(context, 'Only the owner can mark Up next items as seen.')
      botById(context, params.botId)
      context.runtime.lookAround.update(params.botId, (state) => ({
        state: markUpNextSeen(state, Date.now()),
        result: null
      }))
      return { seen: true }
    }
  }),
  defineMethod({
    name: 'bots.lookAround.set',
    permission: 'workspace',
    params: BotLookAroundSet,
    handler: setLookAround
  })
]
