// Lightweight contexts exposing Company Desk shell mount, PelagoTopBar mount, reactive slot metrics, and per-host org snapshots.
import { createContext, useContext, useMemo, useState } from 'react'
import { useAppStore } from '@/store/index'
import type { ZtcDashboardSection } from '@/store/slices/ui/ui-slice-contract-core'
import type { TopLevelView } from '../../../shared/ui-chrome/ui-chrome-types'
import type {
  PelagoDepartmentRecord,
  PelagoGroupMetaRecord
} from '../../../shared/ztc-bots/pelago-department-schema'
import { useElementInnerWidth } from './pelago-stage-geometry'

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
  showWhatsNewPill
}: {
  headerInnerWidth: number | null
  activeView: TopLevelView
  ztcSection: ZtcDashboardSection
  multiHost: boolean
  showWhatsNewPill: boolean
}): PelagoTopBarBudget {
  const isSharedBrain = activeView === 'ztc-dashboard' && ztcSection === 'shared'
  const showFullWhatsNew = headerInnerWidth !== null && headerInnerWidth >= 700
  const showFullSearch = headerInnerWidth !== null && headerInnerWidth >= 560
  const showWideHost = headerInnerWidth !== null && headerInnerWidth >= 620
  const extraRightReserve =
    (multiHost ? (showWideHost ? 150 : 104) : 0) +
    (showWhatsNewPill ? (showFullWhatsNew ? 162 : 82) : 0)
  const railActionsReserve =
    activeView === 'skills'
      ? 400
      : activeView === 'plugins'
        ? 240
        : activeView === 'automations'
          ? 160
          : 0
  const railStartReserve =
    activeView === 'skills'
      ? 140
      : activeView === 'plugins'
        ? 80
        : activeView === 'automations'
          ? 56
          : 0
  const rightBudget =
    (showFullSearch ? 132 : 36) + extraRightReserve + (isSharedBrain ? 64 : 0) + railActionsReserve
  const inlineSubNavMinWidth = (isSharedBrain ? 610 : 530) + railStartReserve + rightBudget
  const hasSubNav = viewHasPelagoSubNav(activeView, ztcSection)
  const showInlineSubNav =
    hasSubNav && headerInnerWidth !== null && headerInnerWidth >= inlineSubNavMinWidth
  const availableWidth =
    headerInnerWidth === null ? null : Math.max(0, headerInnerWidth - extraRightReserve)
  return {
    headerInnerWidth,
    availableWidth,
    showFullWhatsNew,
    showFullSearch,
    showWideHost,
    extraRightReserve,
    showInlineSubNav
  }
}

export function usePelagoTopBarSlotState({
  zenMode,
  activeView,
  multiHost,
  showWhatsNewPill
}: {
  zenMode: boolean
  activeView: TopLevelView
  multiHost: boolean
  showWhatsNewPill: boolean
}): {
  slots: PelagoTopBarSlots
  budget: PelagoTopBarBudget
  onHeaderRef: (el: HTMLElement | null) => void
  onStartSlotRef: (el: HTMLDivElement | null) => void
  onEndSlotRef: (el: HTMLDivElement | null) => void
} {
  const ztcSection = useAppStore((s) => s.ztcDashboardSection)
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
        showWhatsNewPill
      }),
    [activeView, headerInnerWidth, multiHost, showWhatsNewPill, ztcSection]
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
