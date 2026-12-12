// Leaf registry of Coding IDE right-sidebar agent sessions, composer drafts, & tab ownership for NativeChatView.
import { useCallback, useSyncExternalStore } from 'react'
import type { TuiAgent } from '../../../shared/agent-launch/catalog/tui-agent'
import type { ExecutionHostId } from '../../../shared/execution-host/execution-host'

export type PelagoIdeAgentSessionRecord = {
  sessionId: string
  tabId: string
  agent: TuiAgent
  title: string
  hostId: ExecutionHostId
  worktreeId: string
}

export type PelagoIdeAgentComposerDraft = {
  draft: string
  selectedAgent?: TuiAgent
  agentMode?: 'agent' | 'plan' | 'ask'
}

const MAX_COMPOSER_DRAFTS = 64
const EMPTY_COMPOSER_DRAFT: PelagoIdeAgentComposerDraft = Object.freeze({ draft: '' })

const sessionByWorkspaceKey = new Map<string, PelagoIdeAgentSessionRecord>()
const worktreeIdByTabId = new Map<string, string>()
const composerDraftByWorkspaceKey = new Map<string, PelagoIdeAgentComposerDraft>()
const draftListeners = new Set<() => void>()

function notifyDraftListeners(): void {
  for (const listener of draftListeners) {
    listener()
  }
}

export function subscribePelagoIdeComposerDrafts(listener: () => void): () => void {
  draftListeners.add(listener)
  return () => {
    draftListeners.delete(listener)
  }
}

export function pelagoIdeAgentWorkspaceKey(hostId: ExecutionHostId, worktreeId: string): string {
  return `${hostId}:${worktreeId}`
}

export function getPelagoIdeAgentComposerDraft(
  hostId: ExecutionHostId,
  worktreeId: string | null
): PelagoIdeAgentComposerDraft {
  if (!worktreeId) {
    return EMPTY_COMPOSER_DRAFT
  }
  return (
    composerDraftByWorkspaceKey.get(pelagoIdeAgentWorkspaceKey(hostId, worktreeId)) ??
    EMPTY_COMPOSER_DRAFT
  )
}

export function updatePelagoIdeAgentComposerDraft(
  hostId: ExecutionHostId,
  worktreeId: string | null,
  patch: Partial<PelagoIdeAgentComposerDraft>
): void {
  if (!worktreeId) {
    return
  }
  const key = pelagoIdeAgentWorkspaceKey(hostId, worktreeId)
  const prev = composerDraftByWorkspaceKey.get(key) ?? EMPTY_COMPOSER_DRAFT
  const next: PelagoIdeAgentComposerDraft = { ...prev, ...patch }
  composerDraftByWorkspaceKey.delete(key)
  if (composerDraftByWorkspaceKey.size >= MAX_COMPOSER_DRAFTS) {
    const oldest = composerDraftByWorkspaceKey.keys().next().value
    if (oldest !== undefined) {
      composerDraftByWorkspaceKey.delete(oldest)
    }
  }
  composerDraftByWorkspaceKey.set(key, next)
  notifyDraftListeners()
}

export function usePelagoIdeAgentComposerDraft(
  hostId: ExecutionHostId,
  worktreeId: string | null,
  availableAgents: readonly TuiAgent[]
): {
  draft: string
  effectiveAgent: TuiAgent
  agentMode: 'agent' | 'plan' | 'ask'
  setDraft: (next: string) => void
  setSelectedAgent: (next: TuiAgent) => void
  setAgentMode: (next: 'agent' | 'plan' | 'ask') => void
} {
  const persisted = useSyncExternalStore(
    subscribePelagoIdeComposerDrafts,
    () => getPelagoIdeAgentComposerDraft(hostId, worktreeId),
    () => getPelagoIdeAgentComposerDraft(hostId, worktreeId)
  )
  const effectiveAgent =
    persisted.selectedAgent && availableAgents.includes(persisted.selectedAgent)
      ? persisted.selectedAgent
      : (availableAgents[0] ?? 'pelago-direct')
  const setDraft = useCallback(
    (next: string) => updatePelagoIdeAgentComposerDraft(hostId, worktreeId, { draft: next }),
    [hostId, worktreeId]
  )
  const setSelectedAgent = useCallback(
    (next: TuiAgent) =>
      updatePelagoIdeAgentComposerDraft(hostId, worktreeId, { selectedAgent: next }),
    [hostId, worktreeId]
  )
  const setAgentMode = useCallback(
    (next: 'agent' | 'plan' | 'ask') =>
      updatePelagoIdeAgentComposerDraft(hostId, worktreeId, { agentMode: next }),
    [hostId, worktreeId]
  )
  return {
    draft: persisted.draft,
    effectiveAgent,
    agentMode: persisted.agentMode ?? 'agent',
    setDraft,
    setSelectedAgent,
    setAgentMode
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
  sessionByWorkspaceKey.set(key, record)
  worktreeIdByTabId.set(record.tabId, record.worktreeId)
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
  }
  return prev
}

export function findPelagoIdeAgentTabOwnerWorktreeId(tabId: string): string | null {
  return worktreeIdByTabId.get(tabId) ?? null
}

export function isPelagoIdeAgentTabLive(tabId: string): boolean {
  return worktreeIdByTabId.has(tabId)
}
