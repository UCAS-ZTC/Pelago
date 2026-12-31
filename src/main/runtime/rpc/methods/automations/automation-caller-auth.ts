// Transport-bound caller authorization for `automation.{create,update,delete,runNow,cancelRun}`.
import type { AutomationOwnerPrecondition } from '../../../../../shared/automations/ownership/automation-owner-precondition'
import { isRunningScheduledTask } from '../../../../bots/pelago-org/pelago-unattended-work'
import { LOOK_AROUND_REFUSAL, REPLY_ONLY_REFUSAL } from '../../../../bots/bot-look-around-policy'
import { getStructuredAgentSessionHost } from '../../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { InvalidArgumentError, type RpcContext } from '../../core'
import { getContextBotCliAuth } from '../../server/bot-cli-auth-tokens'
import { isRestrictedNonWorkspaceSession } from '../../server/workspace-cli-session-guard'
import {
  assertHumanOwner,
  isPairedBrowserCaller,
  resolveBotForBotCliSession
} from '../bots-caller-gates'

const AUTOMATION_MUTATION_REFUSAL =
  'Only the owner, an authorized bot session, or the owning plugin can modify automations.'

function checkReadOnlySession(
  runtime: RpcContext['runtime'],
  sessionId: string | undefined
): void {
  if (!sessionId) {
    return
  }
  if (runtime.lookAround?.botOfTidyUp?.(sessionId)) {
    throw new InvalidArgumentError(REPLY_ONLY_REFUSAL)
  }
  if (runtime.lookAround?.botOfLook?.(sessionId)) {
    throw new InvalidArgumentError(LOOK_AROUND_REFUSAL)
  }
}

/** An ordinary code chat keeps automations of its own; those of an employee are none of its business. */
function assertWorkspaceChatMayChangeAutomation(
  context: RpcContext,
  options: {
    callerSessionId?: string
    automationId?: string
    expectedOwner?: AutomationOwnerPrecondition
    hasBotTarget?: boolean
  }
): string {
  const sessionId = options.callerSessionId?.trim()
  const chat = sessionId
    ? getStructuredAgentSessionHost()?.deps?.store?.getConversation(sessionId)
    : undefined
  if (
    !sessionId ||
    !chat?.location?.workspaceId ||
    isRestrictedNonWorkspaceSession(context.runtime, sessionId)
  ) {
    throw new InvalidArgumentError(AUTOMATION_MUTATION_REFUSAL)
  }
  const existing = options.automationId
    ? context.runtime.showAutomation(options.automationId, options.expectedOwner)
    : null
  if (options.hasBotTarget || existing?.bot) {
    throw new InvalidArgumentError('A code chat cannot create or change the automations of an employee.')
  }
  return sessionId
}

/**
 * Enforces caller authorization across all `automation.*` mutations:
 * - Rejects missing callers, browser-paired clients, paired remote agents, and `shared-tool-process`.
 * - Enforces Look-Around & Tidy-Up refusals from transport `botCliAuth` (and `callerSessionId`).
 * - Confines `bot-cli` sessions strictly to their own non-paused bot's automations.
 * - Confines plugins on update/delete/runNow/cancelRun strictly to automations created by that plugin.
 */
export function assertAutomationMutationCaller(
  context: RpcContext,
  options: {
    action: 'create' | 'update' | 'delete' | 'runNow' | 'cancelRun'
    callerSessionId?: string
    targetBotId?: string | null
    automationId?: string
    expectedOwner?: AutomationOwnerPrecondition
    hasBotTarget?: boolean
    /** A create that keeps running, not a one-time wait. */
    repeats?: boolean
  }
): string | undefined {
  if (
    !context.caller ||
    isPairedBrowserCaller(context) ||
    (context.caller.kind === 'paired-device' && context.caller.agent === true)
  ) {
    throw new InvalidArgumentError(AUTOMATION_MUTATION_REFUSAL)
  }
  const botCliAuth = getContextBotCliAuth(context)
  if (botCliAuth?.kind === 'workspace') {
    return assertWorkspaceChatMayChangeAutomation(context, options)
  }
  if (botCliAuth !== null && botCliAuth.kind !== 'session') {
    throw new InvalidArgumentError(AUTOMATION_MUTATION_REFUSAL)
  }

  const effectiveSessionId =
    botCliAuth?.kind === 'session'
      ? botCliAuth.sessionId
      : context.pairedDeviceId === undefined
        ? options.callerSessionId
        : undefined

  if (botCliAuth?.kind === 'session') {
    if (options.callerSessionId && options.callerSessionId !== botCliAuth.sessionId) {
      throw new InvalidArgumentError(
        'callerSessionId does not match the authenticated bot session.'
      )
    }
    checkReadOnlySession(context.runtime, botCliAuth.sessionId)
    const callerBot = resolveBotForBotCliSession(context.runtime, botCliAuth.sessionId, undefined)
    if (callerBot) {
      if (callerBot.paused) {
        throw new InvalidArgumentError(`${callerBot.name} is paused and cannot modify automations.`)
      }
      if (options.action === 'create') {
        if (!options.hasBotTarget || options.targetBotId !== callerBot.id) {
          throw new InvalidArgumentError('A bot CLI session can only create automations for itself.')
        }
        // "Remind me every day at nine", read again by each daily run, would add a schedule every day.
        if (options.repeats && isRunningScheduledTask(context.runtime, botCliAuth.sessionId)) {
          throw new InvalidArgumentError(
            'This chat is running a scheduled task now, so it cannot add another repeating one. Do what the task asks; if a further schedule is needed, say so in your answer.'
          )
        }
      } else if (options.automationId) {
        const existing = context.runtime.showAutomation(options.automationId, options.expectedOwner)
        if (existing.bot?.botId !== callerBot.id) {
          throw new InvalidArgumentError(
            'A bot CLI session can only modify or run its own automations.'
          )
        }
        if (
          options.action === 'update' &&
          options.hasBotTarget &&
          options.targetBotId !== callerBot.id
        ) {
          throw new InvalidArgumentError(
            'A bot CLI session cannot reassign an automation to another bot.'
          )
        }
      }
      return effectiveSessionId
    }
    const conversation = getStructuredAgentSessionHost()?.deps?.store?.getConversation(
      botCliAuth.sessionId
    )
    if (!conversation?.location?.workspaceId) {
      throw new InvalidArgumentError(AUTOMATION_MUTATION_REFUSAL)
    }
    return effectiveSessionId
  }

  if (context.plugin) {
    if (options.action !== 'create' && options.automationId) {
      const existing = context.runtime.showAutomation(options.automationId, options.expectedOwner)
      if (
        existing.createdBy?.kind !== 'plugin' ||
        existing.createdBy.pluginKey !== context.plugin.key
      ) {
        throw new InvalidArgumentError(
          'A plugin can only modify, run, or delete automations it created.'
        )
      }
    }
    return effectiveSessionId
  }

  // Non-bot, non-plugin mutations require the desktop owner or an authenticated paired human device
  // (blocks anonymous local-cli callers without transport-bound botCliAuth).
  assertHumanOwner(context, AUTOMATION_MUTATION_REFUSAL)
  checkReadOnlySession(context.runtime, effectiveSessionId)
  return effectiveSessionId
}
