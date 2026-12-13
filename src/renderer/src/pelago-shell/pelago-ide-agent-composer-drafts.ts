// Bounded in-memory composer drafts for Coding IDE right-sidebar agent panel.
import { useCallback, useSyncExternalStore } from 'react'
import type { TuiAgent } from '../../../shared/agent-launch/catalog/tui-agent'
import type { ExecutionHostId } from '../../../shared/execution-host/execution-host'
import { pelagoIdeAgentWorkspaceKey } from './pelago-ide-agent-session-storage'

export type PelagoIdeAgentComposerDraft = {
  draft: string
  selectedAgent?: TuiAgent
  agentMode?: 'agent' | 'plan' | 'ask'
}

const MAX_COMPOSER_DRAFTS = 64
const EMPTY_COMPOSER_DRAFT: PelagoIdeAgentComposerDraft = Object.freeze({ draft: '' })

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

export function clearPelagoIdeAgentComposerDrafts(): void {
  composerDraftByWorkspaceKey.clear()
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
