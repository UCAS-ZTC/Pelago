// `pelago bot connectors`: what a bot can use where, read live on this computer and from Pelago Cloud.
import { z } from 'zod'
import { lazyZodSchema } from '../../../../shared/schema/lazy-zod-schema'
import {
  botConnectorServices,
  type BotConnectorsView
} from '../../../../shared/bots/bot-connectors-view'
import { BotConnectors } from '../../../../shared/rpc-contract/bots-look-around-params'
import { readGhSignIn } from '../../../bots/bot-local-sign-ins'
import { orcaSignInServer } from '../../../bots/orca-sign-in-server'
import { postConnectorAction } from '../../../connector-cloud/connector-actions'
import { resolveGoogleConnect } from '../../../google/google-connect-slot'
import { readGoogleDefaultAccount } from '../../../google/google-credential-store'
import { botOfSession } from '../../../bots/bot-session-tabs'
import { defineMethod, InvalidArgumentError, type RpcContext } from '../core'
import {
  assertNonBrowserNonPluginCaller,
  resolveBotForBotCliSession,
  resolveBotSessionIdFromRpcContext
} from './bots-caller-gates'
import { assertCanInspectBotReadOnly } from './bots-subordinate-inspect-gate'
import { CONNECTOR_ACT_METHOD } from './connector-act'

type Workspaces = Pick<BotConnectorsView, 'workspaces' | 'workspacesNote'>

const RefView = lazyZodSchema(() => z.object({ ref: z.string(), label: z.string() }))
const Workspace = lazyZodSchema(() =>
  RefView.extend({ source: z.string(), places: z.array(RefView).optional() })
)
// One workspace this build can't read drops only that one.
const PlacesResult = lazyZodSchema(() =>
  z.object({
    workspaces: z
      .array(z.unknown())
      .transform((entries) => entries.flatMap((entry) => Workspace.safeParse(entry).data ?? []))
  })
)
const CapabilitiesResult = lazyZodSchema(() =>
  z.object({
    sources: z.array(z.object({ source: z.string(), approveUrl: z.string().optional() }))
  })
)

async function readCrossBotCloudAction(
  botId: string,
  verb: 'capabilities' | 'places',
  context: RpcContext
): Promise<{ ok: true; result: unknown } | { ok: false; message: string } | Error | null> {
  const cloud = context.runtime.getConnectorCloud?.()
  const features = cloud?.cloudFeatures()
  if (!cloud || !features || !features.has('actions')) {
    return {
      ok: false,
      message: 'Cloud connectors are unavailable in Local-First mode.'
    }
  }
  if (verb === 'places' && !features.has('places')) {
    return { ok: false, message: "Pelago Cloud can't list the bot's workspaces yet." }
  }
  const signal = context.signal ?? new AbortController().signal
  const answer = await postConnectorAction(cloud, { botId, verb, args: {} }, signal)
  if (!answer.ok) {
    return new Error(answer.error ?? 'Pelago Cloud could not list them.')
  }
  return answer.value
}

export const BOT_CONNECTORS_METHOD = defineMethod({
  name: 'bots.connectors',
  permission: 'workspace',
  params: BotConnectors,
  handler: async ({ botId, callerSessionId }, context): Promise<BotConnectorsView> => {
    assertNonBrowserNonPluginCaller(context, "Run this from a bot's chat.")
    const { runtime, pairedDeviceId } = context
    runtime.bots.assertEnabled()

    let bot: ReturnType<typeof botOfSession> = null
    let selfSessionId: string | null = null
    if (botId) {
      const target = runtime.bots.list().find((entry) => entry.id === botId)
      if (!target) {
        throw new InvalidArgumentError('bot_not_found')
      }
      const identity = await assertCanInspectBotReadOnly(
        target,
        { callerSessionId },
        context,
        'Only the owner, the bot itself, or an authorized manager can inspect its connectors.'
      )
      bot = target
      if (identity.kind === 'bot' && identity.callerBot.id === target.id) {
        selfSessionId = identity.sessionId
      }
    } else {
      const sessionId = resolveBotSessionIdFromRpcContext(context, callerSessionId)
      // A session id names a chat only on its own host.
      bot =
        botOfSession(runtime.bots, sessionId) ??
        (typeof runtime.bots.enabled === 'function'
          ? resolveBotForBotCliSession(runtime, sessionId, pairedDeviceId)
          : null)
      if (!bot) {
        throw new InvalidArgumentError("Run this from a bot's chat.")
      }
      selfSessionId = sessionId
    }

    // The cloud's own words when it can't answer: signed out, not connected yet, or Local-First.
    const act = (verb: 'capabilities' | 'places') =>
      selfSessionId !== null
        ? CONNECTOR_ACT_METHOD.handler({ sessionId: selfSessionId, verb, args: {} }, context)
        : readCrossBotCloudAction(bot.id, verb, context)
    const [gh, capabilities, places] = await Promise.all([
      readGhSignIn(),
      act('capabilities').catch((error: unknown) => (error instanceof Error ? error : null)),
      act('places').catch((error: unknown) => (error instanceof Error ? error : null))
    ])
    const sources =
      capabilities && !(capabilities instanceof Error) && capabilities.ok
        ? CapabilitiesResult.safeParse(capabilities.result).data?.sources
        : undefined
    const listed =
      places && !(places instanceof Error) && places.ok
        ? PlacesResult.safeParse(places.result).data
        : undefined
    const workspaces: Workspaces = listed
      ? { workspaces: listed.workspaces }
      : {
          workspaces: [],
          workspacesNote:
            places instanceof Error
              ? places.message
              : places && !places.ok
                ? places.message
                : 'Pelago Cloud could not list them.'
        }
    const googleConnect = await resolveGoogleConnect()
    return {
      bot: bot.name,
      services: botConnectorServices(
        bot,
        {
          gh,
          server: orcaSignInServer(runtime),
          cloudFailure:
            capabilities instanceof Error
              ? capabilities.message
              : capabilities && !capabilities.ok
                ? capabilities.message
                : undefined,
          linear: (await runtime.linearStatus()).connected,
          google: (await googleConnect?.accounts()) ?? [],
          googleApp: Boolean(await googleConnect?.client()),
          googleDefault: googleConnect ? await readGoogleDefaultAccount() : { email: null }
        },
        sources
      ),
      ...workspaces
    }
  }
})
