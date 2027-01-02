// Lightweight contexts exposing Company Desk shell mount, PelagoTopBar mount, reactive slot metrics, and per-host org snapshots.
import { createContext, useContext, useMemo, useState } from 'react'
import { useAppStore } from '@/store/index'
import { repoMatchesHostIdentity } from '@/store/repos/repo-host-identity'
import { selectFolderWorkspaces } from '@/store/workspaces/catalog/workspace-record-fields'
import { findKnownWorktreeById } from '@/store/slices/worktrees/listing/detected-worktree-meta'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import { getFolderWorkspaceHostId } from '../../../shared/folder-workspaces/folder-workspace-host-id'
import { parseWorkspaceKey } from '../../../shared/workspace/identity/workspace-scope'
import type {
  PelagoDepartmentRecord,
  PelagoGroupMetaRecord
} from '../../../shared/ztc-bots/pelago-department-schema'
import { useElementInnerWidth } from './pelago-stage-geometry'
import {
  PELAGO_UPDATE_ITEM_RESERVE,
  type PelagoUpdateItemSize,
  pelagoUpdateItemSize,
  usePelagoUpdateItemKind
} from './pelago-update-item-model'

export type PelagoHostOrgContextValue = {
  departmentsByHost: ReadonlyMap<string, readonly PelagoDepartmentRecord[]>
  groupMetaByHost: ReadonlyMap<string, readonly PelagoGroupMetaRecord[]>
}

const EMPTY_DEPARTMENTS: readonly PelagoDepartmentRecord[] = []
const EMPTY_GROUP_META: readonly PelagoGroupMetaRecord[] = []
const EMPTY_ORG_VALUE: PelagoHostOrgContextValue = {
  departmentsByHost: new Map(),
  groupMetaByHost: new Map()
}

export type PelagoTopBarBudget = {
  headerInnerWidth: number | null
  availableWidth: number | null
  showFullWhatsNew: boolean
  showFullSearch: boolean
  showWideHost: boolean
  showEngineeringLabel: boolean
  /** Null while there is no update to tell about. */
  updateItemSize: PelagoUpdateItemSize | null
  extraRightReserve: number
}

export type PelagoTopBarSlots = {
  startEl: HTMLDivElement | null
  endEl: HTMLDivElement | null
  headerInnerWidth: number | null
  availableWidth: number | null
}

export const EMPTY_TOPBAR_SLOTS: PelagoTopBarSlots = {
  startEl: null,
  endEl: null,
  headerInnerWidth: null,
  availableWidth: null
}

export function computePelagoTopBarBudget({
  headerInnerWidth,
  multiHost,
  showWhatsNewPill,
  showUpdateItem = false,
  isEngineeringMode = false
}: {
  headerInnerWidth: number | null
  multiHost: boolean
  showWhatsNewPill: boolean
  showUpdateItem?: boolean
  isEngineeringMode?: boolean
}): PelagoTopBarBudget {
  const showEngineeringLabel =
    isEngineeringMode && headerInnerWidth !== null && headerInnerWidth >= 780
  const engineeringStripReserve = isEngineeringMode ? (showEngineeringLabel ? 228 : 132) : 0
  const postStripWidth =
    headerInnerWidth === null ? null : Math.max(0, headerInnerWidth - engineeringStripReserve)
  const showFullWhatsNew = postStripWidth !== null && postStripWidth >= 700
  const showFullSearch = postStripWidth !== null && postStripWidth >= 560
  const showWideHost = postStripWidth !== null && postStripWidth >= 620
  const updateItemSize = showUpdateItem ? pelagoUpdateItemSize(postStripWidth) : null
  // One version item at a time: a waiting update takes the place of "What's new".
  const versionItemReserve = updateItemSize
    ? PELAGO_UPDATE_ITEM_RESERVE[updateItemSize]
    : showWhatsNewPill
      ? showFullWhatsNew
        ? 162
        : 82
      : 0
  const extraRightReserve =
    (multiHost ? (showWideHost ? 150 : 104) : 0) +
    versionItemReserve +
    engineeringStripReserve
  const availableWidth =
    headerInnerWidth === null ? null : Math.max(0, headerInnerWidth - extraRightReserve)
  return {
    headerInnerWidth,
    availableWidth,
    showFullWhatsNew,
    showFullSearch,
    showWideHost,
    showEngineeringLabel,
    updateItemSize,
    extraRightReserve
  }
}

export function usePelagoTopBarSlotState({
  zenMode,
  multiHost,
  showWhatsNewPill,
  isEngineeringMode = false
}: {
  zenMode: boolean
  multiHost: boolean
  showWhatsNewPill: boolean
  isEngineeringMode?: boolean
}): {
  slots: PelagoTopBarSlots
  budget: PelagoTopBarBudget
  onHeaderRef: (el: HTMLElement | null) => void
  onStartSlotRef: (el: HTMLDivElement | null) => void
  onEndSlotRef: (el: HTMLDivElement | null) => void
} {
  const showUpdateItem = usePelagoUpdateItemKind() !== null
  const [headerEl, setHeaderEl] = useState<HTMLElement | null>(null)
  const [startEl, setStartEl] = useState<HTMLDivElement | null>(null)
  const [endEl, setEndEl] = useState<HTMLDivElement | null>(null)
  const headerInnerWidth = useElementInnerWidth(zenMode ? null : headerEl)
  const budget = useMemo(
    () =>
      computePelagoTopBarBudget({
        headerInnerWidth,
        multiHost,
        showWhatsNewPill,
        showUpdateItem,
        isEngineeringMode
      }),
    [headerInnerWidth, isEngineeringMode, multiHost, showUpdateItem, showWhatsNewPill]
  )
  const slots = useMemo<PelagoTopBarSlots>(
    () =>
      zenMode
        ? EMPTY_TOPBAR_SLOTS
        : {
            startEl,
            endEl,
            headerInnerWidth: budget.headerInnerWidth,
            availableWidth: budget.availableWidth
          },
    [
      budget.availableWidth,
      budget.headerInnerWidth,
      endEl,
      startEl,
      zenMode
    ]
  )
  return {
    slots,
    budget,
    onHeaderRef: setHeaderEl,
    onStartSlotRef: setStartEl,
    onEndSlotRef: setEndEl
  }
}

export const PelagoCompanyDeskMountedContext = createContext(false)
export const PelagoTopBarMountedContext = createContext(false)
export const PelagoTopBarSlotsContext = createContext<PelagoTopBarSlots>(EMPTY_TOPBAR_SLOTS)
export const PelagoHostOrgContext = createContext<PelagoHostOrgContextValue>(EMPTY_ORG_VALUE)

export function usePelagoCompanyDeskMounted(): boolean {
  return useContext(PelagoCompanyDeskMountedContext)
}

export function usePelagoTopBarMounted(): boolean {
  return useContext(PelagoTopBarMountedContext)
}

export function usePelagoTopBarSlots(): PelagoTopBarSlots {
  return useContext(PelagoTopBarSlotsContext)
}

export function usePelagoHostDepartments(hostId: string): readonly PelagoDepartmentRecord[] {
  return useContext(PelagoHostOrgContext).departmentsByHost.get(hostId) ?? EMPTY_DEPARTMENTS
}

export function usePelagoHostGroupMeta(hostId: string): readonly PelagoGroupMetaRecord[] {
  return useContext(PelagoHostOrgContext).groupMetaByHost.get(hostId) ?? EMPTY_GROUP_META
}

/** Resolves a concise Repo · Branch or Folder breadcrumb for the Coding IDE titlebar. */
export function useActiveIdeWorkspaceLabel(
  isEngineeringMode: boolean,
  activeWorktreeId: string | null
): string | null {
  return useAppStore((s) => {
    if (!isEngineeringMode || !activeWorktreeId) {
      return null
    }
    const activeHostId = s.activeWorkspaceExecutionHostId ?? undefined
    const wt = findKnownWorktreeById(s, activeWorktreeId, activeHostId)
    if (wt) {
      const wtHost = wt.hostId ?? LOCAL_EXECUTION_HOST_ID
      const repo = s.repos.find((r) => repoMatchesHostIdentity(r, wt.repoId, wtHost))
      const repoName = repo?.displayName?.trim() ?? ''
      const branch = (wt.branch || wt.displayName || '').replace(/^refs\/heads\//, '').trim()
      if (repoName && branch && repoName !== branch) {
        return `${repoName} · ${branch}`
      }
      return repoName || branch || null
    }
    const parsed = parseWorkspaceKey(activeWorktreeId)
    if (parsed?.type === 'folder') {
      const groups = s.projectGroups ?? []
      const folder = selectFolderWorkspaces(s).find(
        (entry) =>
          entry.id === parsed.folderWorkspaceId &&
          (!activeHostId || getFolderWorkspaceHostId(entry, groups) === activeHostId)
      )
      return folder?.name?.trim() || null
    }
    return null
  })
}
