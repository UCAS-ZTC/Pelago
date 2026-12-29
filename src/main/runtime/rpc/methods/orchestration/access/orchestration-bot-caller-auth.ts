// Host-side bot caller identity, actsForOwner, and dispatch ownership checks for orchestration RPCs.
// Activates strictly when transport-bound `botCliAuth` is present; desktop/human/worker callers are untouched.
import { isOrcaSessionId } from '../../../../../../shared/agent-session/identity/orca-session-address'
import type { Bot } from '../../../../../../shared/bot-types'
import { actsForOwner } from '../../../../../../shared/bots/bot-acts-for'
import { isOrgAncestor } from '../../../../../../shared/ztc-bots/pelago-org-tree'
import { LOOK_AROUND_REFUSAL, REPLY_ONLY_REFUSAL } from '../../../../../bots/bot-look-around-policy'
import { botOfSession } from '../../../../../bots/bot-session-tabs'
import { sameSession } from '../../../../../bots/bot-turn-for'
import { chatPaneKey } from '../../../../../external-conversations/external-conversation-chat'
import type { OrcaRuntimeService } from '../../../../orca-runtime'
import { sessionCallerOf } from '../../../../orchestration/addressing/orchestration-caller-identity'
import { canonicalOrcaSessionId } from '../../../../orchestration/addressing/session-lineage/canonical-orca-session-id'
import {
  readAgentSessionRecordStore,
  resolveLineageRunningSession
} from '../../../../orchestration/addressing/session-lineage/structured-session-lineage'
import { OrchestrationError } from '../../../../orchestration/orchestration-error'
import type { RpcContext } from '../../../core'
import { getContextBotCliAuth } from '../../../server/bot-cli-auth-tokens'
import { resolveBotForBotCliSession } from '../../bots-caller-gates'

export type VerifiedOrchestrationBotCaller = {
  bot: Bot
  sessionId: string
  lineageIds: Set<string>
}

function collectCallerLineage(sessionId: string): Set<string> {
  const out = new Set<string>([sessionId])
  const store = readAgentSessionRecordStore()
  if (isOrcaSessionId(sessionId)) {
    const canon = canonicalOrcaSessionId(sessionId, store)
    if (canon) {
      out.add(canon)
    }
  }
  if (store) {
    const running = resolveLineageRunningSession(store, sessionId)
    for (const member of running.lineage) {
      out.add(member)
    }
  }
  return out
}

/** Resolves a verified active owner-acting bot caller from transport `botCliAuth`; null for non-bot callers. */
export function resolveOrchestrationBotCaller(
  ctx: Pick<RpcContext, 'runtime' | 'orchestrationCaller' | 'pairedDeviceId'>
): VerifiedOrchestrationBotCaller | null {
  const botCliAuth = getContextBotCliAuth(ctx)
  if (botCliAuth === null) {
    return null
  }
  if (botCliAuth.kind !== 'session') {
    throw new OrchestrationError(
      'permission_denied',
      'Shared tool processes cannot invoke employee orchestration operations.',
      { effectsApplied: false }
    )
  }
  const { runtime } = ctx
  const sessionId = botCliAuth.sessionId
  const callerSessionId = sessionCallerOf(ctx.orchestrationCaller)?.sessionId
  if (callerSessionId !== undefined && !sameSession(sessionId, callerSessionId)) {
    throw new OrchestrationError(
      'consumer_fenced',
      `This caller is agent session ${sessionId} and cannot act as ${callerSessionId}.`,
      { effectsApplied: false }
    )
  }
  if (runtime.lookAround?.botOfTidyUp?.(sessionId)) {
    throw new OrchestrationError('permission_denied', REPLY_ONLY_REFUSAL, { effectsApplied: false })
  }
  if (runtime.lookAround?.botOfLook?.(sessionId)) {
    throw new OrchestrationError('permission_denied', LOOK_AROUND_REFUSAL, {
      effectsApplied: false
    })
  }
  const bot = runtime.bots
    ? (resolveBotForBotCliSession(runtime, sessionId, ctx.pairedDeviceId) ??
      botOfSession(runtime.bots, sessionId))
    : null
  if (!bot || bot.paused) {
    throw new OrchestrationError(
      'permission_denied',
      'Orchestration operations require an active company employee session.',
      { effectsApplied: false }
    )
  }
  const db = runtime.getOrchestrationDb()
  const recorded = db.getBotConversationActsFor?.(sessionId)?.actsFor
  const external = runtime.getExternalConversationSeam?.()?.replyTarget(chatPaneKey(sessionId))
  const isOwner = recorded ? actsForOwner(recorded) : !external
  if (!isOwner) {
    throw new OrchestrationError(
      'permission_denied',
      'Company employee sessions acting for external triggers cannot run orchestration commands.',
      { effectsApplied: false }
    )
  }
  return { bot, sessionId, lineageIds: collectCallerLineage(sessionId) }
}

/** Collects dispatch IDs directly spawned by this bot's session lineage (including transitive helpers). */
export function collectBotOwnedDispatchIds(
  runtime: OrcaRuntimeService,
  caller: VerifiedOrchestrationBotCaller
): Set<string> {
  const db = runtime.getOrchestrationDb()
  const dispatchIds = new Set<string>()
  const visitedSessions = new Set<string>(caller.lineageIds)
  let frontier = [...caller.lineageIds]
  for (let depth = 0; depth < 6 && frontier.length > 0; depth += 1) {
    const next: string[] = []
    for (const link of db.listDispatchLinksCreatedByAny({ orcaSessionIds: frontier, paneKeys: [] })) {
      dispatchIds.add(link.id)
      if (link.assigneeOrcaSessionId && !visitedSessions.has(link.assigneeOrcaSessionId)) {
        visitedSessions.add(link.assigneeOrcaSessionId)
        next.push(link.assigneeOrcaSessionId)
      }
    }
    frontier = next
  }
  return dispatchIds
}

async function isSubordinateDelegatedDispatch(
  runtime: OrcaRuntimeService,
  bot: Bot,
  creatorSession: string | null | undefined
): Promise<boolean> {
  if (!creatorSession || !runtime.pelagoOrg?.listDelegations) {
    return false
  }
  const [delegations, departments] = await Promise.all([
    runtime.pelagoOrg.listDelegations({ limit: 500 }).catch(() => []),
    runtime.pelagoOrg.listDepartments().catch(() => [])
  ])
  const bots = runtime.bots.list()
  const botById = new Map(bots.map((entry) => [entry.id, entry]))
  return delegations.some((d) => {
    const assignee = botById.get(d.assigneeBotId)
    if (assignee?.chatSessionId && d.assigneeSessionId === assignee.chatSessionId) {
      return false
    }
    return (
      d.assigneeSessionId === creatorSession &&
      (d.issuerBotId === bot.id || isOrgAncestor(bots, bot.id, d.assigneeBotId, departments))
    )
  })
}

/** Verifies a bot CLI caller owns `dispatchId` (or may inspect it via org delegation); no-op for non-bot callers. */
export async function assertBotMayAccessDispatch(
  ctx: Pick<RpcContext, 'runtime' | 'orchestrationCaller' | 'pairedDeviceId'>,
  dispatchId: string,
  options: { allowSubordinateDelegation: boolean }
): Promise<void> {
  const caller = resolveOrchestrationBotCaller(ctx)
  if (!caller) {
    return
  }
  const db = ctx.runtime.getOrchestrationDb()
  const dispatch = db.getDispatchContextById(dispatchId)
  if (!dispatch) {
    return
  }
  const owned = collectBotOwnedDispatchIds(ctx.runtime, caller)
  if (owned.has(dispatchId)) {
    return
  }
  const creatorSession = dispatch.creator_orca_session_id
  if (
    creatorSession &&
    (caller.lineageIds.has(creatorSession) ||
      (isOrcaSessionId(creatorSession) && caller.lineageIds.has(canonicalOrcaSessionId(creatorSession))))
  ) {
    return
  }
  if (
    options.allowSubordinateDelegation &&
    (await isSubordinateDelegatedDispatch(ctx.runtime, caller.bot, creatorSession))
  ) {
    return
  }
  throw new OrchestrationError(
    'permission_denied',
    `Not authorized to access worker dispatch ${dispatchId}.`,
    { effectsApplied: false }
  )
}

/** Wraps a dispatch read handler with bot-caller ownership & delegation verification. */
export function withBotDispatchReadAccess<P extends { dispatch: string }, R>(
  handler: (params: P, ctx: RpcContext) => Promise<R>
): (params: P, ctx: RpcContext) => Promise<R> {
  return async (params, ctx) => {
    await assertBotMayAccessDispatch(ctx, params.dispatch, { allowSubordinateDelegation: true })
    return handler(params, ctx)
  }
}
