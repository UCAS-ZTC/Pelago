// Pure multi-thread record mutation & snapshot adoption helpers for pelago-ide-agent-session-registry.
import { ALL_TUI_AGENTS } from '../../../shared/agent-launch/catalog/tui-agent-display-names'
import type { ExecutionHostId } from '../../../shared/execution-host/execution-host'
import { createNonSecureContextUuid as createBrowserUuid } from '../../../shared/identifiers/non-secure-context-uuid'
import {
  MAX_THREADS_PER_WORKSPACE,
  pelagoIdeAgentWorkspaceKey,
  pelagoIdeOwnedSessionScopeKey,
  sanitizePelagoIdeSessionTitle,
  type PelagoIdeAgentSessionRecord,
  type PelagoIdeAgentThreadRecord
} from './pelago-ide-agent-session-storage'

export type SnapshotTabCandidate = {
  type: string
  sessionId?: string
  replacesSessionId?: string
  agent?: string
  title?: string
}

export function buildNewThreadRecord(
  hostId: ExecutionHostId,
  worktreeId: string,
  init?: Partial<
    Pick<
      PelagoIdeAgentThreadRecord,
      'agent' | 'agentMode' | 'executionTarget' | 'personaBotId' | 'personaBotName' | 'modelSelection' | 'title'
    >
  >
): PelagoIdeAgentThreadRecord {
  const now = Date.now()
  return {
    threadId: createBrowserUuid(),
    sessionId: null,
    tabId: createBrowserUuid(),
    agent: init?.agent ?? 'pelago-direct',
    agentMode: init?.agentMode ?? 'agent',
    executionTarget: init?.executionTarget ?? 'local',
    title: init?.title ?? '',
    hostId,
    worktreeId,
    ...(init?.personaBotId ? { personaBotId: init.personaBotId } : {}),
    ...(init?.personaBotName ? { personaBotName: init.personaBotName } : {}),
    ...(init?.modelSelection !== undefined ? { modelSelection: init.modelSelection } : {}),
    createdAt: now,
    updatedAt: now
  }
}

export function upsertThreadFromSessionRecord(
  existing: readonly PelagoIdeAgentThreadRecord[],
  activeId: string | undefined,
  record: PelagoIdeAgentSessionRecord
): { nextThread: PelagoIdeAgentThreadRecord; replacedTabId: string | null; nextList: PelagoIdeAgentThreadRecord[] } {
  const now = Date.now()
  const cleanTitle = sanitizePelagoIdeSessionTitle(record.title) || record.title.trim()
  const matchIdx = existing.findIndex(
    (item) =>
      (record.threadId && item.threadId === record.threadId) ||
      item.sessionId === record.sessionId ||
      (item.threadId === activeId && item.sessionId === null)
  )
  const matched = matchIdx !== -1 ? existing[matchIdx] : undefined
  const targetThreadId = matched ? matched.threadId : (record.threadId ?? createBrowserUuid())
  const nextThread: PelagoIdeAgentThreadRecord = {
    threadId: targetThreadId,
    sessionId: record.sessionId,
    tabId: record.tabId,
    agent: record.agent,
    agentMode: record.agentMode ?? matched?.agentMode ?? 'agent',
    executionTarget: record.executionTarget ?? matched?.executionTarget ?? 'local',
    ...(record.targetWorktreeId ? { targetWorktreeId: record.targetWorktreeId } : {}),
    ...(record.targetBranch ? { targetBranch: record.targetBranch } : {}),
    title: cleanTitle,
    hostId: record.hostId,
    worktreeId: record.worktreeId,
    ...(record.personaBotId ? { personaBotId: record.personaBotId } : {}),
    ...(record.personaBotName ? { personaBotName: record.personaBotName } : {}),
    ...(record.modelSelection !== undefined ? { modelSelection: record.modelSelection } : {}),
    createdAt: matched ? matched.createdAt : (record.createdAt ?? now),
    updatedAt: now
  }
  const replacedTabId = matched && matched.tabId !== nextThread.tabId ? matched.tabId : null
  const nextList = [nextThread, ...existing.filter((item) => item.threadId !== nextThread.threadId)].slice(
    0,
    MAX_THREADS_PER_WORKSPACE
  )
  return { nextThread, replacedTabId, nextList }
}

export function adoptSnapshotTabsIntoWorkspaceThreads(args: {
  threadsByWorkspaceKey: Map<string, PelagoIdeAgentThreadRecord[]>
  ownedSessionKeys: Set<string>
  hostId: ExecutionHostId
  worktreeId: string
  tabs: readonly SnapshotTabCandidate[]
  rememberOwned: (hostId: ExecutionHostId, worktreeId: string, sessionId: string) => void
  onWorkspaceChanged: (wsKey: string) => void
}): boolean {
  let anyChanged = false
  for (const [wsKey, list] of args.threadsByWorkspaceKey) {
    let listChanged = false
    const nextList = list.map((record) => {
      if (record.hostId !== args.hostId || (record.worktreeId !== args.worktreeId && record.targetWorktreeId !== args.worktreeId)) {
        return record
      }
      for (const tab of args.tabs) {
        if (tab.type !== 'agent-session' || !tab.sessionId) { continue }
        const replacedId = tab.replacesSessionId
        if (replacedId !== undefined && args.ownedSessionKeys.has(pelagoIdeOwnedSessionScopeKey(args.hostId, args.worktreeId, replacedId))) {
          args.rememberOwned(args.hostId, record.worktreeId, tab.sessionId)
          if (record.targetWorktreeId) { args.rememberOwned(args.hostId, record.targetWorktreeId, tab.sessionId) }
        }
        if (!args.ownedSessionKeys.has(pelagoIdeOwnedSessionScopeKey(args.hostId, args.worktreeId, tab.sessionId))) { continue }
        if (record.sessionId !== tab.sessionId && record.sessionId !== replacedId) { continue }
        const matchedAgent = tab.agent ? ALL_TUI_AGENTS.find((c) => c === tab.agent) : undefined
        const nextAgent = matchedAgent ?? record.agent
        const nextTitle = sanitizePelagoIdeSessionTitle(tab.title) || sanitizePelagoIdeSessionTitle(record.title) || record.title
        if (record.sessionId !== tab.sessionId || record.agent !== nextAgent || record.title !== nextTitle) {
          listChanged = true
          return { ...record, sessionId: tab.sessionId, agent: nextAgent, title: nextTitle, updatedAt: Date.now() }
        }
      }
      return record
    })
    if (listChanged) {
      args.threadsByWorkspaceKey.set(wsKey, nextList)
      args.onWorkspaceChanged(wsKey)
      anyChanged = true
    }
  }
  return anyChanged
}

export function buildReplacementEmptyThread(prev: PelagoIdeAgentThreadRecord): PelagoIdeAgentThreadRecord {
  const now = Date.now()
  return {
    threadId: createBrowserUuid(),
    sessionId: null,
    tabId: createBrowserUuid(),
    agent: prev.agent,
    agentMode: prev.agentMode,
    executionTarget: 'local',
    title: '',
    hostId: prev.hostId,
    worktreeId: prev.worktreeId,
    ...(prev.personaBotId ? { personaBotId: prev.personaBotId } : {}),
    ...(prev.personaBotName ? { personaBotName: prev.personaBotName } : {}),
    createdAt: now,
    updatedAt: now
  }
}

export function wsKeyOf(hostId: ExecutionHostId, worktreeId: string): string {
  return pelagoIdeAgentWorkspaceKey(hostId, worktreeId)
}
