// A bot's MEMORY.md as Settings and the bot's own commands change it: every change goes through the
// host's memory record, so it lands in history and no turn end undoes it.
import {
  botMemoryChange,
  botMemoryDate,
  editBotMemoryFact,
  parseBotMemoryFacts
} from '../../../../shared/bot-memory-lines'
import { quickAddBotMemoryChange } from '../../../../shared/bot-memory-quick-add'
import {
  BotChat,
  BotMemoryEdit,
  BotMemoryForget,
  BotMemoryUndo
} from '../../../../shared/rpc-contract/bots-params'
import type {
  BotMemoryHistoryRow,
  BotMemoryHistoryView
} from '../../../../shared/bots/bot-memory-history'
import {
  ZtcSharedSkillsExportParams,
  ZtcSharedSkillsImportParams
} from '../../../../shared/ztc-bots/pelago-org-rpc-params'
import { botHomeFolder } from '../../../bots/bot-home'
import { botTurnFor } from '../../../bots/bot-turn-for'
import { assertNoSecretsInStagedWrite } from '../../../bots/pelago-org/pelago-subordinate-fs-safe'
import {
  exportZtcSharedSkillFiles,
  importAndSyncZtcSharedSkillFiles
} from '../../../bots/ztc-shared/ztc-shared-skills-snapshot'
import { resolveBotForZtcEventSession } from '../../../bots/ztc-events/ztc-event-producers'
import { isAgentRpcCaller } from '../callers/rpc-caller-identity'
import { getContextBotCliAuth } from '../server/bot-cli-auth-tokens'
import { namedOrCallerBot } from './bots-caller-bot'
import {
  assertHostDesktopOwner,
  assertNonBrowserNonPluginCaller
} from './bots-caller-gates'
import { readBotChats } from './bots-chats'
import { defineMethod, InvalidArgumentError, type RpcContext } from '../core'

// Requests waiting on one history read share one view: a stalled disk holds no work per request.
const historyViews = new WeakMap<
  Promise<readonly BotMemoryHistoryRow[]>,
  Promise<BotMemoryHistoryView[]>
>()

async function historyView(
  runtime: Parameters<typeof readBotChats>[0],
  bot: Parameters<typeof readBotChats>[1],
  listed: Promise<readonly BotMemoryHistoryRow[]>
): Promise<BotMemoryHistoryView[]> {
  const rows = await listed
  const titles = new Map(
    (await readBotChats(runtime, bot, null, true)).map((chat) => [chat.id, chat.title])
  )
  return rows.map((row) => ({
    ...row,
    chat: 'sessionId' in row.by ? (titles.get(row.by.sessionId) ?? null) : null
  }))
}

async function authorizeBotMemoryMutation(
  params: { botId?: string; callerSessionId?: string },
  context: RpcContext
): Promise<{
  bot: ReturnType<typeof namedOrCallerBot>['bot']
  by: { kind: 'owner' } | { kind: 'bot'; sessionId: string }
}> {
  assertNonBrowserNonPluginCaller(
    context,
    'Only the owner or the bot itself can modify bot memory.'
  )
  const botCliAuth = getContextBotCliAuth(context)
  const effectiveCallerSessionId =
    params.callerSessionId?.trim() ||
    (botCliAuth?.kind === 'session' ? botCliAuth.sessionId : undefined)
  const { bot, caller, callerBot } = namedOrCallerBot(
    { botId: params.botId, callerSessionId: effectiveCallerSessionId },
    context
  )
  const isAgent = Boolean(botCliAuth || isAgentRpcCaller(context.caller))
  if (!isAgent) {
    return { bot, by: { kind: 'owner' } }
  }
  const verifyBotSessionWritable = async (
    authBot: ReturnType<typeof namedOrCallerBot>['bot'],
    sessionId: string
  ): Promise<void> => {
    if (authBot.paused) {
      throw new InvalidArgumentError('Paused company employees cannot modify bot memory.')
    }
    if (
      context.runtime.lookAround?.botOfLook?.(sessionId) ||
      context.runtime.lookAround?.botOfTidyUp?.(sessionId)
    ) {
      throw new InvalidArgumentError(
        'Bot memory changes are unavailable during read-only look-around or reply-only runs.'
      )
    }
    if (typeof context.runtime.getOrchestrationDb === 'function') {
      const turnFor = await botTurnFor(context.runtime, sessionId, { verifiedSessionId: sessionId })
      if (turnFor !== 'owner') {
        throw new InvalidArgumentError(
          'Bot memory changes require an active employee turn acting for the owner.'
        )
      }
    }
  }
  if (botCliAuth) {
    if (botCliAuth.kind !== 'session') {
      throw new InvalidArgumentError('Only the owner or the bot itself can modify bot memory.')
    }
    if (params.callerSessionId?.trim() && params.callerSessionId.trim() !== botCliAuth.sessionId) {
      throw new InvalidArgumentError('callerSessionId does not match the authenticated bot session.')
    }
    const authBot = resolveBotForZtcEventSession(
      context.runtime,
      botCliAuth.sessionId,
      context.pairedDeviceId
    )
    if (!authBot) {
      throw new InvalidArgumentError('Only the owner or the bot itself can modify bot memory.')
    }
    if (bot.id !== authBot.id) {
      throw new InvalidArgumentError('A bot can only modify its own memory.')
    }
    await verifyBotSessionWritable(authBot, botCliAuth.sessionId)
    return { bot, by: { kind: 'bot', sessionId: botCliAuth.sessionId } }
  }
  if (caller) {
    if (!callerBot) {
      throw new InvalidArgumentError('Only the owner or the bot itself can modify bot memory.')
    }
    if (bot.id !== callerBot.id) {
      throw new InvalidArgumentError('A bot can only modify its own memory.')
    }
    await verifyBotSessionWritable(callerBot, caller)
    return { bot, by: { kind: 'bot', sessionId: caller } }
  }
  // Local human terminal CLI (no bot-cli token, no callerSessionId, not paired).
  if (context.pairedDeviceId === undefined && context.caller?.kind === 'local-cli') {
    return { bot, by: { kind: 'owner' } }
  }
  throw new InvalidArgumentError('Only the owner or the bot itself can modify bot memory.')
}

export const BOT_MEMORY_METHODS = [
  defineMethod({
    // The one way a fact leaves a bot's MEMORY.md: a turn end puts back any other removal.
    name: 'bots.memory.forget',
    permission: 'workspace',
    params: BotMemoryForget,
    handler: async (params, context) => {
      context.runtime.bots.assertEnabled()
      const { bot, by } = await authorizeBotMemoryMutation(params, context)
      return {
        forgot: await context.runtime.bots.memory.forget(
          bot.id,
          botHomeFolder(bot),
          params.fact,
          by
        )
      }
    }
  }),
  defineMethod({
    name: 'bots.memory.edit',
    permission: 'workspace',
    params: BotMemoryEdit,
    handler: async (params, context) => {
      context.runtime.bots.assertEnabled()
      const { bot, by } = await authorizeBotMemoryMutation(params, context)
      if (params.fact === undefined && params.text.trim() === '') {
        throw new InvalidArgumentError('Missing text')
      }
      if (params.text.trim()) {
        await assertNoSecretsInStagedWrite(params.text, 'MEMORY.md')
      }
      // A Quick add the file already states changes nothing and leaves nothing to undo.
      let stated = false
      await context.runtime.bots.memory.change(
        bot.id,
        botHomeFolder(bot),
        by,
        (file) => {
          if (params.fact === undefined) {
            const asked = quickAddBotMemoryChange(file, params.text, botMemoryDate(new Date()))
            stated = asked.stated
            return asked.change
          }
          const fact = parseBotMemoryFacts(file).find((entry) => entry.text === params.fact)
          if (!fact) {
            throw new InvalidArgumentError(
              'That memory changed meanwhile. Open it again to edit it.'
            )
          }
          return botMemoryChange(file, editBotMemoryFact(file, fact, params.text))
        }
      )
      return params.fact === undefined ? { alreadyInMemory: stated } : {}
    }
  }),
  defineMethod({
    name: 'bots.memory.history',
    permission: 'workspace',
    params: BotChat,
    handler: async (params, context) => {
      const { runtime } = context
      runtime.bots.assertEnabled()
      const { bot } = namedOrCallerBot(params, context)
      const listed = runtime.bots.memory.history(bot.id)
      let view = historyViews.get(listed)
      if (!view) {
        view = historyView(runtime, bot, listed)
        historyViews.set(listed, view)
      }
      return { rows: await view }
    }
  }),
  defineMethod({
    name: 'bots.memory.undo',
    permission: 'workspace',
    params: BotMemoryUndo,
    handler: async (params, context) => {
      context.runtime.bots.assertEnabled()
      const { bot } = await authorizeBotMemoryMutation(params, context)
      return {
        undone: await context.runtime.bots.memory.undo(bot.id, botHomeFolder(bot), params.id)
      }
    }
  }),
  defineMethod({
    name: 'bots.shared.skills.export',
    permission: 'workspace',
    params: ZtcSharedSkillsExportParams,
    handler: async (_params, context) => {
      assertHostDesktopOwner(context, 'Only the host desktop owner can export shared skills.')
      return exportZtcSharedSkillFiles()
    }
  }),
  defineMethod({
    name: 'bots.shared.skills.import',
    permission: 'workspace',
    params: ZtcSharedSkillsImportParams,
    handler: async (params, context) => {
      assertHostDesktopOwner(context, 'Only the host desktop owner can import shared skills.')
      return importAndSyncZtcSharedSkillFiles(
        params.mode,
        params.files,
        context.runtime.bots.list(),
        undefined,
        () => context.runtime.pelagoOrg.listDepartments()
      )
    }
  })
]
