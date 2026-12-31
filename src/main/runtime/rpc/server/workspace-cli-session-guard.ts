// Fail-closed session classification & impersonation guards for least-privilege `workspace` CLI tokens.
import { isOrcaSessionId } from '../../../../shared/agent-session/identity/orca-session-address'
import type { Bot } from '../../../../shared/bot-types'
import { isBotGroupMemberSession } from '../../../../shared/bots/bot-group'
import { botOfHomeWorkspace } from '../../../../shared/bots/bot-homes'
import { BotGroupStore } from '../../../bots/bot-group-store'
import { isBotGroupStoreBackend } from '../../../bots/bot-group-store-backend'
import { botOfSession } from '../../../bots/bot-session-tabs'
import { getStructuredAgentSessionHost } from '../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { canonicalOrcaSessionId } from '../../orchestration/addressing/session-lineage/canonical-orca-session-id'
import type { SessionPartyReader } from '../../orchestration/addressing/session-party-reader'
import type { OrchestrationDb } from '../../orchestration/db/orchestration-db'
import {
  isRecordedStructuredWorkerSession,
  resolveStructuredWorkerIdentityForSession
} from '../../orchestration/terminal-authority/structured-sessions/structured-worker-authority'
import { structuredWorkerProcessIncarnation } from '../../orchestration/terminal-authority/structured-sessions/structured-worker-identity'

type OrchestrationDbLike = Partial<
  Pick<
    SessionPartyReader,
    'getWorkerTerminalResourceByProcessIncarnation' | 'hasRecordedStructuredWorkerSession'
  >
> &
  Partial<Pick<OrchestrationDb, 'getWorkerTerminalResourceByHandle'>>

export type WorkspaceSessionGuardRuntime = {
  bots?: { enabled?: () => boolean; list: () => readonly Bot[] }
  lookAround?: {
    botOfLook?: (sessionId: string) => string | null
    botOfTidyUp?: (sessionId: string) => string | null
  }
  pelagoPipelines?: {
    getBoundBotIdForSession?: (sessionId: string) => string | null
    hasActivePipelinesForSession?: (sessionId: string) => boolean
    isIsolatedWorktreeSession?: (sessionId: string) => boolean
  }
  getExistingOrchestrationDb?: () => OrchestrationDbLike | null
  getOrchestrationDb?: () => OrchestrationDbLike
}

/**
 * Authoritative check for whether `sessionId` is (or was before restart) a structured coding worker.
 * Checks both live/rehydrated worker handles (`resolveStructuredWorkerIdentityForSession`) and durable
 * dispatch records (`isRecordedStructuredWorkerSession`), including `/clear` lineage roots.
 * Fails closed to `true` when `requireDb` is true and no orchestration DB is readable.
 */
export function isStructuredWorkerSession(
  sessionId: string,
  db: OrchestrationDbLike | null | undefined,
  options: { requireDb?: boolean } = {}
): boolean {
  const trimmed = sessionId.trim()
  if (!trimmed) {
    return true
  }
  const hasWorkerReader =
    db !== null &&
    db !== undefined &&
    typeof db.getWorkerTerminalResourceByProcessIncarnation === 'function'
  if (
    resolveStructuredWorkerIdentityForSession(
      trimmed,
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: resolveStructuredWorkerIdentityForSession only calls getWorkerTerminalResourceByProcessIncarnation on db when present.
      hasWorkerReader ? (db as OrchestrationDb) : null
    ) !== null
  ) {
    return true
  }
  if (!db) {
    return options.requireDb === true
  }
  if (
    isOrcaSessionId(trimmed) &&
    typeof db.getWorkerTerminalResourceByProcessIncarnation === 'function' &&
    typeof db.hasRecordedStructuredWorkerSession === 'function'
  ) {
    const reader: SessionPartyReader = {
      getWorkerTerminalResourceByProcessIncarnation: (proc) =>
        db.getWorkerTerminalResourceByProcessIncarnation!(proc),
      hasRecordedStructuredWorkerSession: (session, proc) =>
        db.hasRecordedStructuredWorkerSession!(session, proc)
    }
    const rootId = canonicalOrcaSessionId(trimmed)
    if (
      isRecordedStructuredWorkerSession(rootId, reader) ||
      (rootId !== trimmed && isRecordedStructuredWorkerSession(trimmed, reader))
    ) {
      return true
    }
  }
  if (
    typeof db.hasRecordedStructuredWorkerSession === 'function' &&
    db.hasRecordedStructuredWorkerSession(trimmed, structuredWorkerProcessIncarnation(trimmed))
  ) {
    return true
  }
  return false
}

function tryReadOrchestrationDb(
  runtime: WorkspaceSessionGuardRuntime
): { db: OrchestrationDbLike | null; failed: boolean } {
  try {
    const existing = runtime.getExistingOrchestrationDb?.() ?? null
    if (existing) {
      return { db: existing, failed: false }
    }
    if (typeof runtime.getOrchestrationDb === 'function') {
      return { db: runtime.getOrchestrationDb(), failed: false }
    }
    return { db: null, failed: false }
  } catch {
    return { db: null, failed: true }
  }
}

function isGroupMemberInDb(db: OrchestrationDbLike | null, sessionId: string): boolean {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the guard below only looks for the group tables' own reader.
  const source = db as ConstructorParameters<typeof BotGroupStore>[0] | null
  if (!source || !isBotGroupStoreBackend(source)) {
    return false
  }
  try {
    return new BotGroupStore(source).memberOf(sessionId) !== null
  } catch {
    // Unreadable groups: nobody can say that this is an ordinary chat.
    return true
  }
}

/** True when `workspaceId` belongs to any company employee's home folder. */
export function isBotHomeWorkspace(
  runtime: Pick<WorkspaceSessionGuardRuntime, 'bots'>,
  workspaceId: string | null | undefined
): boolean {
  if (!workspaceId || !runtime.bots) {
    return false
  }
  const enabled = typeof runtime.bots.enabled === 'function' ? runtime.bots.enabled() : true
  return enabled && botOfHomeWorkspace(runtime.bots.list(), workspaceId) !== null
}

/**
 * True when `sessionId` belongs to an employee, bot home, bound employee persona, look-around/tidy-up,
 * bot group member, pipeline step, or structured coding worker (live or recorded across restarts).
 * Used to block `workspace` / `shared-tool-process` token holders from impersonating restricted sessions.
 */
export function isRestrictedNonWorkspaceSession(
  runtime: WorkspaceSessionGuardRuntime,
  sessionId: string
): boolean {
  const trimmed = sessionId.trim()
  if (!trimmed) {
    return false
  }
  if (isBotGroupMemberSession(trimmed)) {
    return true
  }
  if (
    runtime.lookAround?.botOfLook?.(trimmed) != null ||
    runtime.lookAround?.botOfTidyUp?.(trimmed) != null
  ) {
    return true
  }
  if (
    runtime.pelagoPipelines?.getBoundBotIdForSession?.(trimmed) ||
    runtime.pelagoPipelines?.hasActivePipelinesForSession?.(trimmed) === true ||
    runtime.pelagoPipelines?.isIsolatedWorktreeSession?.(trimmed) === true
  ) {
    return true
  }
  const bots = runtime.bots
  const botsEnabled = bots && (typeof bots.enabled === 'function' ? bots.enabled() : true)
  if (botsEnabled) {
    if (botOfSession({ list: () => [...bots.list()] }, trimmed) !== null) {
      return true
    }
    if (bots.list().some((bot) => bot.chatSessionId === trimmed)) {
      return true
    }
  }
  const conversation = getStructuredAgentSessionHost()?.deps?.store?.getConversation(trimmed)
  if (conversation) {
    if (conversation.personaBotId) {
      return true
    }
    if (botsEnabled && botOfHomeWorkspace(bots.list(), conversation.location?.workspaceId) !== null) {
      return true
    }
  }
  const { db, failed } = tryReadOrchestrationDb(runtime)
  if (failed) {
    return true
  }
  if (isGroupMemberInDb(db, trimmed)) {
    return true
  }
  return isStructuredWorkerSession(trimmed, db)
}

/** Rejects workspace tokens claiming bot-only methods, restricted sessions, or worker/bot declared callers. */
export function workspaceOrchestrationImpersonationReason(
  runtime: WorkspaceSessionGuardRuntime,
  input: {
    isSessionOnlyMethod: boolean
    agentSessionId: unknown
    params: unknown
    callerField: string | undefined
  }
): string | null {
  if (input.isSessionOnlyMethod) {
    return 'Workspace CLI sessions cannot act as a bot or automation session caller. No effects were applied.'
  }
  if (input.agentSessionId !== undefined) {
    if (
      typeof input.agentSessionId !== 'string' ||
      isRestrictedNonWorkspaceSession(runtime, input.agentSessionId)
    ) {
      return 'Workspace CLI sessions cannot impersonate an employee, group member, or structured worker session. No effects were applied.'
    }
    return null
  }
  if (
    input.callerField &&
    input.params &&
    typeof input.params === 'object' &&
    !Array.isArray(input.params)
  ) {
    const declared = Object.entries(input.params).find(([key]) => key === input.callerField)?.[1]
    if (typeof declared === 'string' && declared.trim().length > 0) {
      return 'Workspace CLI sessions cannot declare another party or worker handle without their own verified session ID. No effects were applied.'
    }
  }
  return null
}
