// Bounded in-memory + localStorage persisted composer drafts for Coding IDE right-sidebar agent panel.
import { useCallback, useSyncExternalStore } from 'react'
import type { TuiAgent } from '../../../shared/agent-launch/catalog/tui-agent'
import { ALL_TUI_AGENTS } from '../../../shared/agent-launch/catalog/tui-agent-display-names'
import type { ExecutionHostId } from '../../../shared/execution-host/execution-host'
import { pelagoIdeAgentWorkspaceKey } from './pelago-ide-agent-session-storage'

export type PelagoIdeAgentComposerDraft = {
  draft: string
  selectedAgent?: TuiAgent
  agentMode?: 'agent' | 'plan' | 'ask'
  personaBotId?: string | null
}

const MAX_COMPOSER_DRAFTS = 64
const MAX_STORAGE_BYTES = 64_000
const MAX_DRAFT_CHARS = 16_000
const COMPOSER_DRAFTS_STORAGE_KEY = 'pelago.ide.composerDrafts.v1'
const EMPTY_COMPOSER_DRAFT: PelagoIdeAgentComposerDraft = Object.freeze({ draft: '' })

const composerDraftByWorkspaceKey = new Map<string, PelagoIdeAgentComposerDraft>()
const activeDraftThreadIdByWorkspaceKey = new Map<string, string | null>()
const draftListeners = new Set<() => void>()

function draftStorageKey(
  hostId: ExecutionHostId,
  worktreeId: string,
  threadId?: string | null
): string {
  const wsKey = pelagoIdeAgentWorkspaceKey(hostId, worktreeId)
  const trimmedThreadId = typeof threadId === 'string' ? threadId.trim() : ''
  return trimmedThreadId ? `${wsKey}::thread::${trimmedThreadId}` : wsKey
}

export function setPelagoIdeActiveDraftThreadId(
  hostId: ExecutionHostId,
  worktreeId: string | null,
  threadId: string | null
): void {
  if (!worktreeId) {
    return
  }
  const wsKey = pelagoIdeAgentWorkspaceKey(hostId, worktreeId)
  if (threadId) {
    activeDraftThreadIdByWorkspaceKey.set(wsKey, threadId)
  } else {
    activeDraftThreadIdByWorkspaceKey.delete(wsKey)
  }
}

function isValidMode(value: unknown): value is 'agent' | 'plan' | 'ask' {
  return value === 'agent' || value === 'plan' || value === 'ask'
}

function persistDraftsToStorage(): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return
    }
    const entries = [...composerDraftByWorkspaceKey.entries()].slice(-MAX_COMPOSER_DRAFTS)
    let serialized = entries.length > 0 ? JSON.stringify(entries) : ''
    while (entries.length > 0 && serialized.length > MAX_STORAGE_BYTES) {
      if (entries.length === 1) {
        // Single heavily escaped entry exceeds byte cap; skip persisting without wiping the active in-memory draft.
        entries.shift()
        serialized = ''
        break
      }
      const evicted = entries.shift()
      if (evicted) {
        composerDraftByWorkspaceKey.delete(evicted[0])
      }
      serialized = JSON.stringify(entries)
    }
    if (entries.length === 0) {
      window.localStorage.removeItem(COMPOSER_DRAFTS_STORAGE_KEY)
      return
    }
    window.localStorage.setItem(COMPOSER_DRAFTS_STORAGE_KEY, serialized)
  } catch {
    // Ignore storage quota or private-mode denials.
  }
}

export function hydratePelagoIdeAgentComposerDraftsFromStorage(): void {
  composerDraftByWorkspaceKey.clear()
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return
    }
    const raw = window.localStorage.getItem(COMPOSER_DRAFTS_STORAGE_KEY)
    if (!raw || raw.length > MAX_STORAGE_BYTES) {
      return
    }
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) {
      return
    }
    for (const pair of parsed.slice(-MAX_COMPOSER_DRAFTS)) {
      if (!Array.isArray(pair) || pair.length !== 2) {
        continue
      }
      const [key, value] = pair
      if (typeof key !== 'string' || !key || key.length > 512) {
        continue
      }
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        continue
      }
      const rec = value as Record<string, unknown>
      const draftText =
        typeof rec.draft === 'string' ? rec.draft.slice(0, MAX_DRAFT_CHARS) : ''
      const selectedAgent =
        typeof rec.selectedAgent === 'string'
          ? ALL_TUI_AGENTS.find((candidate) => candidate === rec.selectedAgent)
          : undefined
      const agentMode = isValidMode(rec.agentMode) ? rec.agentMode : undefined
      const personaBotId =
        typeof rec.personaBotId === 'string' &&
        rec.personaBotId.trim().length > 0 &&
        rec.personaBotId.trim().length <= 256
          ? rec.personaBotId.trim()
          : rec.personaBotId === null
            ? null
            : undefined
      composerDraftByWorkspaceKey.set(key, {
        draft: draftText,
        ...(selectedAgent ? { selectedAgent } : {}),
        ...(agentMode ? { agentMode } : {}),
        ...(personaBotId !== undefined ? { personaBotId } : {})
      })
    }
  } catch {
    // Ignore corrupt persisted entries.
  }
}

hydratePelagoIdeAgentComposerDraftsFromStorage()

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
  worktreeId: string | null,
  threadId?: string | null
): PelagoIdeAgentComposerDraft {
  if (!worktreeId) {
    return EMPTY_COMPOSER_DRAFT
  }
  return (
    composerDraftByWorkspaceKey.get(draftStorageKey(hostId, worktreeId, threadId)) ??
    EMPTY_COMPOSER_DRAFT
  )
}

function writeComposerDraftEntry(
  key: string,
  patch: Partial<PelagoIdeAgentComposerDraft>
): void {
  const prev = composerDraftByWorkspaceKey.get(key) ?? EMPTY_COMPOSER_DRAFT
  const nextDraft =
    patch.draft !== undefined ? patch.draft.slice(0, MAX_DRAFT_CHARS) : prev.draft
  const next: PelagoIdeAgentComposerDraft = { ...prev, ...patch, draft: nextDraft }
  composerDraftByWorkspaceKey.delete(key)
  if (composerDraftByWorkspaceKey.size >= MAX_COMPOSER_DRAFTS) {
    const oldest = composerDraftByWorkspaceKey.keys().next().value
    if (oldest !== undefined) {
      composerDraftByWorkspaceKey.delete(oldest)
    }
  }
  composerDraftByWorkspaceKey.set(key, next)
}

export function updatePelagoIdeAgentComposerDraft(
  hostId: ExecutionHostId,
  worktreeId: string | null,
  patch: Partial<PelagoIdeAgentComposerDraft>,
  threadId?: string | null
): void {
  if (!worktreeId) {
    return
  }
  const primaryKey = draftStorageKey(hostId, worktreeId, threadId)
  writeComposerDraftEntry(primaryKey, patch)
  if (!threadId) {
    const activeThreadId = activeDraftThreadIdByWorkspaceKey.get(
      pelagoIdeAgentWorkspaceKey(hostId, worktreeId)
    )
    if (activeThreadId) {
      writeComposerDraftEntry(draftStorageKey(hostId, worktreeId, activeThreadId), patch)
    }
  }
  persistDraftsToStorage()
  notifyDraftListeners()
}

export function clearPelagoIdeAgentComposerDrafts(): void {
  composerDraftByWorkspaceKey.clear()
  activeDraftThreadIdByWorkspaceKey.clear()
  persistDraftsToStorage()
  notifyDraftListeners()
}

export function usePelagoIdeAgentComposerDraft(
  hostId: ExecutionHostId,
  worktreeId: string | null,
  availableAgents: readonly TuiAgent[],
  threadId?: string | null
): {
  draft: string
  effectiveAgent: TuiAgent | null
  agentMode: 'agent' | 'plan' | 'ask'
  personaBotId: string | null
  setDraft: (next: string) => void
  setSelectedAgent: (next: TuiAgent) => void
  setAgentMode: (next: 'agent' | 'plan' | 'ask') => void
  setPersonaBotId: (next: string | null) => void
} {
  const persisted = useSyncExternalStore(
    subscribePelagoIdeComposerDrafts,
    () => getPelagoIdeAgentComposerDraft(hostId, worktreeId, threadId),
    () => getPelagoIdeAgentComposerDraft(hostId, worktreeId, threadId)
  )
  const effectiveAgent =
    persisted.selectedAgent && availableAgents.includes(persisted.selectedAgent)
      ? persisted.selectedAgent
      : (availableAgents[0] ?? null)
  const setDraft = useCallback(
    (next: string) =>
      updatePelagoIdeAgentComposerDraft(hostId, worktreeId, { draft: next }, threadId),
    [hostId, threadId, worktreeId]
  )
  const setSelectedAgent = useCallback(
    (next: TuiAgent) =>
      updatePelagoIdeAgentComposerDraft(hostId, worktreeId, { selectedAgent: next }, threadId),
    [hostId, threadId, worktreeId]
  )
  const setAgentMode = useCallback(
    (next: 'agent' | 'plan' | 'ask') =>
      updatePelagoIdeAgentComposerDraft(hostId, worktreeId, { agentMode: next }, threadId),
    [hostId, threadId, worktreeId]
  )
  const setPersonaBotId = useCallback(
    (next: string | null) =>
      updatePelagoIdeAgentComposerDraft(hostId, worktreeId, { personaBotId: next }, threadId),
    [hostId, threadId, worktreeId]
  )
  return {
    draft: persisted.draft,
    effectiveAgent,
    agentMode: persisted.agentMode ?? 'agent',
    personaBotId: persisted.personaBotId ?? null,
    setDraft,
    setSelectedAgent,
    setAgentMode,
    setPersonaBotId
  }
}
