// Registry of Coding IDE right-sidebar multi-thread agent sessions & scoped tab ownership for NativeChatView.
import { useSyncExternalStore } from 'react'
import type { ExecutionHostId } from '../../../shared/execution-host/execution-host'
import { clearPelagoIdeAgentComposerDrafts } from './pelago-ide-agent-composer-drafts'
import {
  hydratePersistedIdeThreads,
  MAX_OWNED_IDE_SESSION_KEYS,
  MAX_THREADS_PER_WORKSPACE,
  pelagoIdeAgentWorkspaceKey,
  pelagoIdeOwnedSessionScopeKey,
  persistIdeThreads,
  persistOwnedIdeSessionKeys,
  sanitizePelagoIdeSessionTitle,
  threadToSessionRecord,
  type PelagoIdeAgentSessionRecord,
  type PelagoIdeAgentThreadRecord,
  type PelagoIdeExecutionTarget
} from './pelago-ide-agent-session-storage'
import {
  adoptSnapshotTabsIntoWorkspaceThreads,
  buildNewThreadRecord,
  buildReplacementEmptyThread,
  upsertThreadFromSessionRecord,
  type SnapshotTabCandidate
} from './pelago-ide-thread-ops'

export {
  getPelagoIdeAgentComposerDraft,
  subscribePelagoIdeComposerDrafts,
  updatePelagoIdeAgentComposerDraft,
  usePelagoIdeAgentComposerDraft,
  type PelagoIdeAgentComposerDraft
} from './pelago-ide-agent-composer-drafts'
export {
  pelagoIdeAgentWorkspaceKey,
  sanitizePelagoIdeSessionTitle,
  type PelagoIdeAgentSessionRecord,
  type PelagoIdeAgentThreadRecord,
  type PelagoIdeExecutionTarget
}

const EMPTY_THREADS: readonly PelagoIdeAgentThreadRecord[] = []
const threadsByWorkspaceKey = new Map<string, PelagoIdeAgentThreadRecord[]>()
const activeThreadIdByWorkspaceKey = new Map<string, string>()
const sessionCacheByWorkspaceKey = new Map<string, PelagoIdeAgentSessionRecord | null>()
const worktreeIdByTabId = new Map<string, string>()
const ownedSessionKeys = new Set<string>()
const sessionListeners = new Set<() => void>()
let pendingDeferredSessionNotify = false

function rebuildWorkspaceSessionCache(wsKey: string): void {
  const list = threadsByWorkspaceKey.get(wsKey)
  if (!list || list.length === 0) {
    activeThreadIdByWorkspaceKey.delete(wsKey)
    sessionCacheByWorkspaceKey.set(wsKey, null)
    return
  }
  const activeId = activeThreadIdByWorkspaceKey.get(wsKey)
  const active = (activeId ? list.find((item) => item.threadId === activeId) : undefined) ?? list[0]
  if (active && active.threadId !== activeId) { activeThreadIdByWorkspaceKey.set(wsKey, active.threadId) }
  sessionCacheByWorkspaceKey.set(wsKey, threadToSessionRecord(active))
}

hydratePersistedIdeThreads(threadsByWorkspaceKey, activeThreadIdByWorkspaceKey, worktreeIdByTabId, ownedSessionKeys)
for (const wsKey of threadsByWorkspaceKey.keys()) { rebuildWorkspaceSessionCache(wsKey) }

function rememberOwnedSessionKey(hostId: ExecutionHostId, worktreeId: string, sessionId: string): boolean {
  if (!hostId || !worktreeId || !sessionId) { return false }
  const key = pelagoIdeOwnedSessionScopeKey(hostId, worktreeId, sessionId)
  const existed = ownedSessionKeys.has(key)
  if (existed) { ownedSessionKeys.delete(key) }
  ownedSessionKeys.add(key)
  while (ownedSessionKeys.size > MAX_OWNED_IDE_SESSION_KEYS) {
    const oldest = ownedSessionKeys.values().next().value
    if (oldest === undefined) { break }
    ownedSessionKeys.delete(oldest)
  }
  if (!existed) { persistOwnedIdeSessionKeys(ownedSessionKeys) }
  return !existed
}

function notifySessionListeners(): void {
  for (const listener of sessionListeners) { listener() }
}

function scheduleDeferredSessionNotify(): void {
  if (pendingDeferredSessionNotify) { return }
  pendingDeferredSessionNotify = true
  queueMicrotask(() => { pendingDeferredSessionNotify = false; notifySessionListeners() })
}

export function subscribePelagoIdeAgentSessions(listener: () => void): () => void {
  sessionListeners.add(listener)
  return () => { sessionListeners.delete(listener) }
}

export function getPelagoIdeAgentThreads(hostId: ExecutionHostId, worktreeId: string): readonly PelagoIdeAgentThreadRecord[] {
  return threadsByWorkspaceKey.get(pelagoIdeAgentWorkspaceKey(hostId, worktreeId)) ?? EMPTY_THREADS
}

export function getPelagoIdeActiveThread(hostId: ExecutionHostId, worktreeId: string): PelagoIdeAgentThreadRecord | null {
  const wsKey = pelagoIdeAgentWorkspaceKey(hostId, worktreeId)
  const list = threadsByWorkspaceKey.get(wsKey)
  if (!list || list.length === 0) { return null }
  const activeId = activeThreadIdByWorkspaceKey.get(wsKey)
  return (activeId ? list.find((item) => item.threadId === activeId) : undefined) ?? list[0] ?? null
}

export function getPelagoIdeAgentSession(hostId: ExecutionHostId, worktreeId: string): PelagoIdeAgentSessionRecord | null {
  return sessionCacheByWorkspaceKey.get(pelagoIdeAgentWorkspaceKey(hostId, worktreeId)) ?? null
}

export function usePelagoIdeAgentThreads(hostId: ExecutionHostId, worktreeId: string | null): readonly PelagoIdeAgentThreadRecord[] {
  return useSyncExternalStore(
    subscribePelagoIdeAgentSessions,
    () => (worktreeId ? getPelagoIdeAgentThreads(hostId, worktreeId) : EMPTY_THREADS),
    () => (worktreeId ? getPelagoIdeAgentThreads(hostId, worktreeId) : EMPTY_THREADS)
  )
}

export function usePelagoIdeActiveThread(hostId: ExecutionHostId, worktreeId: string | null): PelagoIdeAgentThreadRecord | null {
  return useSyncExternalStore(
    subscribePelagoIdeAgentSessions,
    () => (worktreeId ? getPelagoIdeActiveThread(hostId, worktreeId) : null),
    () => (worktreeId ? getPelagoIdeActiveThread(hostId, worktreeId) : null)
  )
}

export function usePelagoIdeAgentSession(hostId: ExecutionHostId, worktreeId: string | null): PelagoIdeAgentSessionRecord | null {
  return useSyncExternalStore(
    subscribePelagoIdeAgentSessions,
    () => (worktreeId ? getPelagoIdeAgentSession(hostId, worktreeId) : null),
    () => (worktreeId ? getPelagoIdeAgentSession(hostId, worktreeId) : null)
  )
}

function commitWorkspaceThreads(wsKey: string, nextThreads: PelagoIdeAgentThreadRecord[], nextActiveThreadId: string | null): void {
  if (nextThreads.length === 0) {
    threadsByWorkspaceKey.delete(wsKey)
    activeThreadIdByWorkspaceKey.delete(wsKey)
  } else {
    threadsByWorkspaceKey.set(wsKey, nextThreads.slice(0, MAX_THREADS_PER_WORKSPACE))
    if (nextActiveThreadId) { activeThreadIdByWorkspaceKey.set(wsKey, nextActiveThreadId) }
  }
  rebuildWorkspaceSessionCache(wsKey)
  persistIdeThreads(threadsByWorkspaceKey, activeThreadIdByWorkspaceKey)
  notifySessionListeners()
}

export function createPelagoIdeAgentThread(
  hostId: ExecutionHostId,
  worktreeId: string,
  init?: Parameters<typeof buildNewThreadRecord>[2]
): PelagoIdeAgentThreadRecord {
  const wsKey = pelagoIdeAgentWorkspaceKey(hostId, worktreeId)
  const existing = threadsByWorkspaceKey.get(wsKey) ?? []
  const active = getPelagoIdeActiveThread(hostId, worktreeId)
  if (active && active.sessionId === null && !active.targetWorktreeId) { return active }
  const reusable = existing.find((item) => item.sessionId === null && !item.targetWorktreeId)
  if (reusable) {
    commitWorkspaceThreads(wsKey, [...existing], reusable.threadId)
    return reusable
  }
  const nextThread = buildNewThreadRecord(hostId, worktreeId, init)
  for (const dropped of existing.slice(MAX_THREADS_PER_WORKSPACE - 1)) { worktreeIdByTabId.delete(dropped.tabId) }
  commitWorkspaceThreads(wsKey, [nextThread, ...existing].slice(0, MAX_THREADS_PER_WORKSPACE), nextThread.threadId)
  return nextThread
}

export function selectPelagoIdeAgentThread(hostId: ExecutionHostId, worktreeId: string, threadId: string): PelagoIdeAgentThreadRecord | null {
  const wsKey = pelagoIdeAgentWorkspaceKey(hostId, worktreeId)
  const list = threadsByWorkspaceKey.get(wsKey) ?? []
  const target = list.find((item) => item.threadId === threadId) ?? null
  if (!target) { return null }
  commitWorkspaceThreads(wsKey, list, target.threadId)
  return target
}

export function updatePelagoIdeAgentThread(
  hostId: ExecutionHostId,
  worktreeId: string,
  threadId: string,
  patch: Partial<PelagoIdeAgentThreadRecord>
): PelagoIdeAgentThreadRecord | null {
  const wsKey = pelagoIdeAgentWorkspaceKey(hostId, worktreeId)
  const list = threadsByWorkspaceKey.get(wsKey) ?? []
  let updated: PelagoIdeAgentThreadRecord | null = null
  const nextList = list.map((item) => {
    if (item.threadId !== threadId) { return item }
    updated = { ...item, ...patch, updatedAt: Date.now() }
    return updated
  })
  if (!updated) { return null }
  const resolved = updated as PelagoIdeAgentThreadRecord
  if (resolved.sessionId) { worktreeIdByTabId.set(resolved.tabId, resolved.targetWorktreeId ?? resolved.worktreeId) }
  commitWorkspaceThreads(wsKey, nextList, activeThreadIdByWorkspaceKey.get(wsKey) ?? resolved.threadId)
  return resolved
}

export function renamePelagoIdeAgentThread(hostId: ExecutionHostId, worktreeId: string, threadId: string, title: string): void {
  const clean = sanitizePelagoIdeSessionTitle(title) || title.trim()
  if (clean) { updatePelagoIdeAgentThread(hostId, worktreeId, threadId, { title: clean.slice(0, 64) }) }
}

export function deletePelagoIdeAgentThread(hostId: ExecutionHostId, worktreeId: string, threadId: string): PelagoIdeAgentThreadRecord | null {
  const wsKey = pelagoIdeAgentWorkspaceKey(hostId, worktreeId)
  const list = threadsByWorkspaceKey.get(wsKey) ?? []
  const removed = list.find((item) => item.threadId === threadId) ?? null
  if (!removed) { return null }
  worktreeIdByTabId.delete(removed.tabId)
  const remaining = list.filter((item) => item.threadId !== threadId)
  const prevActive = activeThreadIdByWorkspaceKey.get(wsKey)
  const nextActive = prevActive === threadId ? (remaining[0]?.threadId ?? null) : (prevActive ?? remaining[0]?.threadId ?? null)
  commitWorkspaceThreads(wsKey, remaining, nextActive)
  return removed
}

export function claimPelagoIdeAgentSession(hostId: ExecutionHostId, worktreeId: string, sessionId: string, targetWorktreeId?: string): void {
  rememberOwnedSessionKey(hostId, worktreeId, sessionId)
  if (targetWorktreeId && targetWorktreeId !== worktreeId) { rememberOwnedSessionKey(hostId, targetWorktreeId, sessionId) }
}

export function releasePelagoIdeAgentSessionClaim(hostId: ExecutionHostId, worktreeId: string, sessionId: string, targetWorktreeId?: string): void {
  const threads = threadsByWorkspaceKey.get(pelagoIdeAgentWorkspaceKey(hostId, worktreeId)) ?? []
  if (threads.some((item) => item.sessionId === sessionId)) { return }
  let changed = ownedSessionKeys.delete(pelagoIdeOwnedSessionScopeKey(hostId, worktreeId, sessionId))
  if (targetWorktreeId && targetWorktreeId !== worktreeId) {
    changed = ownedSessionKeys.delete(pelagoIdeOwnedSessionScopeKey(hostId, targetWorktreeId, sessionId)) || changed
  }
  if (changed) { persistOwnedIdeSessionKeys(ownedSessionKeys) }
}

export function isPelagoIdeOwnedAgentSession(hostId: ExecutionHostId, worktreeId: string, sessionId: string, replacesSessionId?: string): boolean {
  return (
    ownedSessionKeys.has(pelagoIdeOwnedSessionScopeKey(hostId, worktreeId, sessionId)) ||
    (replacesSessionId !== undefined && ownedSessionKeys.has(pelagoIdeOwnedSessionScopeKey(hostId, worktreeId, replacesSessionId)))
  )
}

export function syncPelagoIdeOwnedSessionsFromSnapshot(hostId: ExecutionHostId, worktreeId: string, tabs: readonly SnapshotTabCandidate[]): void {
  const changed = adoptSnapshotTabsIntoWorkspaceThreads({
    threadsByWorkspaceKey,
    ownedSessionKeys,
    hostId,
    worktreeId,
    tabs,
    rememberOwned: (h, w, s) => { rememberOwnedSessionKey(h, w, s) },
    onWorkspaceChanged: rebuildWorkspaceSessionCache
  })
  if (changed) {
    persistIdeThreads(threadsByWorkspaceKey, activeThreadIdByWorkspaceKey)
    scheduleDeferredSessionNotify()
  }
}

export function setPelagoIdeAgentSession(record: PelagoIdeAgentSessionRecord): void {
  const wsKey = pelagoIdeAgentWorkspaceKey(record.hostId, record.worktreeId)
  const existing = threadsByWorkspaceKey.get(wsKey) ?? []
  const { nextThread, replacedTabId, nextList } = upsertThreadFromSessionRecord(existing, activeThreadIdByWorkspaceKey.get(wsKey), record)
  if (replacedTabId) { worktreeIdByTabId.delete(replacedTabId) }
  worktreeIdByTabId.set(nextThread.tabId, nextThread.targetWorktreeId ?? nextThread.worktreeId)
  claimPelagoIdeAgentSession(record.hostId, record.worktreeId, record.sessionId, record.targetWorktreeId)
  commitWorkspaceThreads(wsKey, nextList, nextThread.threadId)
}

export function deletePelagoIdeAgentSession(hostId: ExecutionHostId, worktreeId: string): PelagoIdeAgentSessionRecord | null {
  const active = getPelagoIdeActiveThread(hostId, worktreeId)
  if (!active || !active.sessionId) { return null }
  const prevSession = threadToSessionRecord(active)
  const wsKey = pelagoIdeAgentWorkspaceKey(hostId, worktreeId)
  const remaining = (threadsByWorkspaceKey.get(wsKey) ?? []).filter((item) => item.threadId !== active.threadId)
  worktreeIdByTabId.delete(active.tabId)
  if (remaining.length === 0) {
    commitWorkspaceThreads(wsKey, [], null)
  } else {
    const emptyThread = buildReplacementEmptyThread(active)
    commitWorkspaceThreads(wsKey, [emptyThread, ...remaining], emptyThread.threadId)
  }
  return prevSession
}

export const findPelagoIdeAgentTabOwnerWorktreeId = (tabId: string): string | null => worktreeIdByTabId.get(tabId) ?? null
export const isPelagoIdeAgentTabLive = (tabId: string): boolean => worktreeIdByTabId.has(tabId)

export function resetPelagoIdeAgentSessionRegistryForTest(): void {
  threadsByWorkspaceKey.clear()
  activeThreadIdByWorkspaceKey.clear()
  sessionCacheByWorkspaceKey.clear()
  worktreeIdByTabId.clear()
  ownedSessionKeys.clear()
  pendingDeferredSessionNotify = false
  clearPelagoIdeAgentComposerDrafts()
  persistOwnedIdeSessionKeys(ownedSessionKeys)
  persistIdeThreads(threadsByWorkspaceKey, activeThreadIdByWorkspaceKey)
  notifySessionListeners()
}
