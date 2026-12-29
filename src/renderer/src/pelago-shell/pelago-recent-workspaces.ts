// Persistent Cursor-style Recent Workspaces registry merged live with repos, worktrees, folders, WSL & SSH hosts.
import { useMemo, useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import { isBotOrGroupHomeWorkspace } from '@/components/app-rail/pelago-code-workspace-switch'
import { translate } from '@/i18n/i18n'
import { useBots, useBotsEnabled } from '@/lib/bot-catalog'
import { useBotGroups } from '@/lib/bot-group-list'
import { resumeEphemeralVmWorkspace } from '@/lib/workspace/activation/sidebar-worktree-activation'
import { activateAndRevealWorkspaceWithOutcome } from '@/lib/workspace/activation/worktree-activation'
import { useAppStore } from '@/store/index'
import { repoMatchesHostIdentity } from '@/store/repos/repo-host-identity'
import { useAllWorktrees } from '@/store/slices/worktrees/listing/use-worktree-catalog'
import { worktreeMatchesHost } from '@/store/slices/worktrees/listing/worktree-host-ownership'
import { findKnownWorktreeById } from '@/store/slices/worktrees/listing/detected-worktree-meta'
import { selectFolderWorkspaces } from '@/store/workspaces/catalog/workspace-record-fields'
import {
  getRepoExecutionHostId,
  LOCAL_EXECUTION_HOST_ID,
  normalizeHostPart,
  parseExecutionHostId,
  type ExecutionHostId
} from '../../../shared/execution-host/execution-host'
import { getFolderWorkspaceHostId } from '../../../shared/folder-workspaces/folder-workspace-host-id'
import type { FolderWorkspace } from '../../../shared/folder-workspaces/folder-workspace-types'
import { isRepoHidden } from '../../../shared/project/catalog/hidden-projects'
import type { ProjectGroup } from '../../../shared/project/groups/project-group-types'
import { isWslHostRuntimeEnvironment, type PublicKnownRuntimeEnvironment } from '../../../shared/remote-runtime/host-catalog/runtime-environments'
import type { Repo } from '../../../shared/repository/repo-types'
import { getRenderableFolderWorkspaces } from '../../../shared/sidebar-list/folders/folder-workspace-lanes'
import { folderWorkspaceKey, parseWorkspaceKey } from '../../../shared/workspace/identity/workspace-scope'
import { isWorktreeRetiredByRemoval } from '../../../shared/worktree/removal/removal-visibility'
import type { Worktree } from '../../../shared/worktree/types'

export const PELAGO_RECENT_WORKSPACES_STORAGE_KEY = 'pelago.recentWorkspaces.v1'
const MAX_STORED_RECENT_WORKSPACES = 40

export type RecentWorkspaceHostKind = 'local' | 'wsl' | 'ssh' | 'server'
export type RecentWorkspaceKind = 'git' | 'folder'

export type StoredRecentWorkspaceRecord = {
  key: string
  id: string
  hostId: ExecutionHostId
  name: string
  path: string
  branch?: string
  kind: RecentWorkspaceKind
  hostKind: RecentWorkspaceHostKind
  hostLabel: string
  lastOpenedAt: number
  pinned: boolean
  removedAt?: number
}

export type PelagoRecentWorkspaceItem = Omit<StoredRecentWorkspaceRecord, 'removedAt'> & { exists: boolean }

export const recentWorkspaceKey = (hostId: ExecutionHostId, id: string): string => `${hostId}\0${id}`

const isRecord = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v)

const isHostKind = (v: unknown): v is RecentWorkspaceHostKind =>
  v === 'local' || v === 'wsl' || v === 'ssh' || v === 'server'

function readStoredRecords(): StoredRecentWorkspaceRecord[] {
  if (typeof window === 'undefined') { return [] }
  try {
    const raw = window.localStorage.getItem(PELAGO_RECENT_WORKSPACES_STORAGE_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : null
    if (!Array.isArray(parsed)) { return [] }
    const items: StoredRecentWorkspaceRecord[] = []
    for (const row of parsed) {
      if (!isRecord(row) || typeof row.id !== 'string' || typeof row.name !== 'string') { continue }
      const hostId = parseExecutionHostId(typeof row.hostId === 'string' ? row.hostId : null)?.id
      if (!hostId) { continue }
      items.push({
        key: typeof row.key === 'string' && row.key ? row.key : recentWorkspaceKey(hostId, row.id),
        id: row.id, hostId, name: row.name,
        path: typeof row.path === 'string' ? row.path : '',
        ...(typeof row.branch === 'string' && row.branch ? { branch: row.branch } : {}),
        kind: row.kind === 'folder' ? 'folder' : 'git',
        hostKind: isHostKind(row.hostKind) ? row.hostKind : 'local',
        hostLabel: typeof row.hostLabel === 'string' ? row.hostLabel : '',
        lastOpenedAt: typeof row.lastOpenedAt === 'number' ? row.lastOpenedAt : 0,
        pinned: row.pinned === true,
        ...(typeof row.removedAt === 'number' ? { removedAt: row.removedAt } : {})
      })
    }
    return items
  } catch {
    return []
  }
}

let cachedRecords: StoredRecentWorkspaceRecord[] | null = null
const listeners = new Set<() => void>()
const EMPTY_RECORDS: StoredRecentWorkspaceRecord[] = []

function getSnapshot(): StoredRecentWorkspaceRecord[] {
  if (cachedRecords === null) { cachedRecords = readStoredRecords() }
  return cachedRecords
}

function persistAndNotify(next: StoredRecentWorkspaceRecord[]): void {
  const bounded = next
    .toSorted((a, b) => Number(b.pinned) - Number(a.pinned) || b.lastOpenedAt - a.lastOpenedAt)
    .slice(0, MAX_STORED_RECENT_WORKSPACES)
  cachedRecords = bounded
  if (typeof window !== 'undefined') {
    try { window.localStorage.setItem(PELAGO_RECENT_WORKSPACES_STORAGE_KEY, JSON.stringify(bounded)) } catch { /* ignore */ }
  }
  for (const listener of listeners) { listener() }
}

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function resetRecentWorkspacesCacheForTest(): void { cachedRecords = null }

export function resolveRecentWorkspaceHostInfo(
  hostId: ExecutionHostId,
  runtimeEnvironments: readonly PublicKnownRuntimeEnvironment[] | undefined,
  sshTargetLabels: ReadonlyMap<string, string> | undefined
): { hostKind: RecentWorkspaceHostKind; hostLabel: string } {
  const parsed = parseExecutionHostId(hostId)
  if (!parsed || parsed.kind === 'local') { return { hostKind: 'local', hostLabel: '' } }
  if (parsed.kind === 'ssh') {
    return { hostKind: 'ssh', hostLabel: sshTargetLabels?.get(parsed.targetId) || parsed.targetId }
  }
  const env = runtimeEnvironments?.find((entry) => entry.id === parsed.environmentId)
  if (env && isWslHostRuntimeEnvironment(env)) {
    return { hostKind: 'wsl', hostLabel: env.orcadDeployment.distro || env.name || parsed.environmentId }
  }
  return { hostKind: 'server', hostLabel: env?.name?.trim() || parsed.environmentId }
}

export function recordRecentWorkspace(input: Omit<PelagoRecentWorkspaceItem, 'key' | 'exists' | 'pinned' | 'lastOpenedAt'> & { lastOpenedAt?: number }): void {
  const key = recentWorkspaceKey(input.hostId, input.id)
  const records = getSnapshot()
  const existing = records.find((r) => r.key === key)
  const nextRecord: StoredRecentWorkspaceRecord = {
    ...input,
    key,
    lastOpenedAt: Math.max(Date.now(), input.lastOpenedAt ?? 0),
    pinned: existing?.pinned === true
  }
  persistAndNotify([nextRecord, ...records.filter((r) => r.key !== key)])
}

export function togglePinRecentWorkspaceItem(item: PelagoRecentWorkspaceItem): void {
  const records = getSnapshot()
  const existing = records.find((r) => r.key === item.key)
  const { exists: _exists, ...base } = item
  persistAndNotify([
    { ...base, lastOpenedAt: existing?.lastOpenedAt ?? item.lastOpenedAt, pinned: !(existing?.pinned ?? item.pinned) },
    ...records.filter((r) => r.key !== item.key)
  ])
}

export function removeRecentWorkspaceItem(item: PelagoRecentWorkspaceItem): void {
  const records = getSnapshot()
  if (!item.exists) {
    persistAndNotify(records.filter((r) => r.key !== item.key))
    return
  }
  const { exists: _exists, ...base } = item
  persistAndNotify([{ ...base, pinned: false, removedAt: Date.now() }, ...records.filter((r) => r.key !== item.key)])
}

export function recordActiveRecentWorkspaceFromStore(worktreeId: string | null, explicitHostId: ExecutionHostId | null): void {
  if (!worktreeId || isBotOrGroupHomeWorkspace(worktreeId, explicitHostId)) { return }
  const state = useAppStore.getState()
  const parsedScope = parseWorkspaceKey(worktreeId)
  if (parsedScope?.type === 'folder') {
    const groups = state.projectGroups ?? []
    const folder = selectFolderWorkspaces(state).find(
      (entry) => entry.id === parsedScope.folderWorkspaceId && (!explicitHostId || getFolderWorkspaceHostId(entry, groups) === explicitHostId)
    )
    if (!folder || folder.isArchived || folder.orcadRetained) { return }
    const hostId = explicitHostId ?? getFolderWorkspaceHostId(folder, groups)
    recordRecentWorkspace({
      id: worktreeId,
      hostId,
      name: folder.name || folder.folderPath,
      path: folder.folderPath,
      kind: 'folder',
      ...resolveRecentWorkspaceHostInfo(hostId, state.runtimeEnvironments, state.sshTargetLabels)
    })
    return
  }
  const wt = findKnownWorktreeById(state, worktreeId, explicitHostId ?? undefined)
  if (!wt || wt.isArchived || isWorktreeRetiredByRemoval(wt)) { return }
  const repo = state.repos.find((r) => repoMatchesHostIdentity(r, wt.repoId, wt.hostId ?? explicitHostId ?? LOCAL_EXECUTION_HOST_ID))
  if (!repo || isRepoHidden(repo) || repo.orcadRetained) { return }
  const hostId = explicitHostId ?? getRepoExecutionHostId(repo)
  const branch = (wt.branch || wt.displayName || '').replace(/^refs\/heads\//, '').trim()
  recordRecentWorkspace({
    id: wt.id,
    hostId,
    name: repo.displayName || wt.displayName || wt.path,
    path: wt.path,
    ...(branch ? { branch } : {}),
    kind: 'git',
    ...resolveRecentWorkspaceHostInfo(hostId, state.runtimeEnvironments, state.sshTargetLabels)
  })
}

export function buildMergedRecentWorkspaces(args: {
  records: readonly StoredRecentWorkspaceRecord[]
  repos: readonly Repo[]
  worktrees: readonly Worktree[]
  folders: readonly FolderWorkspace[]
  projectGroups: readonly ProjectGroup[]
  runtimeEnvironments: readonly PublicKnownRuntimeEnvironment[]
  sshTargetLabels: ReadonlyMap<string, string>
  botHomeKeys?: ReadonlySet<string>
}): PelagoRecentWorkspaceItem[] {
  const byKey = new Map(args.records.map((r) => [r.key, r]))
  const merged = new Map<string, PelagoRecentWorkspaceItem>()
  const isDismissed = (stored: StoredRecentWorkspaceRecord | undefined, liveTime: number) =>
    stored?.removedAt !== undefined && stored.removedAt >= Math.max(stored.lastOpenedAt, liveTime)

  for (const repo of args.repos.filter((r) => !isRepoHidden(r) && !r.orcadRetained)) {
    const repoHostId = getRepoExecutionHostId(repo)
    const parsedHost = parseExecutionHostId(repoHostId)
    const nestedSsh = parsedHost?.kind === 'runtime' ? normalizeHostPart(repo.connectionId) : null
    const expectedNested = nestedSsh ? `ssh:${nestedSsh}` : null
    for (const wt of args.worktrees) {
      if (wt.isArchived || isWorktreeRetiredByRemoval(wt) || wt.repoId !== repo.id || !worktreeMatchesHost(wt, repoHostId)) { continue }
      if (parsedHost?.kind === 'runtime' && (expectedNested ? wt.hostId !== expectedNested : wt.hostId && wt.hostId !== repoHostId)) { continue }
      const key = recentWorkspaceKey(repoHostId, wt.id)
      const stored = byKey.get(key)
      const liveTime = Math.max(wt.lastActivityAt || 0, wt.createdAt || 0)
      if (isDismissed(stored, liveTime)) { continue }
      const branch = (wt.branch || wt.displayName || '').replace(/^refs\/heads\//, '').trim()
      merged.set(key, {
        key, id: wt.id, hostId: repoHostId, name: repo.displayName || wt.displayName || wt.path,
        path: wt.path, ...(branch ? { branch } : {}), kind: 'git',
        ...resolveRecentWorkspaceHostInfo(wt.hostId ?? repoHostId, args.runtimeEnvironments, args.sshTargetLabels),
        lastOpenedAt: Math.max(stored?.lastOpenedAt ?? 0, liveTime), pinned: stored?.pinned === true, exists: true
      })
    }
  }
  for (const { folderWorkspace: fw } of getRenderableFolderWorkspaces(args.folders, args.projectGroups)) {
    if (fw.isArchived || fw.orcadRetained) { continue }
    const hostId = getFolderWorkspaceHostId(fw, args.projectGroups)
    if (args.botHomeKeys?.has(`${hostId}\0${fw.id}`)) { continue }
    const wsKey = folderWorkspaceKey(fw.id)
    const key = recentWorkspaceKey(hostId, wsKey)
    const stored = byKey.get(key)
    const liveTime = Math.max(fw.lastActivityAt || 0, fw.updatedAt || 0, fw.createdAt || 0)
    if (isDismissed(stored, liveTime)) { continue }
    merged.set(key, {
      key, id: wsKey, hostId, name: fw.name || fw.folderPath, path: fw.folderPath, kind: 'folder',
      ...resolveRecentWorkspaceHostInfo(hostId, args.runtimeEnvironments, args.sshTargetLabels),
      lastOpenedAt: Math.max(stored?.lastOpenedAt ?? 0, liveTime), pinned: stored?.pinned === true, exists: true
    })
  }
  for (const stored of args.records) {
    if (merged.has(stored.key) || stored.removedAt !== undefined) { continue }
    const hostInfo = resolveRecentWorkspaceHostInfo(stored.hostId, args.runtimeEnvironments, args.sshTargetLabels)
    const { removedAt: _removed, ...rest } = stored
    merged.set(stored.key, {
      ...rest, hostKind: hostInfo.hostLabel ? hostInfo.hostKind : stored.hostKind,
      hostLabel: hostInfo.hostLabel || stored.hostLabel, exists: false
    })
  }
  return [...merged.values()].toSorted((a, b) => Number(b.pinned) - Number(a.pinned) || b.lastOpenedAt - a.lastOpenedAt || a.name.localeCompare(b.name))
}

export function filterRecentWorkspaces(items: readonly PelagoRecentWorkspaceItem[], query: string): PelagoRecentWorkspaceItem[] {
  const needle = query.trim().toLowerCase()
  return needle
    ? items.filter((item) => item.name.toLowerCase().includes(needle) || item.path.toLowerCase().includes(needle) || item.hostLabel.toLowerCase().includes(needle) || (item.branch?.toLowerCase().includes(needle) ?? false))
    : [...items]
}

export function usePelagoRecentWorkspaces(): PelagoRecentWorkspaceItem[] {
  const records = useSyncExternalStore(subscribe, getSnapshot, () => EMPTY_RECORDS)
  const worktrees = useAllWorktrees()
  const repos = useAppStore((s) => s.repos)
  const folderWorkspaces = useAppStore(selectFolderWorkspaces)
  const projectGroups = useAppStore((s) => s.projectGroups)
  const runtimeEnvironments = useAppStore((s) => s.runtimeEnvironments)
  const sshTargetLabels = useAppStore((s) => s.sshTargetLabels)
  const botsEnabled = useBotsEnabled()
  const hasFolders = folderWorkspaces.length > 0
  const bots = useBots(botsEnabled && hasFolders)
  const groups = useBotGroups(botsEnabled && hasFolders)

  return useMemo(() => {
    const botHomeKeys = new Set<string>()
    for (const bot of bots) { botHomeKeys.add(`${bot.hostId}\0${bot.folderWorkspaceId}`) }
    for (const group of groups) { botHomeKeys.add(`${group.hostId}\0${group.folderWorkspaceId}`) }
    return buildMergedRecentWorkspaces({
      records, repos, worktrees, folders: folderWorkspaces, projectGroups: projectGroups ?? [],
      runtimeEnvironments, sshTargetLabels, botHomeKeys
    })
  }, [bots, folderWorkspaces, groups, projectGroups, records, repos, runtimeEnvironments, sshTargetLabels, worktrees])
}

export function reopenRecentWorkspace(item: PelagoRecentWorkspaceItem): void {
  const outcome = activateAndRevealWorkspaceWithOutcome(item.id, { navigationIntent: 'user-open', executionHostId: item.hostId })
  if ('refused' in outcome) {
    if (!outcome.refused.failureNotified) {
      toast.error(translate('pelago.welcomeHub.workspaceUnavailable', 'Workspace no longer exists or host is disconnected'))
    }
    return
  }
  const { exists: _exists, pinned: _pinned, lastOpenedAt: _last, key: _key, ...record } = item
  recordRecentWorkspace(record)
  if (item.kind === 'git') { void resumeEphemeralVmWorkspace(item.id) }
}
