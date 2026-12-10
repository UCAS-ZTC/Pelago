// Leaf registry of Coding IDE right-sidebar agent sessions & tab ownership for NativeChatView file links and view memory.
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

const sessionByWorkspaceKey = new Map<string, PelagoIdeAgentSessionRecord>()
const worktreeIdByTabId = new Map<string, string>()

export function pelagoIdeAgentWorkspaceKey(hostId: ExecutionHostId, worktreeId: string): string {
  return `${hostId}:${worktreeId}`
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
