// Persisted Org Panel state, search-jump context, balanced pyramid row chunking, and canvas mutation status store.
import { createContext, useContext, useEffect, useState, useSyncExternalStore } from 'react'
import type { PelagoDepartmentRecord } from '../../../../shared/ztc-bots/pelago-department-schema'
import type { PelagoOrgRailTab } from './pelago-org-rail-navigation'

export const ORG_PANEL_STATE_STORAGE_KEY = 'pelago.orgPanelState.v1'

export type PersistedOrgPanelState = {
  viewMode: 'pyramid' | 'list'
  zoom: number
  autoFit: boolean
  collapsedDeptIds: string[]
  railTab: PelagoOrgRailTab
}

const DEFAULT_ORG_PANEL_STATE: PersistedOrgPanelState = {
  viewMode: 'pyramid',
  zoom: 1,
  autoFit: true,
  collapsedDeptIds: [],
  railTab: 'overview'
}

function isValidRailTab(value: unknown): value is PelagoOrgRailTab {
  return value === 'overview' || value === 'approvals' || value === 'finops'
}

export function loadPersistedOrgPanelState(): PersistedOrgPanelState {
  if (typeof window === 'undefined') {
    return DEFAULT_ORG_PANEL_STATE
  }
  try {
    const raw = window.localStorage.getItem(ORG_PANEL_STATE_STORAGE_KEY)
    if (!raw) {
      return DEFAULT_ORG_PANEL_STATE
    }
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') {
      return DEFAULT_ORG_PANEL_STATE
    }
    const record = parsed as Record<string, unknown>
    const viewMode = record.viewMode === 'list' ? 'list' : 'pyramid'
    const zoom =
      typeof record.zoom === 'number' && Number.isFinite(record.zoom)
        ? Math.min(1.4, Math.max(0.35, record.zoom))
        : 1
    const autoFit = typeof record.autoFit === 'boolean' ? record.autoFit : true
    const collapsedDeptIds = Array.isArray(record.collapsedDeptIds)
      ? record.collapsedDeptIds.filter((id): id is string => typeof id === 'string')
      : []
    const railTab = isValidRailTab(record.railTab) ? record.railTab : 'overview'
    return { viewMode, zoom, autoFit, collapsedDeptIds, railTab }
  } catch {
    return DEFAULT_ORG_PANEL_STATE
  }
}

export function savePersistedOrgPanelState(state: PersistedOrgPanelState): void {
  if (typeof window === 'undefined') {
    return
  }
  try {
    window.localStorage.setItem(ORG_PANEL_STATE_STORAGE_KEY, JSON.stringify(state))
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}

export function usePersistedOrgPanelState(initialRailTabOverride?: PelagoOrgRailTab) {
  const [persistedInit] = useState(() => loadPersistedOrgPanelState())
  const [viewMode, setViewMode] = useState<'pyramid' | 'list'>(persistedInit.viewMode)
  const [zoom, setZoom] = useState(persistedInit.zoom)
  const [autoFit, setAutoFit] = useState(persistedInit.autoFit)
  const [collapsedDeptIds, setCollapsedDeptIds] = useState<Set<string>>(
    () => new Set(persistedInit.collapsedDeptIds)
  )
  const [railTab, setRailTab] = useState<PelagoOrgRailTab>(
    () => initialRailTabOverride ?? persistedInit.railTab
  )

  useEffect(() => {
    savePersistedOrgPanelState({
      viewMode,
      zoom,
      autoFit,
      collapsedDeptIds: [...collapsedDeptIds],
      railTab
    })
  }, [autoFit, collapsedDeptIds, railTab, viewMode, zoom])

  return {
    viewMode,
    setViewMode,
    zoom,
    setZoom,
    autoFit,
    setAutoFit,
    collapsedDeptIds,
    setCollapsedDeptIds,
    railTab,
    setRailTab
  }
}

export type PelagoOrgSearchJumpTarget =
  | { kind: 'bot'; id: string; nonce: number }
  | { kind: 'dept'; id: string; nonce: number }

export type PelagoOrgSearchJumpContextValue = {
  selectedJump: PelagoOrgSearchJumpTarget | null
  matchedBotIds: ReadonlySet<string>
  matchedDeptIds: ReadonlySet<string>
}

const EMPTY_STRING_SET: ReadonlySet<string> = new Set()

const DEFAULT_SEARCH_JUMP_CONTEXT: PelagoOrgSearchJumpContextValue = {
  selectedJump: null,
  matchedBotIds: EMPTY_STRING_SET,
  matchedDeptIds: EMPTY_STRING_SET
}

export const PelagoOrgSearchJumpContext = createContext<PelagoOrgSearchJumpContextValue>(
  DEFAULT_SEARCH_JUMP_CONTEXT
)

export function usePelagoOrgSearchJump(): PelagoOrgSearchJumpContextValue {
  return useContext(PelagoOrgSearchJumpContext)
}

export function collectAncestorDeptIds(
  startDeptId: string | null | undefined,
  departments: readonly PelagoDepartmentRecord[]
): string[] {
  if (!startDeptId) {
    return []
  }
  const byId = new Map(departments.map((d) => [d.deptId, d]))
  const visited = new Set<string>()
  const ancestors: string[] = []
  let current: string | null = startDeptId
  while (current && !visited.has(current)) {
    visited.add(current)
    const dept = byId.get(current)
    if (!dept) {
      break
    }
    ancestors.push(dept.deptId)
    current = dept.parentDeptId
  }
  return ancestors
}

export function chunkBalancedPyramidRows<T>(items: readonly T[], maxPerRow: number): T[][] {
  if (items.length === 0) {
    return []
  }
  const limit = Math.max(1, Math.floor(maxPerRow))
  if (items.length <= limit) {
    return [[...items]]
  }
  const rowCount = Math.ceil(items.length / limit)
  const baseSize = Math.floor(items.length / rowCount)
  const remainder = items.length % rowCount
  const rows: T[][] = []
  let cursor = 0
  for (let row = 0; row < rowCount; row += 1) {
    const size = baseSize + (row < remainder ? 1 : 0)
    rows.push(items.slice(cursor, cursor + size))
    cursor += size
  }
  return rows
}

const mutatingCountByHost = new Map<string, number>()
const mutatingListeners = new Set<() => void>()

export function setPelagoOrgCanvasMutating(hostId: string, active: boolean): void {
  const prev = mutatingCountByHost.get(hostId) ?? 0
  const next = active ? prev + 1 : Math.max(0, prev - 1)
  if (next === prev) {
    return
  }
  if (next === 0) {
    mutatingCountByHost.delete(hostId)
  } else {
    mutatingCountByHost.set(hostId, next)
  }
  for (const listener of mutatingListeners) {
    listener()
  }
}

function subscribeMutating(listener: () => void): () => void {
  mutatingListeners.add(listener)
  return () => mutatingListeners.delete(listener)
}

export function usePelagoOrgCanvasMutating(hostId: string): boolean {
  return useSyncExternalStore(
    subscribeMutating,
    () => (mutatingCountByHost.get(hostId) ?? 0) > 0,
    () => false
  )
}
