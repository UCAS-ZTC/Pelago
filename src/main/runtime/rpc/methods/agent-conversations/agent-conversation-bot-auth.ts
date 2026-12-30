// Host-side bot caller scoping for `agent.list`, `agent.show`, and `agent.read` RPC methods.
// Non-bot callers (desktop, human CLI, paired desktop) pass through untouched.
import type { AgentListResult } from '../../../../../shared/agent-conversations/agent-conversation-contracts'
import { botOfCaller } from '../../../../bots/bot-of-caller'
import { botTurnFor } from '../../../../bots/bot-turn-for'
import { canEmployeeReadAgentSession } from '../../../../pelago-direct/pelago-direct-own-agent-read'
import { InvalidArgumentError, type RpcContext } from '../../core'
import { getContextBotCliAuth } from '../../server/bot-cli-auth-tokens'

export type VerifiedBotAgentReader = {
  callerSessionId: string
  callerBotId: string
}

/** Resolves a transport-authenticated company bot caller for read-only agent inspection; null for non-bot callers. */
export async function resolveBotAgentReadCaller(
  ctx: RpcContext
): Promise<VerifiedBotAgentReader | null> {
  const botCliAuth = getContextBotCliAuth(ctx)
  if (botCliAuth === null) {
    return null
  }
  if (botCliAuth.kind !== 'session') {
    throw new InvalidArgumentError(
      'Agent session inspection requires a verified per-session employee identity.'
    )
  }
  const { runtime } = ctx
  if (
    runtime.lookAround?.botOfLook?.(botCliAuth.sessionId) ||
    runtime.lookAround?.botOfTidyUp?.(botCliAuth.sessionId)
  ) {
    throw new InvalidArgumentError(
      'Agent session inspection is unavailable during look-around or reply-only runs.'
    )
  }
  const callerBot = botOfCaller(runtime, botCliAuth.sessionId, ctx.pairedDeviceId)
  if (!callerBot || callerBot.paused) {
    throw new InvalidArgumentError(
      'Agent session inspection requires an active company employee session.'
    )
  }
  const turnFor = await botTurnFor(runtime, botCliAuth.sessionId, {
    verifiedSessionId: botCliAuth.sessionId
  })
  if (turnFor !== 'owner') {
    throw new InvalidArgumentError(
      'Agent session inspection requires an employee turn acting for the owner.'
    )
  }
  return { callerSessionId: botCliAuth.sessionId, callerBotId: callerBot.id }
}

/** Refuses bot callers reading or locating any session other than their own or a same-matter sub-agent. */
export async function assertBotMayInspectAgentSession(
  ctx: RpcContext,
  targetSessionId: string
): Promise<void> {
  const reader = await resolveBotAgentReadCaller(ctx)
  if (!reader) {
    return
  }
  if (
    !canEmployeeReadAgentSession(ctx.runtime, {
      callerSessionId: reader.callerSessionId,
      callerBotId: reader.callerBotId,
      targetSessionId
    })
  ) {
    throw new InvalidArgumentError(
      'Company employees can only inspect their own sessions or sub-agents spawned in the same matter.'
    )
  }
}

/** Restricts `agent.list` output for bot callers to their own sessions and same-matter sub-agents. */
export async function scopeAgentListForBot(
  ctx: RpcContext,
  result: AgentListResult
): Promise<AgentListResult> {
  const reader = await resolveBotAgentReadCaller(ctx)
  if (!reader) {
    return result
  }
  return {
    agents: result.agents.filter(
      (agent) =>
        typeof agent.orcaSessionId === 'string' &&
        agent.orcaSessionId.length > 0 &&
        canEmployeeReadAgentSession(ctx.runtime, {
          callerSessionId: reader.callerSessionId,
          callerBotId: reader.callerBotId,
          targetSessionId: agent.orcaSessionId
        })
    ),
    truncated: result.truncated
  }
}
