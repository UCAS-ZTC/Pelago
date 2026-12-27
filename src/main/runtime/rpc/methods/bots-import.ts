// Bringing a bot over from another app: the bots other apps keep on this host, and the plan and summary
// cards the new bot puts in its chat (`orca bot import plan|done`).
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { botImportDoneBody, botImportPlanBody } from '../../../../shared/bots/bot-import-cards'
import type { AgentJournalPlainStatusItem } from '../../../../shared/agent-session/journal/agent-session-journal-types'
import {
  BotImportDoneCard,
  BotImportPlanCard,
  BotImportSources
} from '../../../../shared/rpc-contract/bots-import-params'
import { findBotImportSources } from '../../../bots/bot-import-sources'
import { botOfSession } from '../../../bots/bot-session-tabs'
import { LOOK_AROUND_REFUSAL } from '../../../bots/bot-look-around-policy'
import { refuseBotGroupRoomCard } from '../../../bots/bot-group-session-access'
import { getStructuredAgentSessionHost } from '../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { defineMethod, InvalidArgumentError, type RpcContext } from '../core'
import {
  assertBotCliSelfTarget,
  assertNonBrowserNonPluginCaller,
  resolveBotForBotCliSession,
  resolveBotSessionIdFromRpcContext
} from './bots-caller-gates'

function callingBot(
  context: RpcContext,
  callerSessionId: string | undefined
) {
  assertNonBrowserNonPluginCaller(context, "Run this from a bot's chat.")
  const { runtime, pairedDeviceId } = context
  runtime.bots.assertEnabled()
  const sessionId = resolveBotSessionIdFromRpcContext(context, callerSessionId)
  // A session id names a chat only on its own host.
  const bot =
    botOfSession(runtime.bots, sessionId) ??
    (typeof runtime.bots.enabled === 'function'
      ? resolveBotForBotCliSession(runtime, sessionId, pairedDeviceId)
      : null)
  if (!bot) {
    throw new InvalidArgumentError("Run this from a bot's chat.")
  }
  assertBotCliSelfTarget(bot.id, context, 'A bot can only post import cards to its own chat.')
  if (runtime.lookAround.botOfLook(sessionId)) {
    throw new InvalidArgumentError(LOOK_AROUND_REFUSAL)
  }
  return { bot, sessionId }
}

async function writeCard(sessionId: string, body: AgentJournalPlainStatusItem, kind: string) {
  refuseBotGroupRoomCard(sessionId)
  const host = getStructuredAgentSessionHost()
  // Null for a session this host doesn't run.
  const destination = await host?.captureAgentStartDestination(sessionId)
  if (!host || !destination) {
    throw new InvalidArgumentError('Run this from your chat in Orca.')
  }
  await host.appendAgentStart(
    destination,
    { body, messageId: `${kind}:${randomUUID()}` },
    Date.now()
  )
}

export const BOT_IMPORT_METHODS = [
  defineMethod({
    name: 'bots.import.sources',
    permission: 'workspace',
    params: BotImportSources,
    handler: async (_params, { runtime }) => {
      runtime.bots.assertEnabled()
      return {
        sources: await findBotImportSources(
          { home: homedir(), platform: process.platform, env: process.env },
          runtime.bots.list()
        )
      }
    }
  }),
  defineMethod({
    name: 'bots.import.plan',
    permission: 'workspace',
    params: BotImportPlanCard,
    handler: async ({ callerSessionId, plan }, context) => {
      const { bot, sessionId } = callingBot(context, callerSessionId)
      await writeCard(
        sessionId,
        botImportPlanBody({ ...plan, botId: bot.id }),
        'bot-import-plan'
      )
      return {
        message:
          'Your owner now sees the plan as a card in this chat, with a checkbox on each item that comes over. End your turn and wait for their answer; write nothing until then.'
      }
    }
  }),
  defineMethod({
    name: 'bots.import.done',
    permission: 'workspace',
    params: BotImportDoneCard,
    handler: async ({ callerSessionId, done }, context) => {
      const { bot, sessionId } = callingBot(context, callerSessionId)
      await writeCard(
        sessionId,
        botImportDoneBody({ ...done, botId: bot.id }),
        'bot-import-done'
      )
      return {
        message:
          'Your owner now sees the summary card. Next, offer what needs connecting, one card each, and say in one line to turn the schedules on once the old bot is off.'
      }
    }
  })
] as const
