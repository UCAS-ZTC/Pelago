// Bounded localStorage persistence helpers for Coding IDE right-sidebar agent session ownership.
import type { TuiAgent } from '../../../shared/agent-launch/catalog/tui-agent'
import { ALL_TUI_AGENTS } from '../../../shared/agent-launch/catalog/tui-agent-display-names'
import type { ExecutionHostId } from '../../../shared/execution-host/execution-host'

export type PelagoIdeAgentSessionRecord = {
  sessionId: string
  tabId: string
  agent: TuiAgent
  title: string
  hostId: ExecutionHostId
  worktreeId: string
  personaBotId?: string
  personaBotName?: string
}

export const MAX_ACTIVE_IDE_SESSIONS = 64
export const MAX_OWNED_IDE_SESSION_KEYS = 128

const MAX_STORAGE_BYTES = 64_000
const OWNED_SESSION_STORAGE_KEY = 'pelago.ide.ownedAgentSessions.v2'
const ACTIVE_SESSION_STORAGE_KEY = 'pelago.ide.activeAgentSessions.v2'

function readLocalStorageRaw(key: string): string | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return null
    }
    const raw = window.localStorage.getItem(key)
    return raw && raw.length <= MAX_STORAGE_BYTES ? raw : null
  } catch {
    return null
  }
}

function writeLocalStorageRaw(key: string, value: string): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return
    }
    if (value.length <= MAX_STORAGE_BYTES) {
      window.localStorage.setItem(key, value)
    }
  } catch {
    // Ignore storage quota or sandbox denials.
  }
}

function isNonEmptyBoundedString(value: unknown, maxLen = 256): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= maxLen
}

export function pelagoIdeAgentWorkspaceKey(hostId: ExecutionHostId, worktreeId: string): string {
  return `${hostId}\u0000${worktreeId}`
}

export function pelagoIdeOwnedSessionScopeKey(
  hostId: ExecutionHostId,
  worktreeId: string,
  sessionId: string
): string {
  return `${hostId}\u0000${worktreeId}\u0000${sessionId}`
}

export function hydratePersistedIdeSessions(
  sessionByWorkspaceKey: Map<string, PelagoIdeAgentSessionRecord>,
  worktreeIdByTabId: Map<string, string>,
  ownedSessionKeys: Set<string>
): void {
  const rawOwned = readLocalStorageRaw(OWNED_SESSION_STORAGE_KEY)
  if (rawOwned) {
    try {
      const parsed: unknown = JSON.parse(rawOwned)
      if (Array.isArray(parsed)) {
        for (const entry of parsed.slice(-MAX_OWNED_IDE_SESSION_KEYS)) {
          if (isNonEmptyBoundedString(entry, 600) && entry.split('\u0000').length === 3) {
            ownedSessionKeys.add(entry)
          }
        }
      }
    } catch {
      // Ignore corrupt persisted entries.
    }
  }
  const rawActive = readLocalStorageRaw(ACTIVE_SESSION_STORAGE_KEY)
  if (!rawActive) {
    return
  }
  try {
    const parsed: unknown = JSON.parse(rawActive)
    if (!Array.isArray(parsed)) {
      return
    }
    for (const entry of parsed.slice(-MAX_ACTIVE_IDE_SESSIONS)) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        continue
      }
      const rec = entry as Record<string, unknown>
      const agent =
        typeof rec.agent === 'string'
          ? ALL_TUI_AGENTS.find((candidate) => candidate === rec.agent)
          : undefined
      if (
        agent &&
        isNonEmptyBoundedString(rec.sessionId) &&
        isNonEmptyBoundedString(rec.tabId) &&
        isNonEmptyBoundedString(rec.hostId) &&
        isNonEmptyBoundedString(rec.worktreeId) &&
        typeof rec.title === 'string' &&
        rec.title.length <= 256
      ) {
        const record: PelagoIdeAgentSessionRecord = {
          sessionId: rec.sessionId,
          tabId: rec.tabId,
          agent,
          title: rec.title,
          hostId: rec.hostId as ExecutionHostId,
          worktreeId: rec.worktreeId,
          ...(isNonEmptyBoundedString(rec.personaBotId) ? { personaBotId: rec.personaBotId } : {}),
          ...(isNonEmptyBoundedString(rec.personaBotName)
            ? { personaBotName: rec.personaBotName }
            : {})
        }
        const wsKey = pelagoIdeAgentWorkspaceKey(record.hostId, record.worktreeId)
        sessionByWorkspaceKey.set(wsKey, record)
        worktreeIdByTabId.set(record.tabId, record.worktreeId)
        ownedSessionKeys.add(
          pelagoIdeOwnedSessionScopeKey(record.hostId, record.worktreeId, record.sessionId)
        )
      }
    }
  } catch {
    // Ignore corrupt persisted entries.
  }
}

export function persistOwnedIdeSessionKeys(ownedSessionKeys: ReadonlySet<string>): void {
  writeLocalStorageRaw(OWNED_SESSION_STORAGE_KEY, JSON.stringify([...ownedSessionKeys]))
}

export function persistActiveIdeSessions(
  sessionByWorkspaceKey: ReadonlyMap<string, PelagoIdeAgentSessionRecord>
): void {
  writeLocalStorageRaw(
    ACTIVE_SESSION_STORAGE_KEY,
    JSON.stringify([...sessionByWorkspaceKey.values()])
  )
}
