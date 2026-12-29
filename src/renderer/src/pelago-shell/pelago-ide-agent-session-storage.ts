// Bounded localStorage persistence helpers for Coding IDE right-sidebar multi-thread agent sessions.
import type { TuiAgent } from '../../../shared/agent-launch/catalog/tui-agent'
import { ALL_TUI_AGENTS } from '../../../shared/agent-launch/catalog/tui-agent-display-names'
import type { ExecutionHostId } from '../../../shared/execution-host/execution-host'
import { keptSignsAsWords } from '../../../shared/ztc-bots/pelago-kept-sign'

export type PelagoIdeExecutionTarget = 'local' | 'worktree'
export type PelagoIdeModelSelectionRef = { providerId: string; modelId: string }

export type PelagoIdeAgentThreadRecord = {
  threadId: string
  sessionId: string | null
  tabId: string
  agent: TuiAgent
  agentMode: 'agent' | 'plan' | 'ask'
  executionTarget: PelagoIdeExecutionTarget
  targetWorktreeId?: string
  targetBranch?: string
  title: string
  hostId: ExecutionHostId
  worktreeId: string
  personaBotId?: string
  personaBotName?: string
  modelSelection?: PelagoIdeModelSelectionRef | null
  createdAt: number
  updatedAt: number
}

export type PelagoIdeAgentSessionRecord = {
  threadId?: string
  sessionId: string
  tabId: string
  agent: TuiAgent
  agentMode?: 'agent' | 'plan' | 'ask'
  executionTarget?: PelagoIdeExecutionTarget
  targetWorktreeId?: string
  targetBranch?: string
  title: string
  hostId: ExecutionHostId
  worktreeId: string
  personaBotId?: string
  personaBotName?: string
  modelSelection?: PelagoIdeModelSelectionRef | null
  createdAt?: number
  updatedAt?: number
}

export const MAX_ACTIVE_IDE_SESSIONS = 64
export const MAX_THREADS_PER_WORKSPACE = 24
export const MAX_TOTAL_IDE_THREADS = 96
export const MAX_OWNED_IDE_SESSION_KEYS = 128

const MAX_STORAGE_BYTES = 64_000
const OWNED_SESSION_STORAGE_KEY = 'pelago.ide.ownedAgentSessions.v2'
const ACTIVE_SESSION_STORAGE_KEY = 'pelago.ide.activeAgentSessions.v2'
const THREADS_STORAGE_KEY = 'pelago.ide.agentThreads.v1'
const IDE_SESSION_TITLE_PREFIX_RE =
  /^(?:\[(?:Active file:(?:[^[\]\r\n]|\[(?:[^[\]\r\n]|\[[^[\]\r\n]*\])*\])*|Ask mode[^\]\r\n]*|Context [^\]\r\n]*)\]\s*)+/i

export function sanitizePelagoIdeSessionTitle(raw: string | undefined): string {
  return raw ? keptSignsAsWords(raw.trim().replace(IDE_SESSION_TITLE_PREFIX_RE, '')).trim() : ''
}

function readLocalStorageRaw(key: string): string | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) { return null }
    const raw = window.localStorage.getItem(key)
    return raw && raw.length <= MAX_STORAGE_BYTES ? raw : null
  } catch { return null }
}

function writeLocalStorageRaw(key: string, value: string): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage && value.length <= MAX_STORAGE_BYTES) {
      window.localStorage.setItem(key, value)
    }
  } catch { /* Ignore storage quota or sandbox denials. */ }
}

const isStr = (v: unknown, maxLen = 256): v is string => typeof v === 'string' && v.length > 0 && v.length <= maxLen

function parseModelSelection(value: unknown): PelagoIdeModelSelectionRef | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) { return undefined }
  const rec = value as Record<string, unknown>
  return isStr(rec.providerId, 128) && isStr(rec.modelId, 256)
    ? { providerId: rec.providerId, modelId: rec.modelId }
    : undefined
}

export const pelagoIdeAgentWorkspaceKey = (hostId: ExecutionHostId, worktreeId: string): string =>
  `${hostId}\u0000${worktreeId}`

export const pelagoIdeOwnedSessionScopeKey = (
  hostId: ExecutionHostId,
  worktreeId: string,
  sessionId: string
): string => `${hostId}\u0000${worktreeId}\u0000${sessionId}`

export function threadToSessionRecord(
  thread: PelagoIdeAgentThreadRecord | null | undefined
): PelagoIdeAgentSessionRecord | null {
  if (!thread || !thread.sessionId) { return null }
  return {
    threadId: thread.threadId,
    sessionId: thread.sessionId,
    tabId: thread.tabId,
    agent: thread.agent,
    agentMode: thread.agentMode,
    executionTarget: thread.executionTarget,
    ...(thread.targetWorktreeId ? { targetWorktreeId: thread.targetWorktreeId } : {}),
    ...(thread.targetBranch ? { targetBranch: thread.targetBranch } : {}),
    title: thread.title,
    hostId: thread.hostId,
    worktreeId: thread.worktreeId,
    ...(thread.personaBotId ? { personaBotId: thread.personaBotId } : {}),
    ...(thread.personaBotName ? { personaBotName: thread.personaBotName } : {}),
    ...(thread.modelSelection !== undefined ? { modelSelection: thread.modelSelection } : {}),
    createdAt: thread.createdAt,
    updatedAt: thread.updatedAt
  }
}

function parseThreadEntry(entry: unknown): PelagoIdeAgentThreadRecord | null {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) { return null }
  const rec = entry as Record<string, unknown>
  const agent = typeof rec.agent === 'string' ? ALL_TUI_AGENTS.find((c) => c === rec.agent) : undefined
  const sessionId = rec.sessionId === null ? null : isStr(rec.sessionId) ? rec.sessionId : undefined
  if (!agent || sessionId === undefined || !isStr(rec.tabId) || !isStr(rec.hostId) || !isStr(rec.worktreeId) || typeof rec.title !== 'string' || rec.title.length > 256) {
    return null
  }
  const now = typeof rec.updatedAt === 'number' && Number.isFinite(rec.updatedAt) ? rec.updatedAt : Date.now()
  const createdAt = typeof rec.createdAt === 'number' && Number.isFinite(rec.createdAt) ? rec.createdAt : now
  const modelSelection = parseModelSelection(rec.modelSelection)
  return {
    threadId: isStr(rec.threadId) ? rec.threadId : sessionId ?? rec.tabId,
    sessionId,
    tabId: rec.tabId,
    agent,
    agentMode: rec.agentMode === 'plan' || rec.agentMode === 'ask' ? rec.agentMode : 'agent',
    executionTarget: rec.executionTarget === 'worktree' ? 'worktree' : 'local',
    ...(isStr(rec.targetWorktreeId) ? { targetWorktreeId: rec.targetWorktreeId } : {}),
    ...(isStr(rec.targetBranch) ? { targetBranch: rec.targetBranch } : {}),
    title: sanitizePelagoIdeSessionTitle(rec.title) || rec.title.trim(),
    hostId: rec.hostId as ExecutionHostId,
    worktreeId: rec.worktreeId,
    ...(isStr(rec.personaBotId) ? { personaBotId: rec.personaBotId } : {}),
    ...(isStr(rec.personaBotName) ? { personaBotName: rec.personaBotName } : {}),
    ...(modelSelection ? { modelSelection } : {}),
    createdAt,
    updatedAt: now
  }
}

export function hydratePersistedIdeThreads(
  threadsByWorkspaceKey: Map<string, PelagoIdeAgentThreadRecord[]>,
  activeThreadIdByWorkspaceKey: Map<string, string>,
  worktreeIdByTabId: Map<string, string>,
  ownedSessionKeys: Set<string>
): void {
  const rawOwned = readLocalStorageRaw(OWNED_SESSION_STORAGE_KEY)
  if (rawOwned) {
    try {
      const parsed: unknown = JSON.parse(rawOwned)
      if (Array.isArray(parsed)) {
        for (const entry of parsed.slice(-MAX_OWNED_IDE_SESSION_KEYS)) {
          if (isStr(entry, 600) && entry.split('\u0000').length === 3) { ownedSessionKeys.add(entry) }
        }
      }
    } catch { /* Ignore corrupt entries. */ }
  }
  const register = (thread: PelagoIdeAgentThreadRecord): void => {
    const wsKey = pelagoIdeAgentWorkspaceKey(thread.hostId, thread.worktreeId)
    const list = threadsByWorkspaceKey.get(wsKey) ?? []
    if (!list.some((item) => item.threadId === thread.threadId)) {
      threadsByWorkspaceKey.set(wsKey, [...list, thread].slice(-MAX_THREADS_PER_WORKSPACE))
    }
    if (thread.sessionId) {
      worktreeIdByTabId.set(thread.tabId, thread.targetWorktreeId ?? thread.worktreeId)
      ownedSessionKeys.add(pelagoIdeOwnedSessionScopeKey(thread.hostId, thread.worktreeId, thread.sessionId))
      if (thread.targetWorktreeId && thread.targetWorktreeId !== thread.worktreeId) {
        ownedSessionKeys.add(pelagoIdeOwnedSessionScopeKey(thread.hostId, thread.targetWorktreeId, thread.sessionId))
      }
    }
  }
  const rawThreads = readLocalStorageRaw(THREADS_STORAGE_KEY)
  if (rawThreads) {
    try {
      const parsed: unknown = JSON.parse(rawThreads)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const rec = parsed as Record<string, unknown>
        if (Array.isArray(rec.threads)) {
          for (const entry of rec.threads.slice(-MAX_TOTAL_IDE_THREADS)) {
            const thread = parseThreadEntry(entry)
            if (thread) { register(thread) }
          }
        }
        if (Array.isArray(rec.activeByWorkspace)) {
          for (const pair of rec.activeByWorkspace) {
            if (Array.isArray(pair) && pair.length === 2 && isStr(pair[0], 512) && isStr(pair[1], 256)) {
              if (threadsByWorkspaceKey.get(pair[0])?.some((item) => item.threadId === pair[1])) {
                activeThreadIdByWorkspaceKey.set(pair[0], pair[1])
              }
            }
          }
        }
      }
      return
    } catch { /* Fall through to legacy v2. */ }
  }
  const rawActive = readLocalStorageRaw(ACTIVE_SESSION_STORAGE_KEY)
  if (!rawActive) { return }
  try {
    const parsed: unknown = JSON.parse(rawActive)
    if (!Array.isArray(parsed)) { return }
    for (const entry of parsed.slice(-MAX_ACTIVE_IDE_SESSIONS)) {
      const thread = parseThreadEntry(entry)
      if (thread && thread.sessionId) {
        register(thread)
        activeThreadIdByWorkspaceKey.set(pelagoIdeAgentWorkspaceKey(thread.hostId, thread.worktreeId), thread.threadId)
      }
    }
  } catch { /* Ignore corrupt entries. */ }
}

export function persistOwnedIdeSessionKeys(ownedSessionKeys: ReadonlySet<string>): void {
  writeLocalStorageRaw(OWNED_SESSION_STORAGE_KEY, JSON.stringify([...ownedSessionKeys]))
}

export function persistIdeThreads(
  threadsByWorkspaceKey: ReadonlyMap<string, readonly PelagoIdeAgentThreadRecord[]>,
  activeThreadIdByWorkspaceKey: ReadonlyMap<string, string>
): void {
  const allThreads: PelagoIdeAgentThreadRecord[] = []
  const activeSessions: PelagoIdeAgentSessionRecord[] = []
  for (const [wsKey, list] of threadsByWorkspaceKey) {
    allThreads.push(...list)
    const activeId = activeThreadIdByWorkspaceKey.get(wsKey)
    const session = threadToSessionRecord(list.find((t) => t.threadId === activeId))
    if (session) { activeSessions.push(session) }
  }
  const boundedThreads = allThreads.slice(-MAX_TOTAL_IDE_THREADS).map((thread) => ({ ...thread }))
  let payload = JSON.stringify({ threads: boundedThreads, activeByWorkspace: [...activeThreadIdByWorkspaceKey.entries()] })
  while (boundedThreads.length > 0 && payload.length > MAX_STORAGE_BYTES) {
    boundedThreads.shift()
    payload = JSON.stringify({ threads: boundedThreads, activeByWorkspace: [...activeThreadIdByWorkspaceKey.entries()] })
  }
  writeLocalStorageRaw(THREADS_STORAGE_KEY, payload)
  writeLocalStorageRaw(ACTIVE_SESSION_STORAGE_KEY, JSON.stringify(activeSessions.slice(-MAX_ACTIVE_IDE_SESSIONS)))
}
