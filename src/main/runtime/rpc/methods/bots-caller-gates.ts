// Which bot changes an agent's CLI may not make; the owner's Orca and phone make them all.
import { InvalidArgumentError, type RpcContext } from '../core'
import { isAgentRpcCaller } from '../callers/rpc-caller-identity'
import type { BotUpdateParams } from '../../../../shared/rpc-contract/bots-params'
import type { BotItemOwnerActor } from '../../../bots/bot-items-input'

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

/** Buttons in the owner's Orca; an agent's CLI never presses them. */
export function ownerOnly(context: RpcContext, refusal: string): void {
  if (isAgentRpcCaller(context.caller)) {
    throw new InvalidArgumentError(refusal)
  }
}

/** Fail-closed local desktop owner gate: rejects CLI, plugins, paired remote devices, non-owner scopes, and missing callers. */
export function localDesktopOwnerOnly(context: RpcContext, refusal: string): void {
  const isLocalOwnerDesktop =
    context.caller?.kind === 'desktop' &&
    !context.plugin &&
    context.pairedDeviceId === undefined &&
    (!context.callerScope || context.callerScope.kind === 'owner')
  if (!isLocalOwnerDesktop) {
    throw new InvalidArgumentError(refusal)
  }
}

export function assertBotUpdateOwnerGates(
  updates: BotUpdateParams['updates'],
  context: RpcContext
): void {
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
}

export function botItemOwnerActor(context: RpcContext): BotItemOwnerActor {
  ownerOnly(context, 'Only your owner changes items this way, in Orca.')
  context.runtime.bots.assertEnabled()
  return context.pairedDeviceId
    ? { kind: 'owner', device: context.pairedDeviceId }
    : { kind: 'owner' }
}
