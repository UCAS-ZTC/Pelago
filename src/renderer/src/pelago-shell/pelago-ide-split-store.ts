// Per-worktree split editor state (left/right panes, tab order, pinned tabs, and active browser tab) disjoint from layout store.
import { useSyncExternalStore } from 'react'

export type PelagoIdeSplitPane = 'left' | 'right'

export type PelagoIdeWorktreeSplitState = {
  splitOpen: boolean
  splitRatio: number
  rightPaneFileIds: string[]
  rightActiveFileId: string | null
  focusedPane: PelagoIdeSplitPane
  leftActiveFileId: string | null
  leftActiveBrowserId: string | null
  tabOrder: string[]
  pinnedTabIds: string[]
}

const STORAGE_KEY = 'pelago.ideSplit.v1'
export const IDE_BROWSER_TAB_PREFIX = 'browser:'
export const IDE_CLIENT_BROWSER_TAB_PREFIX = 'client-browser:'

export const DEFAULT_WORKTREE_SPLIT_STATE: PelagoIdeWorktreeSplitState = {
  splitOpen: false,
  splitRatio: 0.5,
  rightPaneFileIds: [],
  rightActiveFileId: null,
  focusedPane: 'left',
  leftActiveFileId: null,
  leftActiveBrowserId: null,
  tabOrder: [],
  pinnedTabIds: []
}

export const toIdeBrowserTabKey = (browserTabId: string): string => `${IDE_BROWSER_TAB_PREFIX}${browserTabId}`
export const toIdeClientBrowserTabKey = (browserPageId: string): string => `${IDE_CLIENT_BROWSER_TAB_PREFIX}${browserPageId}`

const clampRatio = (value: number): number =>
  Number.isFinite(value) ? Math.max(0.2, Math.min(0.8, Math.round(value * 1000) / 1000)) : 0.5
const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
const asStringList = (v: unknown): string[] =>
  Array.isArray(v) ? [...new Set(v.filter((item): item is string => typeof item === 'string' && item.length > 0))] : []
const arraysEqual = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((item, idx) => item === b[idx])

function sanitizeWorktreeState(raw: unknown): PelagoIdeWorktreeSplitState {
  if (!isRecord(raw)) {
    return DEFAULT_WORKTREE_SPLIT_STATE
  }
  const rightPaneFileIds = asStringList(raw.rightPaneFileIds)
  const splitOpen = raw.splitOpen === true && rightPaneFileIds.length > 0
  const rawActive = typeof raw.rightActiveFileId === 'string' ? raw.rightActiveFileId : null
  const rightActiveFileId = splitOpen
    ? rawActive && rightPaneFileIds.includes(rawActive) ? rawActive : (rightPaneFileIds[0] ?? null)
    : null
  return {
    splitOpen,
    splitRatio: typeof raw.splitRatio === 'number' ? clampRatio(raw.splitRatio) : 0.5,
    rightPaneFileIds,
    rightActiveFileId,
    focusedPane: splitOpen && raw.focusedPane === 'right' ? 'right' : 'left',
    leftActiveFileId: typeof raw.leftActiveFileId === 'string' ? raw.leftActiveFileId : null,
    leftActiveBrowserId: typeof raw.leftActiveBrowserId === 'string' ? raw.leftActiveBrowserId : null,
    tabOrder: asStringList(raw.tabOrder),
    pinnedTabIds: asStringList(raw.pinnedTabIds)
  }
}

function readStoredMap(): Record<string, PelagoIdeWorktreeSplitState> {
  if (typeof window === 'undefined') {
    return {}
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : null
    if (!isRecord(parsed)) {
      return {}
    }
    const result: Record<string, PelagoIdeWorktreeSplitState> = {}
    for (const [key, value] of Object.entries(parsed)) {
      if (key) {
        result[key] = sanitizeWorktreeState(value)
      }
    }
    return result
  } catch {
    return {}
  }
}

let cachedByWorktree: Record<string, PelagoIdeWorktreeSplitState> | null = null
const listeners = new Set<() => void>()
const getMap = (): Record<string, PelagoIdeWorktreeSplitState> => (cachedByWorktree ??= readStoredMap())

function persistAndNotify(nextMap: Record<string, PelagoIdeWorktreeSplitState>, persist = true): void {
  cachedByWorktree = nextMap
  if (persist && typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(nextMap))
    } catch {
      // Ignore storage quota or private-mode denials.
    }
  }
  for (const listener of listeners) {
    listener()
  }
}

function updateWorktreeState(
  worktreeId: string,
  updater: (cur: PelagoIdeWorktreeSplitState) => PelagoIdeWorktreeSplitState,
  persist = true
): void {
  if (!worktreeId) {
    return
  }
  const map = getMap()
  const current = map[worktreeId] ?? DEFAULT_WORKTREE_SPLIT_STATE
  const next = updater(current)
  if (next !== current) {
    persistAndNotify({ ...map, [worktreeId]: next }, persist)
  }
}

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export const getPelagoIdeWorktreeSplitState = (worktreeId: string | null): PelagoIdeWorktreeSplitState =>
  worktreeId ? (getMap()[worktreeId] ?? DEFAULT_WORKTREE_SPLIT_STATE) : DEFAULT_WORKTREE_SPLIT_STATE

export const usePelagoIdeSplitState = (worktreeId: string | null): PelagoIdeWorktreeSplitState =>
  useSyncExternalStore(subscribe, () => getPelagoIdeWorktreeSplitState(worktreeId), () => DEFAULT_WORKTREE_SPLIT_STATE)

export function setPelagoIdeFocusedPane(worktreeId: string, pane: PelagoIdeSplitPane): void {
  updateWorktreeState(worktreeId, (cur) => {
    const resolved = cur.splitOpen ? pane : 'left'
    return cur.focusedPane === resolved ? cur : { ...cur, focusedPane: resolved }
  })
}

export function setPelagoIdeSplitRatio(worktreeId: string, ratio: number, persist = true): void {
  const clamped = clampRatio(ratio)
  updateWorktreeState(worktreeId, (cur) => (cur.splitRatio === clamped && !persist ? cur : { ...cur, splitRatio: clamped }), persist)
}

export function setPelagoIdeLeftActiveFile(worktreeId: string, fileId: string | null): void {
  updateWorktreeState(worktreeId, (cur) => (cur.leftActiveFileId === fileId ? cur : { ...cur, leftActiveFileId: fileId }))
}

export function setPelagoIdeLeftActiveBrowser(worktreeId: string, browserItemKey: string | null): void {
  updateWorktreeState(worktreeId, (cur) =>
    cur.leftActiveBrowserId === browserItemKey ? cur : { ...cur, leftActiveBrowserId: browserItemKey }
  )
}

export function openPelagoIdeSplitRight(worktreeId: string, itemKey: string, currentLeftFileId?: string | null): void {
  if (!worktreeId || !itemKey) {
    return
  }
  updateWorktreeState(worktreeId, (cur) => ({
    ...cur,
    splitOpen: true,
    rightPaneFileIds: cur.rightPaneFileIds.includes(itemKey) ? cur.rightPaneFileIds : [...cur.rightPaneFileIds, itemKey],
    rightActiveFileId: itemKey,
    focusedPane: 'right',
    leftActiveFileId: cur.leftActiveFileId ?? currentLeftFileId ?? null
  }))
}

export const activatePelagoIdeRightTab = (worktreeId: string, itemKey: string): void =>
  openPelagoIdeSplitRight(worktreeId, itemKey)

export function closePelagoIdeRightTab(worktreeId: string, itemKey: string): void {
  updateWorktreeState(worktreeId, (cur) => {
    const index = cur.rightPaneFileIds.indexOf(itemKey)
    if (index === -1) {
      return cur
    }
    const nextIds = cur.rightPaneFileIds.filter((id) => id !== itemKey)
    if (nextIds.length === 0) {
      return { ...cur, splitOpen: false, rightPaneFileIds: [], rightActiveFileId: null, focusedPane: 'left' }
    }
    const rightActiveFileId =
      cur.rightActiveFileId === itemKey ? (nextIds[Math.min(index, nextIds.length - 1)] ?? nextIds[0] ?? null) : cur.rightActiveFileId
    return { ...cur, rightPaneFileIds: nextIds, rightActiveFileId }
  })
}

export function closePelagoIdeRightOthers(worktreeId: string, keepKey: string): void {
  updateWorktreeState(worktreeId, (cur) => {
    const pinnedSet = new Set(cur.pinnedTabIds)
    const nextIds = cur.rightPaneFileIds.filter((id) => id === keepKey || pinnedSet.has(id))
    if (nextIds.length === 0) {
      return { ...cur, splitOpen: false, rightPaneFileIds: [], rightActiveFileId: null, focusedPane: 'left' }
    }
    return {
      ...cur,
      rightPaneFileIds: nextIds,
      rightActiveFileId: cur.rightActiveFileId && nextIds.includes(cur.rightActiveFileId) ? cur.rightActiveFileId : keepKey
    }
  })
}

export function closePelagoIdeRightToRight(worktreeId: string, anchorKey: string): void {
  updateWorktreeState(worktreeId, (cur) => {
    const idx = cur.rightPaneFileIds.indexOf(anchorKey)
    if (idx === -1) {
      return cur
    }
    const pinnedSet = new Set(cur.pinnedTabIds)
    const nextIds = cur.rightPaneFileIds.filter((id, i) => i <= idx || pinnedSet.has(id))
    return { ...cur, rightPaneFileIds: nextIds, rightActiveFileId: cur.rightActiveFileId && nextIds.includes(cur.rightActiveFileId) ? cur.rightActiveFileId : anchorKey }
  })
}

export function closePelagoIdeRightSplit(worktreeId: string): void {
  updateWorktreeState(worktreeId, (cur) =>
    !cur.splitOpen && cur.rightPaneFileIds.length === 0 ? cur : { ...cur, splitOpen: false, rightPaneFileIds: [], rightActiveFileId: null, focusedPane: 'left' }
  )
}

export function reorderPelagoIdeLeftTabs(worktreeId: string, orderedKeys: string[]): void {
  updateWorktreeState(worktreeId, (cur) => {
    const unique = [...new Set(orderedKeys)]
    return arraysEqual(cur.tabOrder, unique) ? cur : { ...cur, tabOrder: unique }
  })
}

export function reorderPelagoIdeRightTabs(worktreeId: string, orderedKeys: string[]): void {
  updateWorktreeState(worktreeId, (cur) => {
    const valid = new Set(cur.rightPaneFileIds)
    const filtered = [...new Set(orderedKeys.filter((id) => valid.has(id)))]
    const next = [...filtered, ...cur.rightPaneFileIds.filter((id) => !filtered.includes(id))]
    return arraysEqual(cur.rightPaneFileIds, next) ? cur : { ...cur, rightPaneFileIds: next }
  })
}

export function togglePelagoIdeTabPin(worktreeId: string, itemKey: string): void {
  updateWorktreeState(worktreeId, (cur) => ({
    ...cur,
    pinnedTabIds: cur.pinnedTabIds.includes(itemKey) ? cur.pinnedTabIds.filter((id) => id !== itemKey) : [...cur.pinnedTabIds, itemKey]
  }))
}

export function reconcilePelagoIdeSplitTabs(worktreeId: string, validKeys: ReadonlySet<string>): void {
  updateWorktreeState(worktreeId, (cur) => {
    const nextRight = cur.rightPaneFileIds.filter((id) => validKeys.has(id))
    const nextOrder = cur.tabOrder.filter((id) => validKeys.has(id))
    const nextPinned = cur.pinnedTabIds.filter((id) => validKeys.has(id))
    const nextLeftFile = cur.leftActiveFileId && validKeys.has(cur.leftActiveFileId) ? cur.leftActiveFileId : null
    const nextLeftBrowser = cur.leftActiveBrowserId && validKeys.has(cur.leftActiveBrowserId) ? cur.leftActiveBrowserId : null
    const nextSplitOpen = cur.splitOpen && nextRight.length > 0
    const nextRightActive = nextSplitOpen ? (nextRight.includes(cur.rightActiveFileId ?? '') ? cur.rightActiveFileId : (nextRight[0] ?? null)) : null
    const nextFocused: PelagoIdeSplitPane = nextSplitOpen ? cur.focusedPane : 'left'
    if (
      arraysEqual(nextRight, cur.rightPaneFileIds) &&
      arraysEqual(nextOrder, cur.tabOrder) &&
      arraysEqual(nextPinned, cur.pinnedTabIds) &&
      nextLeftFile === cur.leftActiveFileId &&
      nextLeftBrowser === cur.leftActiveBrowserId &&
      nextSplitOpen === cur.splitOpen &&
      nextRightActive === cur.rightActiveFileId &&
      nextFocused === cur.focusedPane
    ) {
      return cur
    }
    return {
      ...cur,
      splitOpen: nextSplitOpen,
      rightPaneFileIds: nextRight,
      rightActiveFileId: nextRightActive,
      focusedPane: nextFocused,
      leftActiveFileId: nextLeftFile,
      leftActiveBrowserId: nextLeftBrowser,
      tabOrder: nextOrder,
      pinnedTabIds: nextPinned
    }
  })
}

export function resetPelagoIdeSplitStoreForTesting(): void {
  cachedByWorktree = {}
  if (typeof window !== 'undefined') {
    window.localStorage.removeItem(STORAGE_KEY)
  }
  for (const listener of listeners) {
    listener()
  }
}

export {
  getPelagoIdeFocusedFileId,
  isIdeBrowserTabKey,
  resolvePelagoIdeFocusedFileId,
  usePelagoIdeFocusedFileId
} from './pelago-ide-focused-file'
