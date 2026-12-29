// Lightweight contexts exposing Company Desk shell mount, PelagoTopBar mount, reactive slot metrics, and per-host org snapshots.
import { createContext, useContext, useMemo, useState } from 'react'
import { useAppStore } from '@/store/index'
import { repoMatchesHostIdentity } from '@/store/repos/repo-host-identity'
import { selectFolderWorkspaces } from '@/store/workspaces/catalog/workspace-record-fields'
import { findKnownWorktreeById } from '@/store/slices/worktrees/listing/detected-worktree-meta'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import { getFolderWorkspaceHostId } from '../../../shared/folder-workspaces/folder-workspace-host-id'
import type { ZtcDashboardSection } from '@/store/slices/ui/ui-slice-contract-core'
import type { TopLevelView } from '../../../shared/ui-chrome/ui-chrome-types'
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
  showInlineSubNav: boolean
}

export type PelagoTopBarSlots = {
  startEl: HTMLDivElement | null
  endEl: HTMLDivElement | null
  headerInnerWidth: number | null
  availableWidth: number | null
  hasInlineSubNav: boolean
}

export const EMPTY_TOPBAR_SLOTS: PelagoTopBarSlots = {
  startEl: null,
  endEl: null,
  headerInnerWidth: null,
  availableWidth: null,
  hasInlineSubNav: false
}

export function viewHasPelagoSubNav(
  activeView: TopLevelView,
  ztcSection: ZtcDashboardSection
): boolean {
  if (activeView === 'ztc-dashboard') {
    return (
      ztcSection === 'shared' ||
      ztcSection === 'pipelines' ||
      ztcSection === 'events' ||
      ztcSection === 'integrations' ||
      ztcSection === 'guide'
    )
  }
  return activeView === 'automations' || activeView === 'skills' || activeView === 'plugins'
}

export function computePelagoTopBarBudget({
  headerInnerWidth,
  activeView,
  ztcSection,
  multiHost,
  showWhatsNewPill,
  showUpdateItem = false,
  isEngineeringMode = false
}: {
  headerInnerWidth: number | null
  activeView: TopLevelView
  ztcSection: ZtcDashboardSection
  multiHost: boolean
  showWhatsNewPill: boolean
  showUpdateItem?: boolean
  isEngineeringMode?: boolean
}): PelagoTopBarBudget {
  const isSharedBrain = activeView === 'ztc-dashboard' && ztcSection === 'shared'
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
  const sharedBrainReserve = isSharedBrain
    ? availableWidth !== null && availableWidth >= 860
      ? 132
      : 64
    : 0
  const railActionsReserve =
    activeView === 'plugins' ? 240 : activeView === 'automations' ? 160 : 0
  const railStartReserve =
    activeView === 'plugins' ? 80 : activeView === 'automations' ? 56 : 0
  const rightBudget =
    (showFullSearch ? 132 : 36) + extraRightReserve + sharedBrainReserve + railActionsReserve
  const inlineSubNavMinWidth = (isSharedBrain ? 610 : 620) + railStartReserve + rightBudget
  const hasSubNav = viewHasPelagoSubNav(activeView, ztcSection)
  const showInlineSubNav =
    hasSubNav && headerInnerWidth !== null && headerInnerWidth >= inlineSubNavMinWidth
  return {
    headerInnerWidth,
    availableWidth,
    showFullWhatsNew,
    showFullSearch,
    showWideHost,
    showEngineeringLabel,
    updateItemSize,
    extraRightReserve,
    showInlineSubNav
  }
}

export function usePelagoTopBarSlotState({
  zenMode,
  activeView,
  multiHost,
  showWhatsNewPill,
  isEngineeringMode = false
}: {
  zenMode: boolean
  activeView: TopLevelView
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
  const ztcSection = useAppStore((s) => s.ztcDashboardSection)
  const showUpdateItem = usePelagoUpdateItemKind() !== null
  const [headerEl, setHeaderEl] = useState<HTMLElement | null>(null)
  const [startEl, setStartEl] = useState<HTMLDivElement | null>(null)
  const [endEl, setEndEl] = useState<HTMLDivElement | null>(null)
  const headerInnerWidth = useElementInnerWidth(zenMode ? null : headerEl)
  const budget = useMemo(
    () =>
      computePelagoTopBarBudget({
        headerInnerWidth,
        activeView,
        ztcSection,
        multiHost,
        showWhatsNewPill,
        showUpdateItem,
        isEngineeringMode
      }),
    [
      activeView,
      headerInnerWidth,
      isEngineeringMode,
      multiHost,
      showUpdateItem,
      showWhatsNewPill,
      ztcSection
    ]
  )
  const slots = useMemo<PelagoTopBarSlots>(
    () =>
      zenMode
        ? EMPTY_TOPBAR_SLOTS
        : {
            startEl,
            endEl,
            headerInnerWidth: budget.headerInnerWidth,
            availableWidth: budget.availableWidth,
            hasInlineSubNav: budget.showInlineSubNav
          },
    [
      budget.availableWidth,
      budget.headerInnerWidth,
      budget.showInlineSubNav,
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
