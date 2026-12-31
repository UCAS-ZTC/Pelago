// The Google account a google.* call acts as, once the calling run may use Google at all, and who a
// bot's write is for when someone other than its owner asked.
import type { Bot } from '../../../shared/bot-types'
import { askedByLine, withAskedBy, type BotWriteTurn } from '../../bots/bot-owner-writes'
import { botGoogleRefusal, GOOGLE_OWNER_ONLY } from '../../bots/bot-google-access'
import { LOOK_AROUND_REFUSAL, REPLY_ONLY_REFUSAL } from '../../bots/bot-look-around-policy'
import { BOT_TOKEN_ENDED, botOfToken } from '../../bots/bot-of-caller'
import { turnActsForOwner } from '../../bots/bot-request-asker'
import { botOfSession } from '../../bots/bot-session-tabs'
import { googleApi, type GoogleApi } from '../../google/google-api-client'
import { listGoogleAccounts, readGoogleDefaultAccount } from '../../google/google-credential-store'
import { gmailLinksAccount } from '../../google/google-gmail-ref'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import {
  botGoogleAccess,
  botGoogleAccountFilter,
  botGoogleDefault,
  botMayUseGoogleAccount,
  googleAccountNotAllowed,
  type BotGoogleAccess
} from '../../../shared/google/google-bot-accounts'
import { InvalidArgumentError, type RpcContext } from './core'
import {
  assertNonBrowserNonPluginCaller,
  resolveBotForBotCliSession
} from './methods/bots-caller-gates'
import { readBotWriteTurn } from './methods/bot-write-turn'
import { readBotTurn } from './methods/orchestration/messaging/bot-recipient'
import { getContextBotCliAuth } from './server/bot-cli-auth-tokens'

type GoogleCaller = { botToken?: string; callerSessionId?: string }

type GoogleCallerContext = Pick<RpcContext, 'runtime' | 'pairedDeviceId'> &
  Partial<Pick<RpcContext, 'caller' | 'plugin' | 'callerScope'>>

export type ResolvedGoogleCaller =
  | { kind: 'owner' }
  | { kind: 'bot'; bot: Bot; sessionId?: string }

/** Resolves transport-bound `botCliAuth` BEFORE `botToken`, never failing open to `{ kind: 'owner' }` for bot sessions. */
export function resolveGoogleCallerIdentity(
  params: GoogleCaller,
  context: GoogleCallerContext
): ResolvedGoogleCaller {
  if (context.caller?.kind === 'paired-device' && context.caller.agent === true) {
    throw new InvalidArgumentError(GOOGLE_OWNER_ONLY)
  }
  const botCliAuth = getContextBotCliAuth(context)
  if (botCliAuth !== null && botCliAuth.kind !== 'session') {
    throw new InvalidArgumentError(GOOGLE_OWNER_ONLY)
  }
  if (botCliAuth?.kind === 'session') {
    const authSessionId = botCliAuth.sessionId
    if (params.callerSessionId && params.callerSessionId !== authSessionId) {
      throw new InvalidArgumentError(
        'callerSessionId does not match the authenticated bot session.'
      )
    }
    const transportBot = resolveBotForBotCliSession(context.runtime, authSessionId, undefined)
    if (params.botToken) {
      const tokenCaller = botOfToken(context.runtime, params.botToken, undefined)
      if (tokenCaller.kind === 'ended') {
        throw new InvalidArgumentError(BOT_TOKEN_ENDED)
      }
      if (tokenCaller.kind === 'bot' && (!transportBot || transportBot.id !== tokenCaller.bot.id)) {
        throw new InvalidArgumentError('botToken does not match the authenticated bot session.')
      }
    }
    if (transportBot) {
      return { kind: 'bot', bot: transportBot, sessionId: authSessionId }
    }
    const conversation = getStructuredAgentSessionHost()?.deps?.store?.getConversation(authSessionId)
    if (conversation?.location?.workspaceId) {
      return { kind: 'owner' }
    }
    throw new InvalidArgumentError(BOT_TOKEN_ENDED)
  }
  const tokenCaller = botOfToken(context.runtime, params.botToken, context.pairedDeviceId)
  if (tokenCaller.kind === 'ended') {
    throw new InvalidArgumentError(BOT_TOKEN_ENDED)
  }
  return tokenCaller.kind === 'bot'
    ? { kind: 'bot', bot: tokenCaller.bot, sessionId: params.callerSessionId }
    : { kind: 'owner' }
}

/** Enforces browser/plugin/agent blocking, transport `botCliAuth`, look-around/reply-only, paused, google opt-in, and `actsForOwner`. */
export async function assertGoogleCallerAuthorized(
  params: GoogleCaller,
  context: RpcContext,
  options: { write?: boolean } = {}
): Promise<ResolvedGoogleCaller> {
  assertNonBrowserNonPluginCaller(context, GOOGLE_OWNER_ONLY)
  const botCliAuth = getContextBotCliAuth(context)
  const resolved = resolveGoogleCallerIdentity(params, context)
  const sessionId =
    botCliAuth?.kind === 'session'
      ? botCliAuth.sessionId
      : context.pairedDeviceId === undefined
        ? params.callerSessionId
        : undefined
  if (sessionId) {
    if (context.runtime.lookAround?.botOfTidyUp?.(sessionId)) {
      throw new InvalidArgumentError(REPLY_ONLY_REFUSAL)
    }
    if (options.write && context.runtime.lookAround?.botOfLook?.(sessionId)) {
      throw new InvalidArgumentError(LOOK_AROUND_REFUSAL)
    }
  }
  if (resolved.kind === 'bot') {
    if (resolved.bot.paused) {
      throw new InvalidArgumentError(`${resolved.bot.name} is paused and cannot use Google.`)
    }
    const refusal = botGoogleRefusal(resolved.bot)
    if (refusal) {
      throw new InvalidArgumentError(refusal)
    }
    // Pelago Direct withholds ORCA_BOT_TOOLS_TOKEN on external-trigger (`actsForOwner: false`) runs.
    if (
      botCliAuth?.kind === 'session' &&
      !params.botToken &&
      typeof context.runtime.getOrchestrationDb === 'function'
    ) {
      let turn: Awaited<ReturnType<typeof readBotTurn>>['turn'] | null = null
      try {
        ;({ turn } = await readBotTurn(
          context.runtime,
          context.runtime.getOrchestrationDb(),
          botCliAuth.sessionId
        ))
      } catch {
        throw new InvalidArgumentError(
          'Could not verify who this turn acts for, so Google cannot be used.'
        )
      }
      if (!turn || !turnActsForOwner(turn)) {
        throw new InvalidArgumentError(
          'This turn does not act for your owner and cannot use Google.'
        )
      }
    }
  }
  return resolved
}

/** Resolves effective account visibility for `google.status`, respecting `botCliAuth` without failing open to owner. */
export function resolveGoogleStatusAccess(
  botToken: string | undefined,
  context: RpcContext
): BotGoogleAccess | null {
  if (context.caller?.kind === 'paired-device' && context.caller.agent === true) {
    throw new InvalidArgumentError(GOOGLE_OWNER_ONLY)
  }
  const botCliAuth = getContextBotCliAuth(context)
  if (botCliAuth !== null && botCliAuth.kind !== 'session') {
    throw new InvalidArgumentError(GOOGLE_OWNER_ONLY)
  }
  if (botCliAuth?.kind === 'session') {
    const authSessionId = botCliAuth.sessionId
    const transportBot = resolveBotForBotCliSession(context.runtime, authSessionId, undefined)
    if (transportBot) {
      if (transportBot.paused || context.runtime.lookAround?.botOfTidyUp?.(authSessionId)) {
        return { kind: 'off' }
      }
      return botGoogleAccess(transportBot)
    }
    const conversation = getStructuredAgentSessionHost()?.deps?.store?.getConversation(authSessionId)
    return conversation?.location?.workspaceId ? null : { kind: 'off' }
  }
  const caller = botOfToken(context.runtime, botToken, context.pairedDeviceId)
  if (caller.kind === 'ended') {
    return { kind: 'off' }
  }
  if (caller.kind === 'bot') {
    return caller.bot.paused ? { kind: 'off' } : botGoogleAccess(caller.bot)
  }
  return null
}

/** `gmailRefs`: the Gmail refs a command names; a web link's account stands in for --account. */
export async function googleApiForCaller(
  params: GoogleCaller & { account?: string },
  context: RpcContext,
  gmailRefs: readonly (string | undefined)[] = [],
  options: { write?: boolean } = {}
): Promise<GoogleApi> {
  await assertGoogleCallerAuthorized(params, context, options)
  const linked = params.account
    ? undefined
    : await gmailLinksAccount(
        gmailRefs.filter((ref) => ref !== undefined),
        () => callerGoogleAccounts(params, context)
      )
  return googleApi(
    await googleCallerAccount(linked ? { ...params, account: linked } : params, context)
  )
}

/** The connected accounts this caller may name: a bot limited to some sees only those. */
async function callerGoogleAccounts(params: GoogleCaller, context: RpcContext): Promise<string[]> {
  const caller = resolveGoogleCallerIdentity(params, context)
  const mayUse =
    caller.kind === 'bot' ? botGoogleAccountFilter(botGoogleAccess(caller.bot)) : undefined
  const emails = (await listGoogleAccounts()).map((entry) => entry.email)
  return mayUse ? emails.filter(mayUse) : emails
}

/**
 * The account a call acts as. A bot limited to some accounts may name only those, and without
 * --account uses its own default; the owner, and a bot with every account, keep the computer's.
 */
export async function googleCallerAccount(
  params: GoogleCaller & { account?: string },
  context: GoogleCallerContext
): Promise<string | undefined> {
  const caller = resolveGoogleCallerIdentity(params, context)
  const access = caller.kind === 'bot' ? botGoogleAccess(caller.bot) : null
  if (caller.kind !== 'bot' || access?.kind !== 'some') {
    return params.account
  }
  if (params.account) {
    if (!botMayUseGoogleAccount(access, params.account)) {
      throw new InvalidArgumentError(
        googleAccountNotAllowed(caller.bot.name, params.account, access)
      )
    }
    return params.account
  }
  const fallback = botGoogleDefault(access, await readGoogleDefaultAccount())
  if ('unreadable' in fallback) {
    throw new InvalidArgumentError(
      `Couldn't read this computer's default Google account. ${fallback.unreadable} Name one with --account: ${access.accounts.join(', ')}.`
    )
  }
  const account = fallback.email
  if (!account) {
    throw new InvalidArgumentError(
      `No Google account is chosen for ${caller.bot.name}. Ask your owner to choose one in Orca.`
    )
  }
  return account
}

/** The calling bot's turn for a write it makes as its owner; null for the owner, when unreadable, or
 *  when the session named is not a chat of the resolved bot. */
async function readGoogleWriteTurn(
  caller: GoogleCaller,
  context: RpcContext
): Promise<BotWriteTurn | null> {
  const resolved = resolveGoogleCallerIdentity(caller, context)
  const botCliAuth = getContextBotCliAuth(context)
  const sessionId = botCliAuth?.kind === 'session' ? botCliAuth.sessionId : caller.callerSessionId
  if (
    resolved.kind !== 'bot' ||
    !sessionId ||
    botOfSession(context.runtime.bots, sessionId)?.id !== resolved.bot.id
  ) {
    return null
  }
  return readBotWriteTurn(context.runtime, sessionId, context.pairedDeviceId).catch(
    (error: unknown) => {
      console.warn('[bots] could not read the turn for a Google write', error)
      return null
    }
  )
}

/** "asked by <name> via <bot>" for a bot's write when someone other than its owner asked, else null. */
export async function googleWriteAskedBy(
  caller: GoogleCaller,
  context: RpcContext
): Promise<string | null> {
  return askedByLine(await readGoogleWriteTurn(caller, context))
}

/** The text ending with "asked by <name> via <bot>" when a bot writes it for someone else. */
export async function attributedGoogleText(
  text: string | undefined,
  caller: GoogleCaller,
  context: RpcContext
): Promise<string | undefined> {
  return text === undefined
    ? undefined
    : withAskedBy(text, await readGoogleWriteTurn(caller, context))
}
