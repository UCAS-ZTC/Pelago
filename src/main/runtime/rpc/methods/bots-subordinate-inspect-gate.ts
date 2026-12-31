// Read-only org-hierarchy authorization for cross-bot inspection (tools, connectors, automations).
import type { Bot } from '../../../../shared/bot-types'
import { effectiveBotAuthority } from '../../../../shared/ztc-bots/pelago-org-authority'
import { isOrgAncestor } from '../../../../shared/ztc-bots/pelago-org-tree'
import { botOfSession } from '../../../bots/bot-session-tabs'
import { botTurnFor, sameSession } from '../../../bots/bot-turn-for'
import { readZtcSharedDefaults } from '../../../bots/ztc-shared/ztc-shared-defaults-and-skills'
import { InvalidArgumentError, type RpcContext } from '../core'
import { getContextBotCliAuth } from '../server/bot-cli-auth-tokens'
import {
  assertNonBrowserNonPluginCaller,
  resolveBotForBotCliSession
} from './bots-caller-gates'

export type BotReadCallerIdentity =
  | { kind: 'owner'; sessionId: undefined; callerBot: null }
  | { kind: 'bot'; sessionId: string; callerBot: Bot }

/** Resolves the verified session ID from transport bot-cli auth or local explicit callerSessionId. */
export function resolveSessionIdForRead(
  params: { callerSessionId?: string },
  context: RpcContext,
  refusal: string
): { botCliAuth: ReturnType<typeof getContextBotCliAuth>; sessionId: string | undefined } {
  const botCliAuth = getContextBotCliAuth(context)
  if (botCliAuth !== null && botCliAuth.kind !== 'session') {
    throw new InvalidArgumentError(refusal)
  }
  const explicit =
    context.pairedDeviceId === undefined ? params.callerSessionId?.trim() || undefined : undefined
  if (botCliAuth?.kind === 'session') {
    if (explicit && !sameSession(botCliAuth.sessionId, explicit)) {
      throw new InvalidArgumentError(
        'callerSessionId does not match the authenticated bot session.'
      )
    }
    return {
      botCliAuth,
      sessionId: context.pairedDeviceId === undefined ? botCliAuth.sessionId : undefined
    }
  }
  return { botCliAuth, sessionId: explicit }
}

/** Resolves the calling bot for a read session, checking direct session tabs and bot-cli mappings. */
export function resolveCallerBotForSession(
  runtime: RpcContext['runtime'],
  sessionId: string | undefined,
  pairedDeviceId: string | undefined
): Bot | null {
  if (!sessionId || pairedDeviceId !== undefined) {
    return null
  }
  return (
    botOfSession(runtime.bots, sessionId) ??
    (typeof runtime.bots.enabled === 'function'
      ? resolveBotForBotCliSession(runtime, sessionId, pairedDeviceId)
      : null)
  )
}

/**
 * Authorizes strictly READ-ONLY inspection of `targetBot`:
 * - Owner (desktop, human local-cli, native paired desktop/mobile) -> any bot.
 * - Self (bot inspecting its own record) -> allowed.
 * - Authorized manager (Chief -> any subordinate; Lead -> org subtree via `isOrgAncestor` +
 *   `effectiveBotAuthority`) on a verified owner-initiated turn (`botTurnFor === 'owner'`),
 *   not paused and not in a background look-around / tidy-up run -> allowed.
 * - Browser-paired, plugins, missing callers, paired remote agents, shared-tool-process,
 *   peers, subordinates, and external-trigger turns -> DENIED.
 */
export async function assertCanInspectBotReadOnly(
  targetBot: Bot,
  params: { callerSessionId?: string },
  context: RpcContext,
  refusal = 'Access denied: inspecting another employee requires owner or authorized manager identity.'
): Promise<BotReadCallerIdentity> {
  assertNonBrowserNonPluginCaller(context, refusal)
  if (context.caller?.kind === 'paired-device' && context.caller.agent === true) {
    throw new InvalidArgumentError(refusal)
  }
  const { runtime } = context
  const { botCliAuth, sessionId } = resolveSessionIdForRead(params, context, refusal)
  const callerBot = resolveCallerBotForSession(runtime, sessionId, context.pairedDeviceId)

  if ((botCliAuth?.kind === 'session' || sessionId !== undefined) && !callerBot) {
    throw new InvalidArgumentError(refusal)
  }
  if (!callerBot) {
    return { kind: 'owner', sessionId: undefined, callerBot: null }
  }
  if (callerBot.id === targetBot.id) {
    return { kind: 'bot', sessionId: sessionId!, callerBot }
  }
  if (callerBot.paused) {
    throw new InvalidArgumentError('Paused bots cannot inspect other employees.')
  }
  if (
    runtime.lookAround?.botOfLook?.(sessionId!) ||
    runtime.lookAround?.botOfTidyUp?.(sessionId!)
  ) {
    throw new InvalidArgumentError(
      'Subordinate inspection is unavailable during background look-around or tidy-up runs.'
    )
  }
  // Gate 1: Cross-bot inspection is strictly blocked on external/peer turns.
  const turnFor = await botTurnFor(runtime, sessionId!, { verifiedSessionId: sessionId! })
  if (turnFor !== 'owner') {
    throw new InvalidArgumentError(
      'Access denied: subordinate inspection requires verified owner turn provenance (blocked for external triggers).'
    )
  }
  const bots = runtime.bots.list()
  const [departments, defaults] = await Promise.all([
    runtime.pelagoOrg?.listDepartments?.() ?? Promise.resolve([]),
    readZtcSharedDefaults().catch(() => ({ governancePolicy: 'balanced' as const }))
  ])
  const auth = effectiveBotAuthority(callerBot, defaults.governancePolicy)
  const isSubordinate = isOrgAncestor(bots, callerBot.id, targetBot.id, departments)
  if (!auth.manageSubordinates || (!isSubordinate && auth.role !== 'chief')) {
    throw new InvalidArgumentError(
      `Access denied: ${callerBot.name} may only inspect subordinates inside its reporting tree.`
    )
  }
  return { kind: 'bot', sessionId: sessionId!, callerBot }
}

/**
 * Returns the set of bot IDs a bot-cli caller is allowed to see in an unscoped list,
 * or `null` when the caller is an owner who may see all bots.
 */
export async function readableBotIdsForList(
  params: { callerSessionId?: string },
  context: RpcContext
): Promise<ReadonlySet<string> | null> {
  const { runtime } = context
  const botCliAuth = getContextBotCliAuth(context)
  if (botCliAuth !== null && botCliAuth.kind !== 'session') {
    return new Set()
  }
  if (context.caller?.kind === 'paired-device' && context.caller.agent === true) {
    return new Set()
  }
  const explicit =
    context.pairedDeviceId === undefined ? params.callerSessionId?.trim() || undefined : undefined
  const sessionId =
    botCliAuth?.kind === 'session'
      ? context.pairedDeviceId === undefined
        ? botCliAuth.sessionId
        : undefined
      : explicit
  if (botCliAuth?.kind === 'session' && explicit && !sameSession(botCliAuth.sessionId, explicit)) {
    throw new InvalidArgumentError('callerSessionId does not match the authenticated bot session.')
  }
  const hasSessionClaim = botCliAuth?.kind === 'session' || sessionId !== undefined
  if (!hasSessionClaim) {
    return null
  }
  if (!sessionId || !runtime.bots?.enabled?.()) {
    return new Set()
  }
  const callerBot = resolveCallerBotForSession(runtime, sessionId, context.pairedDeviceId)
  if (!callerBot) {
    return new Set()
  }
  const allowed = new Set<string>([callerBot.id])
  if (
    callerBot.paused ||
    runtime.lookAround?.botOfLook?.(sessionId) ||
    runtime.lookAround?.botOfTidyUp?.(sessionId)
  ) {
    return allowed
  }
  const turnFor = await botTurnFor(runtime, sessionId, { verifiedSessionId: sessionId }).catch(
    () => 'none' as const
  )
  if (turnFor !== 'owner') {
    return allowed
  }
  const bots = runtime.bots.list()
  const [departments, defaults] = await Promise.all([
    runtime.pelagoOrg?.listDepartments?.() ?? Promise.resolve([]),
    readZtcSharedDefaults().catch(() => ({ governancePolicy: 'balanced' as const }))
  ])
  const auth = effectiveBotAuthority(callerBot, defaults.governancePolicy)
  if (!auth.manageSubordinates) {
    return allowed
  }
  for (const bot of bots) {
    if (auth.role === 'chief' || isOrgAncestor(bots, callerBot.id, bot.id, departments)) {
      allowed.add(bot.id)
    }
  }
  return allowed
}
