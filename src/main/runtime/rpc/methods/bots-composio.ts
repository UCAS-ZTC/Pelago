// `bots.composio.*`: a bot's Composio apps. Orca reads the app list and the bot's sign-ins with the
// owner's key on the bot's host; the key itself is set only from the owner's Orca.
import { randomUUID } from 'node:crypto'
import { composioSetupCardBody } from '../../../../shared/composio/composio-setup-card'
import { composioAppName } from '../../../../shared/composio/composio-curated-apps'
import {
  ComposioApp,
  ComposioApps,
  ComposioBot,
  ComposioConnect,
  ComposioDisconnect,
  ComposioKeyDeclined,
  ComposioRemoveKey,
  ComposioSetKey,
  ComposioSetupCard,
  ComposioStartSetup
} from '../../../../shared/rpc-contract/bots-composio-params'
import { runtimeBotChats } from '../../../bots/bot-chat-session'
import { noteInChat, writeInChat } from '../../../bots/bot-chat-status-line'
import { ComposioBots } from '../../../composio/composio-bots'
import {
  clearComposioKey,
  readComposioKey,
  saveComposioKey
} from '../../../composio/composio-key-store'
import { ComposioSetup } from '../../../composio/composio-setup'
import { ComposioEvents } from '../../../composio/composio-events'
import {
  assertOwnerOrSelfBotForComposio,
  composioTargetBotOf as botOf,
  setupBot
} from './bots-composio-auth'
import { createComposioIngress } from './bots-composio-ingress'
import type { OrcaRuntimeService } from '../../orca-runtime'
import { defineMethod, InvalidArgumentError, type RpcContext } from '../core'
import { assertBotManagementOwner, assertHostDesktopOwner } from './bots-caller-gates'
import { botToolsHome } from './bots-tools'

export { setupBot } from './bots-composio-auth'

const instances = new WeakMap<
  OrcaRuntimeService,
  { bots: ComposioBots; setup: ComposioSetup; events: ComposioEvents }
>()

export const COMPOSIO_EVENTS_STANDALONE_UNAVAILABLE_MESSAGE =
  'Composio Cloud Event Triggers are unavailable in Pelago standalone local-only mode. Composio Tools and MCP work locally with your API key, while Cloud Event Triggers require optional Cloud Compatibility mode.'

export function webhooksOf(runtime: OrcaRuntimeService) {
  const service = runtime.getWebhooks()
  if (!service) {
    throw new InvalidArgumentError(COMPOSIO_EVENTS_STANDALONE_UNAVAILABLE_MESSAGE)
  }
  return service
}

/** This runtime's Composio pieces, made on first use. */
export function instanceOf(runtime: OrcaRuntimeService) {
  let instance = instances.get(runtime)
  if (!instance) {
    const bots: ComposioBots = new ComposioBots({
      keys: { read: readComposioKey, save: saveComposioKey, clear: clearComposioKey },
      cliOf: async (botId) => botToolsHome(runtime, botOf(runtime, botId)),
      botIds: () => runtime.bots.list().map((bot) => bot.id),
      botExists: (botId) => runtime.bots.list().some((bot) => bot.id === botId),
      nameOf: (botId) => runtime.bots.list().find((bot) => bot.id === botId)?.name ?? botId,
      onChange: () => runtime.notifyBotsChanged({ kinds: ['settings'] }),
      onProjectRekeyed: (from, to) => events.rekeyed(from, to),
      onConnectEnded: (botId, app, connection, card) => {
        if (card) {
          void setup
            .connectEnded(botId, { slug: app, name: card.name }, connection, card.reason)
            .catch((error: unknown) => console.warn('[composio] setup card update failed', error))
        }
      }
    })
    const setup = new ComposioSetup(bots, {
      botName: (botId) => botOf(runtime, botId).name,
      tellBot: (botId, line) => runtimeBotChats(runtime).sendToChat(botId, line, 'card-answer'),
      chatOf: (botId) => botOf(runtime, botId).chatSessionId ?? undefined,
      write: (sessionId, item) =>
        typeof item === 'string'
          ? noteInChat(sessionId, item)
          : writeInChat(sessionId, composioSetupCardBody(item), 'composio-setup')
    })
    const events = new ComposioEvents(bots, {
      botOf: (hookId) => {
        try {
          return webhooksOf(runtime).automationOf(hookId).bot?.botId ?? null
        } catch {
          return null
        }
      },
      // Status runs on every bots change, so it reads the address without revealing the key.
      base: async (hookId) => (await webhooksOf(runtime).card(hookId)).url,
      url: async (hookId) => (await webhooksOf(runtime).reveal(hookId)).url,
      setSecret: async (hookId, secret) => {
        await webhooksOf(runtime).setSecret({
          hookId,
          operationId: randomUUID(),
          adapter: 'standard',
          secret
        })
      },
      createIngress: (botId) => createComposioIngress(runtime, botOf(runtime, botId)),
      automations: () => webhooksOf(runtime).automations(),
      deleteAutomation: async (id) => {
        await runtime.deleteAutomation(id)
      }
    })
    instance = { bots, setup, events }
    instances.set(runtime, instance)
    // Bots deleted while the key was unusable, from an earlier run.
    void bots.drainCleanup()
  }
  return instance
}

/** This runtime's Composio apps, made on first use. */
export function composioBotsOf(runtime: OrcaRuntimeService): ComposioBots {
  return instanceOf(runtime).bots
}

export function composio(context: RpcContext, botId?: string): ComposioBots {
  context.runtime.bots.assertEnabled()
  if (botId) {
    botOf(context.runtime, botId)
  }
  return composioBotsOf(context.runtime)
}

export const BOT_COMPOSIO_METHODS = [
  defineMethod({
    name: 'bots.composio.status',
    permission: 'workspace',
    params: ComposioBot,
    handler: ({ botId }, context) => composio(context, botId).status(botId)
  }),
  defineMethod({
    name: 'bots.composio.setKey',
    permission: 'workspace',
    params: ComposioSetKey,
    handler: async ({ key, botId, app }, context) => {
      // The key goes from the host desktop owner's dialog to this host; bots, plugins, and browser clients never handle it.
      assertHostDesktopOwner(context, 'Your host desktop owner adds the Composio key in Pelago.')
      const bots = composio(context, botId)
      // In the events lane, so no events setup or upkeep is part way through on the old key.
      await instanceOf(context.runtime).events.exclusive(() => bots.setKey(key))
      if (botId) {
        await instanceOf(context.runtime).setup.keyAdded(botId, app)
      }
      return { key: await composioBotsOf(context.runtime).keyState() }
    }
  }),
  defineMethod({
    name: 'bots.composio.key',
    permission: 'workspace',
    params: null,
    handler: async (_params, context) => ({
      ...(await composio(context).key()),
      events: await instanceOf(context.runtime).events.eventsPlace()
    })
  }),
  defineMethod({
    name: 'bots.composio.removeKey',
    permission: 'workspace',
    params: ComposioRemoveKey,
    handler: async (params, context) => {
      assertHostDesktopOwner(context, 'Your host desktop owner removes the Composio key in Pelago.')
      const bots = composio(context)
      const { events } = instanceOf(context.runtime)
      await events.exclusive(async () => {
        if (params?.alsoEvents && context.runtime.getWebhooks()) {
          // While the key still works.
          await events.turnOffNow(context.runtime.bots.list().map((bot) => bot.id))
        }
        await bots.removeKey()
      })
      return { key: await composioBotsOf(context.runtime).keyState() }
    }
  }),
  defineMethod({
    name: 'bots.composio.checkLimit',
    permission: 'workspace',
    params: null,
    handler: async (_params, context) => {
      await composio(context).checkLimit()
      return { limited: false }
    }
  }),
  defineMethod({
    name: 'bots.composio.apps',
    permission: 'workspace',
    params: ComposioApps,
    handler: ({ botId, search, cursor }, context) =>
      composio(context, botId).apps({ search, cursor })
  }),
  defineMethod({
    name: 'bots.composio.app',
    permission: 'workspace',
    params: ComposioApp,
    handler: ({ botId, app }, context) => composio(context, botId).app(app)
  }),
  defineMethod({
    name: 'bots.composio.connections',
    permission: 'workspace',
    params: ComposioBot,
    handler: ({ botId }, context) => composio(context, botId).connections(botId)
  }),
  defineMethod({
    name: 'bots.composio.connect',
    permission: 'workspace',
    params: ComposioConnect,
    handler: ({ botId, app, card }, context) => {
      assertOwnerOrSelfBotForComposio(context, botId)
      return composio(context, botId).connect(botId, app, card ?? null)
    }
  }),
  defineMethod({
    name: 'bots.composio.cancelConnect',
    permission: 'workspace',
    params: ComposioApp,
    handler: ({ botId, app }, context) => {
      assertOwnerOrSelfBotForComposio(context, botId)
      composio(context, botId).cancelConnect(botId, app)
      return { cancelled: app }
    }
  }),
  defineMethod({
    name: 'bots.composio.disconnect',
    permission: 'workspace',
    params: ComposioDisconnect,
    handler: async ({ botId, accountId }, context) => {
      assertOwnerOrSelfBotForComposio(context, botId)
      await composio(context, botId).disconnect(botId, accountId)
      return { disconnected: accountId }
    }
  }),
  defineMethod({
    name: 'bots.composio.add',
    permission: 'workspace',
    params: ComposioBot,
    handler: async ({ botId }, context) => {
      assertOwnerOrSelfBotForComposio(context, botId)
      await composio(context, botId).ensureTool(botId)
      return { added: true }
    }
  }),
  defineMethod({
    name: 'bots.composio.remove',
    permission: 'workspace',
    params: ComposioBot,
    handler: async ({ botId }, context) => {
      assertOwnerOrSelfBotForComposio(context, botId)
      await composio(context, botId).removeFromBot(botId)
      return { removed: true }
    }
  }),
  defineMethod({
    name: 'bots.composio.startSetup',
    permission: 'workspace',
    params: ComposioStartSetup,
    handler: async ({ botId, from, app }, context) => {
      assertBotManagementOwner(context, 'Your owner starts Composio setup from Pelago.')
      composio(context, botId)
      await instanceOf(context.runtime).setup.start(botId, from, app)
      return { started: true }
    }
  }),
  defineMethod({
    name: 'bots.composio.setup',
    permission: 'workspace',
    params: ComposioSetupCard,
    handler: async (params, context) => {
      const bot = setupBot(params, context)
      composio(context)
      const app = params.app
        ? { slug: params.app, name: params.name ?? composioAppName(params.app) }
        : undefined
      const { card, message } = await instanceOf(context.runtime).setup.card(bot.id, app)
      return { card: card?.card ?? null, message }
    }
  }),
  defineMethod({
    name: 'bots.composio.declineKey',
    permission: 'workspace',
    params: ComposioKeyDeclined,
    handler: async ({ botId }, context) => {
      assertBotManagementOwner(context, 'Only your owner answers setup cards, in Pelago.')
      composio(context, botId)
      await instanceOf(context.runtime).setup.keyDeclined(botId)
      return { declined: true }
    }
  })
]
