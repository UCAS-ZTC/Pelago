// Leaf registry of Coding IDE right-sidebar agent sessions & scoped tab ownership for NativeChatView.
import { useSyncExternalStore } from 'react'
import { ALL_TUI_AGENTS } from '../../../shared/agent-launch/catalog/tui-agent-display-names'
import type { ExecutionHostId } from '../../../shared/execution-host/execution-host'
import { clearPelagoIdeAgentComposerDrafts } from './pelago-ide-agent-composer-drafts'
import {
  hydratePersistedIdeSessions,
  MAX_ACTIVE_IDE_SESSIONS,
  MAX_OWNED_IDE_SESSION_KEYS,
  pelagoIdeAgentWorkspaceKey,
  pelagoIdeOwnedSessionScopeKey,
  persistActiveIdeSessions,
  persistOwnedIdeSessionKeys,
  type PelagoIdeAgentSessionRecord
} from './pelago-ide-agent-session-storage'

export {
  getPelagoIdeAgentComposerDraft,
  subscribePelagoIdeComposerDrafts,
  updatePelagoIdeAgentComposerDraft,
  usePelagoIdeAgentComposerDraft,
  type PelagoIdeAgentComposerDraft
} from './pelago-ide-agent-composer-drafts'
export { pelagoIdeAgentWorkspaceKey, type PelagoIdeAgentSessionRecord }

const sessionByWorkspaceKey = new Map<string, PelagoIdeAgentSessionRecord>()
const worktreeIdByTabId = new Map<string, string>()
const ownedSessionKeys = new Set<string>()
const sessionListeners = new Set<() => void>()
let pendingDeferredSessionNotify = false

const IDE_SESSION_TITLE_PREFIX_RE =
  /^(?:\[(?:Active file:(?:[^[\]\r\n]|\[(?:[^[\]\r\n]|\[[^[\]\r\n]*\])*\])*|Ask mode[^\]\r\n]*)\]\s*)+/i

/** Strips leading IDE context prefixes (`[Active file: ...]`, `[Ask mode ...]`) from derived session titles. */
export function sanitizePelagoIdeSessionTitle(raw: string | undefined): string {
  if (!raw) {
    return ''
  }
  return raw.trim().replace(IDE_SESSION_TITLE_PREFIX_RE, '').trim()
}

hydratePersistedIdeSessions(sessionByWorkspaceKey, worktreeIdByTabId, ownedSessionKeys)
for (const [wsKey, record] of sessionByWorkspaceKey) {
  const cleaned = sanitizePelagoIdeSessionTitle(record.title)
  if (cleaned && cleaned !== record.title) {
    sessionByWorkspaceKey.set(wsKey, { ...record, title: cleaned })
  }
}

function rememberOwnedSessionKey(
  hostId: ExecutionHostId,
  worktreeId: string,
  sessionId: string
): boolean {
  if (!hostId || !worktreeId || !sessionId) {
    return false
  }
  const key = pelagoIdeOwnedSessionScopeKey(hostId, worktreeId, sessionId)
  const existed = ownedSessionKeys.has(key)
  if (existed) {
    ownedSessionKeys.delete(key)
  }
  ownedSessionKeys.add(key)
  while (ownedSessionKeys.size > MAX_OWNED_IDE_SESSION_KEYS) {
    const oldest = ownedSessionKeys.values().next().value
    if (oldest === undefined) {
      break
    }
    ownedSessionKeys.delete(oldest)
  }
  if (!existed) {
    persistOwnedIdeSessionKeys(ownedSessionKeys)
  }
  return !existed
}

function notifySessionListeners(): void {
  for (const listener of sessionListeners) {
    listener()
  }
}

function scheduleDeferredSessionNotify(): void {
  if (pendingDeferredSessionNotify) {
    return
  }
  pendingDeferredSessionNotify = true
  queueMicrotask(() => {
    pendingDeferredSessionNotify = false
    notifySessionListeners()
  })
}

export function subscribePelagoIdeAgentSessions(listener: () => void): () => void {
  sessionListeners.add(listener)
  return () => {
    sessionListeners.delete(listener)
  }
}

export function usePelagoIdeAgentSession(
  hostId: ExecutionHostId,
  worktreeId: string | null
): PelagoIdeAgentSessionRecord | null {
  return useSyncExternalStore(
    subscribePelagoIdeAgentSessions,
    () => (worktreeId ? getPelagoIdeAgentSession(hostId, worktreeId) : null),
    () => (worktreeId ? getPelagoIdeAgentSession(hostId, worktreeId) : null)
  )
}

/** Claim scoped `(hostId, worktreeId, sessionId)` BEFORE invoking `agentSession.create`. */
export function claimPelagoIdeAgentSession(
  hostId: ExecutionHostId,
  worktreeId: string,
  sessionId: string
): void {
  rememberOwnedSessionKey(hostId, worktreeId, sessionId)
}

/** Release a pre-create claim ONLY when creation failed and no active sidebar record owns it. */
export function releasePelagoIdeAgentSessionClaim(
  hostId: ExecutionHostId,
  worktreeId: string,
  sessionId: string
): void {
  const active = sessionByWorkspaceKey.get(pelagoIdeAgentWorkspaceKey(hostId, worktreeId))
  if (active && active.sessionId === sessionId) {
    return
  }
  if (ownedSessionKeys.delete(pelagoIdeOwnedSessionScopeKey(hostId, worktreeId, sessionId))) {
    persistOwnedIdeSessionKeys(ownedSessionKeys)
  }
}

export function isPelagoIdeOwnedAgentSession(
  hostId: ExecutionHostId,
  worktreeId: string,
  sessionId: string,
  replacesSessionId?: string
): boolean {
  return (
    ownedSessionKeys.has(pelagoIdeOwnedSessionScopeKey(hostId, worktreeId, sessionId)) ||
    (replacesSessionId !== undefined &&
      ownedSessionKeys.has(pelagoIdeOwnedSessionScopeKey(hostId, worktreeId, replacesSessionId)))
  )
}

/** Adopts same-host, same-worktree replacement sessions and defers React notifications out of store reducers. */
export function syncPelagoIdeOwnedSessionsFromSnapshot(
  hostId: ExecutionHostId,
  worktreeId: string,
  tabs: readonly {
    type: string
    sessionId?: string
    replacesSessionId?: string
    agent?: string
    title?: string
  }[]
): void {
  const wsKey = pelagoIdeAgentWorkspaceKey(hostId, worktreeId)
  const record = sessionByWorkspaceKey.get(wsKey)
  let changed = false
  for (const tab of tabs) {
    if (tab.type !== 'agent-session' || !tab.sessionId) {
      continue
    }
    const replacedId = tab.replacesSessionId
    const ownsReplaced =
      replacedId !== undefined &&
      ownedSessionKeys.has(pelagoIdeOwnedSessionScopeKey(hostId, worktreeId, replacedId))
    if (ownsReplaced) {
      rememberOwnedSessionKey(hostId, worktreeId, tab.sessionId)
    }
    if (!ownedSessionKeys.has(pelagoIdeOwnedSessionScopeKey(hostId, worktreeId, tab.sessionId))) {
      continue
    }
    if (!record || (record.sessionId !== tab.sessionId && record.sessionId !== replacedId)) {
      continue
    }
    const matchedAgent = tab.agent
      ? ALL_TUI_AGENTS.find((candidate) => candidate === tab.agent)
      : undefined
    const nextAgent = matchedAgent ?? record.agent
    const sanitizedTitle = sanitizePelagoIdeSessionTitle(tab.title)
    const fallbackTitle = sanitizePelagoIdeSessionTitle(record.title) || record.title
    const nextTitle = sanitizedTitle || fallbackTitle
    if (
      record.sessionId !== tab.sessionId ||
      record.agent !== nextAgent ||
      record.title !== nextTitle
    ) {
      sessionByWorkspaceKey.set(wsKey, {
        ...record,
        sessionId: tab.sessionId,
        agent: nextAgent,
        title: nextTitle
      })
      changed = true
    }
  }
  if (changed) {
    persistActiveIdeSessions(sessionByWorkspaceKey)
    scheduleDeferredSessionNotify()
  }
}

export function getPelagoIdeAgentSession(
  hostId: ExecutionHostId,
  worktreeId: string
): PelagoIdeAgentSessionRecord | null {
  return sessionByWorkspaceKey.get(pelagoIdeAgentWorkspaceKey(hostId, worktreeId)) ?? null
}

export function setPelagoIdeAgentSession(record: PelagoIdeAgentSessionRecord): void {
  const key = pelagoIdeAgentWorkspaceKey(record.hostId, record.worktreeId)
  const prev = sessionByWorkspaceKey.get(key)
  if (prev && prev.tabId !== record.tabId) {
    worktreeIdByTabId.delete(prev.tabId)
  }
  sessionByWorkspaceKey.delete(key)
  while (sessionByWorkspaceKey.size >= MAX_ACTIVE_IDE_SESSIONS) {
    const oldest = sessionByWorkspaceKey.entries().next().value
    if (!oldest) {
      break
    }
    sessionByWorkspaceKey.delete(oldest[0])
    worktreeIdByTabId.delete(oldest[1].tabId)
  }
  const cleanedTitle = sanitizePelagoIdeSessionTitle(record.title) || record.title.trim()
  const normalizedRecord =
    cleanedTitle === record.title ? record : { ...record, title: cleanedTitle }
  sessionByWorkspaceKey.set(key, normalizedRecord)
  worktreeIdByTabId.set(normalizedRecord.tabId, normalizedRecord.worktreeId)
  rememberOwnedSessionKey(
    normalizedRecord.hostId,
    normalizedRecord.worktreeId,
    normalizedRecord.sessionId
  )
  persistActiveIdeSessions(sessionByWorkspaceKey)
  notifySessionListeners()
}

export function deletePelagoIdeAgentSession(
  hostId: ExecutionHostId,
  worktreeId: string
): PelagoIdeAgentSessionRecord | null {
  const key = pelagoIdeAgentWorkspaceKey(hostId, worktreeId)
  const prev = sessionByWorkspaceKey.get(key) ?? null
  if (prev) {
    sessionByWorkspaceKey.delete(key)
    worktreeIdByTabId.delete(prev.tabId)
    persistActiveIdeSessions(sessionByWorkspaceKey)
    notifySessionListeners()
  }
  return prev
}

export function findPelagoIdeAgentTabOwnerWorktreeId(tabId: string): string | null {
  return worktreeIdByTabId.get(tabId) ?? null
}

export function isPelagoIdeAgentTabLive(tabId: string): boolean {
  return worktreeIdByTabId.has(tabId)
}

export function resetPelagoIdeAgentSessionRegistryForTest(): void {
  sessionByWorkspaceKey.clear()
  worktreeIdByTabId.clear()
  ownedSessionKeys.clear()
  pendingDeferredSessionNotify = false
  clearPelagoIdeAgentComposerDrafts()
  persistOwnedIdeSessionKeys(ownedSessionKeys)
  persistActiveIdeSessions(sessionByWorkspaceKey)
  notifySessionListeners()
}
