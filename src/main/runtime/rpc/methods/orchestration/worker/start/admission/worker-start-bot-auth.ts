import type { z } from 'zod'
import type { WorkerStartParams } from '../../../../../../../../shared/rpc-contract/orchestration/orchestration-worker-start-params'
import { actsForOwner } from '../../../../../../../../shared/bots/bot-acts-for'
import { LOOK_AROUND_REFUSAL, REPLY_ONLY_REFUSAL } from '../../../../../../../bots/bot-look-around-policy'
import { botOfSession } from '../../../../../../../bots/bot-session-tabs'
import { sameSession } from '../../../../../../../bots/bot-turn-for'
import { chatPaneKey } from '../../../../../../../external-conversations/external-conversation-chat'
import { sessionCallerOf } from '../../../../../../orchestration/addressing/orchestration-caller-identity'
import { OrchestrationError } from '../../../../../../orchestration/orchestration-error'
import type { RpcContext } from '../../../../../core'
import { getContextBotCliAuth } from '../../../../../server/bot-cli-auth-tokens'
import { isRestrictedNonWorkspaceSession } from '../../../../../server/workspace-cli-session-guard'
import { resolveBotForBotCliSession } from '../../../../bots-caller-gates'
import type { WorkerFollowUp } from '../../follow-up/worker-follow-up-placement'

export type WorkerStartBotAuthContext = Pick<
  RpcContext,
  | 'runtime'
  | 'orchestrationMutation'
  | 'orchestrationCompatibilityEvidence'
  | 'orchestrationCaller'
  | 'pairedDeviceId'
>

/** Enforces transport-bound bot-cli session identity, Look-Around/Tidy-Up, paused, actsForOwner, and worktree rules. */
export function assertWorkerStartBotCallerAuthorized(
  startParams: z.infer<typeof WorkerStartParams>,
  ctx: WorkerStartBotAuthContext,
  startFollowUp?: WorkerFollowUp
): { isBotCliCaller: boolean } {
  const { runtime, orchestrationCaller } = ctx
  const botCliAuth = getContextBotCliAuth(ctx)
  if (botCliAuth?.kind === 'shared-tool-process') {
    throw new OrchestrationError(
      'permission_denied',
      'Shared tool processes cannot start coding workers. No effects were applied.',
      { effectsApplied: false }
    )
  }
  const callerSessionId = sessionCallerOf(orchestrationCaller)?.sessionId
  if (botCliAuth?.kind === 'workspace') {
    if (!callerSessionId || isRestrictedNonWorkspaceSession(runtime as never, callerSessionId)) {
      throw new OrchestrationError(
        'consumer_fenced',
        'Workspace CLI sessions cannot start coding workers without their own non-employee workspace session or while impersonating a restricted session. No effects were applied.',
        { effectsApplied: false }
      )
    }
  }
  if (
    botCliAuth?.kind === 'session' &&
    callerSessionId !== undefined &&
    !sameSession(botCliAuth.sessionId, callerSessionId)
  ) {
    throw new OrchestrationError(
      'consumer_fenced',
      `This caller is agent session ${botCliAuth.sessionId} and cannot start workers as ${callerSessionId}. No effects were applied.`,
      { effectsApplied: false }
    )
  }
  const effectiveSessionId =
    botCliAuth?.kind === 'session' ? botCliAuth.sessionId : callerSessionId
  if (effectiveSessionId) {
    if (runtime.lookAround?.botOfTidyUp?.(effectiveSessionId)) {
      throw new OrchestrationError('permission_denied', REPLY_ONLY_REFUSAL, {
        effectsApplied: false
      })
    }
    if (runtime.lookAround?.botOfLook?.(effectiveSessionId)) {
      throw new OrchestrationError('permission_denied', LOOK_AROUND_REFUSAL, {
        effectsApplied: false
      })
    }
  }
  const callerBot =
    effectiveSessionId && runtime.bots
      ? (resolveBotForBotCliSession(runtime, effectiveSessionId, ctx.pairedDeviceId) ??
        botOfSession(runtime.bots, effectiveSessionId))
      : null
  if (botCliAuth !== null || callerBot !== null) {
    if (callerBot?.paused) {
      throw new OrchestrationError(
        'permission_denied',
        'Paused company employees cannot start coding workers. No effects were applied.',
        { effectsApplied: false }
      )
    }
    if (effectiveSessionId) {
      const checkDb = runtime.getOrchestrationDb()
      const recorded = checkDb.getBotConversationActsFor?.(effectiveSessionId)?.actsFor
      const external = runtime
        .getExternalConversationSeam?.()
        ?.replyTarget(chatPaneKey(effectiveSessionId))
      const isOwner = recorded ? actsForOwner(recorded) : !external
      if (!isOwner) {
        throw new OrchestrationError(
          'permission_denied',
          'Company employee sessions acting for external connectors cannot start coding workers. No effects were applied.',
          { effectsApplied: false }
        )
      }
    }
    const requestedWorktree = startParams.worktree ?? 'current'
    if (
      botCliAuth !== null &&
      !startFollowUp &&
      !startParams.terminal &&
      requestedWorktree === 'current'
    ) {
      throw new OrchestrationError(
        'invalid_argument',
        'Company employees must start coding workers in an isolated worktree (--worktree new-child or --worktree new-top-level). No effects were applied.',
        { effectsApplied: false }
      )
    }
  }
  return { isBotCliCaller: botCliAuth !== null }
}
