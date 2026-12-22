// Which bot changes an agent's CLI may not make; the owner's Orca and phone make them all.
import { InvalidArgumentError, type RpcContext } from '../core'
import { isAgentRpcCaller } from '../callers/rpc-caller-identity'
import { getContextBotCliAuth } from '../server/bot-cli-auth-tokens'
import type { BotUpdateParams } from '../../../../shared/rpc-contract/bots-params'
import type { BotItemOwnerActor } from '../../../bots/bot-items-input'
import { resolveBotForZtcEventSession } from '../../../bots/ztc-events/ztc-event-producers'

const WHO_CAN_ASK_KEYS = [
  'members',
  'addMembers',
  'removeMember',
  'removeMembers',
  'permissionMode'
] as const

const GOVERNED_BOT_KEYS = [
  'agent',
  'launch',
  'launchByAgent',
  'modelPolicy',
  'modelFabric',
  'paused',
  'inheritSharedSoul',
  'inheritSharedMemory',
  'inheritSharedSkills'
] as const

const OWNER_ONLY_BOT_KEYS = [
  'name',
  'skillProjects',
  'slack',
  'slackApps',
  'linear',
  'linearWorkspaces',
  'github',
  'lookAround',
  'tidyUp',
  'offerAnswer',
  'webAccessEnabled'
] as const

/** Buttons in the owner's Orca; an agent's CLI or bot-cli token never presses them. */
export function ownerOnly(context: RpcContext, refusal: string): void {
  if (getContextBotCliAuth(context) !== null || isAgentRpcCaller(context.caller)) {
    throw new InvalidArgumentError(refusal)
  }
}

/** Rejects any bot-cli session attempting to mutate a different bot record (lateral escalation). */
export function assertBotCliSelfTarget(
  targetBotId: string,
  context: RpcContext,
  refusal = 'A bot CLI session cannot modify another bot.'
): void {
  const botCliAuth = getContextBotCliAuth(context)
  if (botCliAuth === null) {
    return
  }
  if (botCliAuth.kind !== 'session') {
    throw new InvalidArgumentError(refusal)
  }
  const callerBot = resolveBotForZtcEventSession(
    context.runtime,
    botCliAuth.sessionId,
    context.pairedDeviceId
  )
  if (!callerBot || callerBot.id !== targetBotId) {
    throw new InvalidArgumentError(refusal)
  }
}

/** Validates transport-layer bot-cli session binding on `bots.chat.reset` params before target lookup. */
export function resolveBotCliResetParams<T extends { botId?: string; callerSessionId?: string }>(
  params: T,
  context: RpcContext,
  refusal: string
): T {
  const botCliAuth = getContextBotCliAuth(context)
  if (botCliAuth === null) {
    return params
  }
  if (botCliAuth.kind !== 'session') {
    throw new InvalidArgumentError(refusal)
  }
  if (params.callerSessionId !== undefined && params.callerSessionId !== botCliAuth.sessionId) {
    throw new InvalidArgumentError(refusal)
  }
  return params.callerSessionId ? params : { ...params, callerSessionId: botCliAuth.sessionId }
}

/** Enforces transport-layer self-target & Home Chat session match for `bots.chat.reset`. */
export function assertBotCliHomeChatReset(
  bot: { id: string; chatSessionId: string | null },
  context: RpcContext,
  refusal: string
): void {
  const botCliAuth = getContextBotCliAuth(context)
  if (botCliAuth === null) {
    return
  }
  if (botCliAuth.kind !== 'session') {
    throw new InvalidArgumentError(refusal)
  }
  assertBotCliSelfTarget(bot.id, context, refusal)
  if (botCliAuth.sessionId !== bot.chatSessionId) {
    throw new InvalidArgumentError(refusal)
  }
}

/** Fail-closed local desktop owner gate: rejects CLI, plugins, paired remote devices, non-owner scopes, and missing callers. */
export function localDesktopOwnerOnly(context: RpcContext, refusal: string): void {
  const isLocalOwnerDesktop =
    context.caller?.kind === 'desktop' &&
    !context.plugin &&
    context.pairedDeviceId === undefined &&
    getContextBotCliAuth(context) === null &&
    (!context.callerScope || context.callerScope.kind === 'owner')
  if (!isLocalOwnerDesktop) {
    throw new InvalidArgumentError(refusal)
  }
}

export function assertBotUpdateOwnerGates(
  updates: BotUpdateParams['updates'],
  context: RpcContext,
  targetBotId?: string
): void {
  if (targetBotId !== undefined) {
    assertBotCliSelfTarget(
      targetBotId,
      context,
      'A bot CLI session cannot modify another bot via bots.update.'
    )
  }
  if (updates.slackMirror !== undefined) {
    ownerOnly(context, 'Only the owner can change what posts to Slack')
  }
  if (WHO_CAN_ASK_KEYS.some((k) => updates[k] !== undefined)) {
    ownerOnly(context, 'Only your owner changes your Who can ask or permissions, in Orca.')
  }
  if (updates.org !== undefined) {
    ownerOnly(context, 'Only the owner or bots.org.assign can modify bot org configuration.')
  }
  if (GOVERNED_BOT_KEYS.some((k) => updates[k] !== undefined)) {
    ownerOnly(context, 'Only the owner or bots.org.configureBot can modify this bot setting.')
  }
  if (OWNER_ONLY_BOT_KEYS.some((k) => updates[k] !== undefined)) {
    ownerOnly(
      context,
      'Only the owner can modify bot name, skill projects, integrations, schedules, or offer answers, in Orca.'
    )
  }
}

export function botItemOwnerActor(context: RpcContext): BotItemOwnerActor {
  ownerOnly(context, 'Only your owner changes items this way, in Orca.')
  context.runtime.bots.assertEnabled()
  return context.pairedDeviceId
    ? { kind: 'owner', device: context.pairedDeviceId }
    : { kind: 'owner' }
}
