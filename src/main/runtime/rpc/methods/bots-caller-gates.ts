// Which bot changes an agent's CLI may not make; the owner's Orca and phone make them all.
import { InvalidArgumentError, type RpcContext } from '../core'
import { isAgentRpcCaller } from '../callers/rpc-caller-identity'
import { getContextBotCliAuth } from '../server/bot-cli-auth-tokens'
import type { Bot } from '../../../../shared/bot-types'
import { botOfHomeWorkspace } from '../../../../shared/bots/bot-homes'
import { isBotGroupMemberSession } from '../../../../shared/bots/bot-group'
import type { BotUpdateParams } from '../../../../shared/rpc-contract/bots-params'
import type { BotItemOwnerActor } from '../../../bots/bot-items-input'
import { BotGroupStore } from '../../../bots/bot-group-store'
import { botOfSession } from '../../../bots/bot-session-tabs'
import { getStructuredAgentSessionHost } from '../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import {
  assertBotManagementOwner,
  assertHostDesktopOwner,
  assertHumanOwner,
  assertLocalDesktopOwner,
  assertNonBrowserNonPluginCaller,
  assertNonBrowserNonPluginNonBotCaller,
  isAuthenticatedPairedDesktop,
  isHeadlessRuntimeHost,
  isHostDesktopOwner,
  isLocalDesktopOwner,
  isPairedBrowserCaller,
  localDesktopOwnerOnly,
  type CallerIdentityContext
} from './rpc-caller-identity-gates'

export {
  assertBotManagementOwner,
  assertHostDesktopOwner,
  assertHumanOwner,
  assertLocalDesktopOwner,
  assertNonBrowserNonPluginCaller,
  assertNonBrowserNonPluginNonBotCaller,
  isAuthenticatedPairedDesktop,
  isHeadlessRuntimeHost,
  isHostDesktopOwner,
  isLocalDesktopOwner,
  isPairedBrowserCaller,
  localDesktopOwnerOnly,
  type CallerIdentityContext
}

/** Buttons in the owner's Orca; an agent's CLI or bot-cli token never presses them. */
export function ownerOnly(context: CallerIdentityContext, refusal: string): void {
  if (getContextBotCliAuth(context) !== null || isAgentRpcCaller(context.caller)) {
    throw new InvalidArgumentError(refusal)
  }
}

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

export function resolveBotForBotCliSession(
  runtime: Pick<RpcContext['runtime'], 'bots'> &
    Partial<
      Pick<
        RpcContext['runtime'],
        'lookAround' | 'getExistingOrchestrationDb' | 'getOrchestrationDb' | 'pelagoPipelines'
      >
    >,
  callerSessionId: string | undefined,
  pairedDeviceId: string | undefined
): Bot | null {
  if (!callerSessionId || pairedDeviceId !== undefined || !runtime.bots.enabled()) {
    return null
  }
  const direct = botOfSession(runtime.bots, callerSessionId)
  if (direct) {
    return direct
  }
  const lookBotId =
    runtime.lookAround?.botOfLook?.(callerSessionId) ??
    runtime.lookAround?.botOfTidyUp?.(callerSessionId)
  if (lookBotId) {
    return runtime.bots.list().find((entry) => entry.id === lookBotId) ?? null
  }
  if (isBotGroupMemberSession(callerSessionId)) {
    const orchestration = runtime.getExistingOrchestrationDb?.() ?? runtime.getOrchestrationDb?.()
    const member = orchestration
      ? new BotGroupStore(orchestration).memberOf(callerSessionId)?.member
      : undefined
    if (member) {
      return runtime.bots.list().find((entry) => entry.id === member.botId) ?? null
    }
  }
  const pipelineBotId = runtime.pelagoPipelines?.getBoundBotIdForSession?.(callerSessionId)
  if (pipelineBotId) {
    return runtime.bots.list().find((entry) => entry.id === pipelineBotId) ?? null
  }
  const workspaceId =
    getStructuredAgentSessionHost()?.deps?.store?.getConversation(callerSessionId)?.location
      ?.workspaceId ?? null
  return workspaceId ? botOfHomeWorkspace(runtime.bots.list(), workspaceId) : null
}

/**
 * Resolves the calling bot session ID from transport-bound bot-cli auth first,
 * falling back to `explicitCallerSessionId` only when no transport bot-cli auth is present.
 * Fail-closed: rejects `shared-tool-process`, mismatched explicit session IDs, paired devices,
 * and calls missing both transport session auth and an explicit callerSessionId.
 */
export function resolveBotSessionIdFromRpcContext(
  context: RpcContext,
  explicitCallerSessionId?: string | null,
  refusal = "Run this from a bot's chat."
): string {
  assertNonBrowserNonPluginCaller(context, refusal)
  const explicit = explicitCallerSessionId?.trim() || undefined
  const botCliAuth = getContextBotCliAuth(context)
  if (botCliAuth !== null) {
    if (botCliAuth.kind !== 'session') {
      throw new InvalidArgumentError(refusal)
    }
    if (explicit !== undefined && explicit !== botCliAuth.sessionId) {
      throw new InvalidArgumentError(
        'callerSessionId does not match the authenticated bot session.'
      )
    }
    if (context.pairedDeviceId !== undefined) {
      throw new InvalidArgumentError(refusal)
    }
    return botCliAuth.sessionId
  }
  if (context.pairedDeviceId !== undefined || !explicit) {
    throw new InvalidArgumentError(refusal)
  }
  return explicit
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
  const callerBot = resolveBotForBotCliSession(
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

export function assertModelSyncRetry(updates: BotUpdateParams['updates'], context: RpcContext): void {
  assertBotManagementOwner(context, 'Only the owner can retry a model switch.')
  if (Object.keys(updates).length) {
    throw new InvalidArgumentError('Retry separately from editing settings.')
  }
}

export function assertBotUpdateOwnerGates(
  updates: BotUpdateParams['updates'],
  context: RpcContext,
  targetBotId?: string
): void {
  assertNonBrowserNonPluginCaller(context, 'Only the owner or the bot itself can update a bot.')
  if (targetBotId !== undefined) {
    assertBotCliSelfTarget(
      targetBotId,
      context,
      'A bot CLI session cannot modify another bot via bots.update.'
    )
  }
  if (updates.slackMirror !== undefined) {
    assertBotManagementOwner(context, 'Only the owner can change what posts to Slack')
  }
  if (WHO_CAN_ASK_KEYS.some((k) => updates[k] !== undefined)) {
    assertBotManagementOwner(
      context,
      'Only your owner changes your Who can ask or permissions, in Orca.'
    )
  }
  if (updates.org !== undefined) {
    assertBotManagementOwner(
      context,
      'Only the owner or bots.org.assign can modify bot org configuration.'
    )
  }
  if (GOVERNED_BOT_KEYS.some((k) => updates[k] !== undefined)) {
    assertBotManagementOwner(
      context,
      'Only the owner or bots.org.configureBot can modify this bot setting.'
    )
  }
  if (OWNER_ONLY_BOT_KEYS.some((k) => updates[k] !== undefined)) {
    assertBotManagementOwner(
      context,
      'Only the owner can modify bot name, skill projects, integrations, schedules, or offer answers, in Orca.'
    )
  }
}

export function botItemOwnerActor(context: RpcContext): BotItemOwnerActor {
  assertBotManagementOwner(context, 'Only your owner changes items this way, in Orca.')
  context.runtime.bots.assertEnabled()
  return context.pairedDeviceId
    ? { kind: 'owner', device: context.pairedDeviceId }
    : { kind: 'owner' }
}
