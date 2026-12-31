// Persisted Cursor-style Engineering IDE 4-pane layout state (Left Explorer, Center Editor, Bottom Terminal Dock, Right AI Agent Panel).
import { useSyncExternalStore } from 'react'

export type PelagoIdeLeftTab = 'explorer' | 'search' | 'source-control' | 'worktrees'
export type PelagoIdeBottomTab = 'terminal' | 'problems' | 'ports' | 'checks'

export type PelagoIdeLayoutState = {
  leftOpen: boolean
  leftTab: PelagoIdeLeftTab
  leftWidth: number
  bottomOpen: boolean
  bottomTab: PelagoIdeBottomTab
  bottomHeight: number
  bottomMaximized: boolean
  rightAgentOpen: boolean
  rightAgentWidth: number
}

const STORAGE_KEY = 'pelago.ideLayout.v1'

const DEFAULT_STATE: PelagoIdeLayoutState = {
  leftOpen: true,
  leftTab: 'explorer',
  leftWidth: 252,
  bottomOpen: true,
  bottomTab: 'terminal',
  bottomHeight: 236,
  bottomMaximized: false,
  rightAgentOpen: true,
  rightAgentWidth: 376
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(value)))
}

const isLeftTab = (v: unknown): v is PelagoIdeLeftTab =>
  v === 'explorer' || v === 'search' || v === 'source-control' || v === 'worktrees'
const isBottomTab = (v: unknown): v is PelagoIdeBottomTab =>
  v === 'terminal' || v === 'problems' || v === 'ports' || v === 'checks'
const isRecord = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v)

function readStoredLayout(): PelagoIdeLayoutState {
  if (typeof window === 'undefined') {
    return DEFAULT_STATE
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) {
      return DEFAULT_STATE
    }
    const parsed: unknown = JSON.parse(raw)
    if (!isRecord(parsed)) {
      return DEFAULT_STATE
    }
    const rec = parsed
    return {
      leftOpen: typeof rec.leftOpen === 'boolean' ? rec.leftOpen : DEFAULT_STATE.leftOpen,
      leftTab: isLeftTab(rec.leftTab) ? rec.leftTab : DEFAULT_STATE.leftTab,
      leftWidth:
        typeof rec.leftWidth === 'number'
          ? clamp(rec.leftWidth, 188, 560)
          : DEFAULT_STATE.leftWidth,
      bottomOpen: typeof rec.bottomOpen === 'boolean' ? rec.bottomOpen : DEFAULT_STATE.bottomOpen,
      bottomTab: isBottomTab(rec.bottomTab) ? rec.bottomTab : DEFAULT_STATE.bottomTab,
      bottomHeight:
        typeof rec.bottomHeight === 'number'
          ? clamp(rec.bottomHeight, 130, 1000)
          : DEFAULT_STATE.bottomHeight,
      bottomMaximized: false,
      rightAgentOpen:
        typeof rec.rightAgentOpen === 'boolean' ? rec.rightAgentOpen : DEFAULT_STATE.rightAgentOpen,
      rightAgentWidth:
        typeof rec.rightAgentWidth === 'number'
          ? clamp(rec.rightAgentWidth, 280, 760)
          : DEFAULT_STATE.rightAgentWidth
    }
  } catch {
    return DEFAULT_STATE
  }
}

export type PelagoIdeKeepAliveTarget = {
  worktreeId: string
  hostId: string | null
}

let cachedState: PelagoIdeLayoutState | null = null
let dedicatedEditorEnabled = false
let dedicatedEditorWorktreeId: string | null = null
let lastActiveIdeTarget: PelagoIdeKeepAliveTarget | null = null
let narrowLeftSheetOpen = false
const listeners = new Set<() => void>()
const dedicatedListeners = new Set<() => void>()
export type PelagoIdeNarrowSheetTarget = 'left' | 'right' | null
export type PelagoIdeNarrowSheetMode = 'open' | 'toggle'
const narrowSheetRequestListeners = new Set<
  (side: PelagoIdeNarrowSheetTarget, mode: PelagoIdeNarrowSheetMode) => void
>()

function getState(): PelagoIdeLayoutState {
  if (cachedState === null) {
    cachedState = readStoredLayout()
  }
  return cachedState
}

function persistAndNotify(next: PelagoIdeLayoutState, persist = true): void {
  cachedState = next
  if (persist && typeof window !== 'undefined') {
    try {
      const { bottomMaximized: _max, ...serializable } = next
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(serializable))
    } catch {
      // Ignore storage quota or private-mode denials.
    }
  }
  for (const listener of listeners) {
    listener()
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function subscribeDedicated(listener: () => void): () => void {
  dedicatedListeners.add(listener)
  return () => dedicatedListeners.delete(listener)
}

export const getPelagoIdeLayoutState = (): PelagoIdeLayoutState => getState()
export const usePelagoIdeLayout = (): PelagoIdeLayoutState =>
  useSyncExternalStore(subscribe, getState, () => DEFAULT_STATE)

export function setPelagoIdeLeftOpen(open: boolean, persist = true): void {
  const cur = getState()
  if (cur.leftOpen !== open) { persistAndNotify({ ...cur, leftOpen: open }, persist) }
}
export function togglePelagoIdeLeftOpen(): void {
  const cur = getState()
  persistAndNotify({ ...cur, leftOpen: !cur.leftOpen })
}
export function setPelagoIdeLeftTab(tab: PelagoIdeLeftTab): void {
  const cur = getState()
  if (cur.leftTab !== tab || !cur.leftOpen) { persistAndNotify({ ...cur, leftOpen: true, leftTab: tab }) }
}
export function setPelagoIdeLeftWidth(width: number, persist = true): void {
  const cur = getState()
  const clamped = clamp(width, 188, 560)
  if (cur.leftWidth !== clamped || persist) { persistAndNotify({ ...cur, leftWidth: clamped }, persist) }
}

export function setPelagoIdeBottomOpen(open: boolean): void {
  const cur = getState()
  if (cur.bottomOpen !== open) {
    persistAndNotify({
      ...cur,
      bottomOpen: open,
      bottomMaximized: open ? cur.bottomMaximized : false
    })
  }
}

export function togglePelagoIdeBottomOpen(): void {
  const cur = getState()
  setPelagoIdeBottomOpen(!cur.bottomOpen)
}

export function setPelagoIdeBottomTab(tab: PelagoIdeBottomTab): void {
  const cur = getState()
  if (cur.bottomTab !== tab || !cur.bottomOpen) {
    persistAndNotify({ ...cur, bottomOpen: true, bottomTab: tab })
  }
}

export function setPelagoIdeBottomHeight(height: number, persist = true): void {
  const cur = getState()
  const clamped = clamp(height, 130, 1000)
  if (cur.bottomHeight !== clamped || persist) {
    persistAndNotify({ ...cur, bottomHeight: clamped }, persist)
  }
}

export function setPelagoIdeBottomMaximized(maximized: boolean): void {
  const cur = getState()
  const nextOpen = maximized ? true : cur.bottomOpen
  if (cur.bottomMaximized !== maximized || cur.bottomOpen !== nextOpen) {
    persistAndNotify({ ...cur, bottomOpen: nextOpen, bottomMaximized: maximized }, false)
  }
}

export function togglePelagoIdeBottomMaximized(): void {
  setPelagoIdeBottomMaximized(!getState().bottomMaximized)
}

export function setPelagoIdeRightAgentOpen(open: boolean): void {
  const cur = getState()
  if (cur.rightAgentOpen !== open) {
    persistAndNotify({ ...cur, rightAgentOpen: open })
  }
}

export function togglePelagoIdeRightAgentOpen(): void {
  const cur = getState()
  persistAndNotify({ ...cur, rightAgentOpen: !cur.rightAgentOpen })
}

export function setPelagoIdeRightAgentWidth(width: number, persist = true): void {
  const cur = getState()
  const clamped = clamp(width, 280, 760)
  if (cur.rightAgentWidth !== clamped || persist) {
    persistAndNotify({ ...cur, rightAgentWidth: clamped }, persist)
  }
}

/** Tracks whether the dedicated top Editor pane currently owns editor tabs for Engineering code workspaces. */
export function setPelagoIdeDedicatedEditorWorktree(
  worktreeId: string | null,
  enabled = worktreeId !== null,
  hostId: string | null = null
): void {
  const nextLastTarget: PelagoIdeKeepAliveTarget | null = worktreeId
    ? lastActiveIdeTarget?.worktreeId === worktreeId && lastActiveIdeTarget.hostId === hostId
      ? lastActiveIdeTarget
      : { worktreeId, hostId }
    : enabled
      ? null
      : lastActiveIdeTarget
  if (
    dedicatedEditorWorktreeId === worktreeId &&
    dedicatedEditorEnabled === enabled &&
    lastActiveIdeTarget === nextLastTarget
  ) {
    return
  }
  dedicatedEditorWorktreeId = worktreeId
  dedicatedEditorEnabled = enabled
  lastActiveIdeTarget = nextLastTarget
  for (const listener of dedicatedListeners) {
    listener()
  }
}

/** Retains the last active Engineering IDE worktree & host so the editor stays CSS-mounted across Company <-> Engineering switches. */
export const usePelagoIdeKeepAliveTarget = (): PelagoIdeKeepAliveTarget | null =>
  useSyncExternalStore(subscribeDedicated, () => lastActiveIdeTarget, () => null)

export function isPelagoIdeDedicatedEditorActive(worktreeId?: string | null): boolean {
  return dedicatedEditorEnabled && (!worktreeId || worktreeId === dedicatedEditorWorktreeId)
}

export function usePelagoIdeDedicatedEditorActive(worktreeId?: string | null): boolean {
  const active = useSyncExternalStore(
    subscribeDedicated,
    () => (dedicatedEditorEnabled ? (dedicatedEditorWorktreeId ?? '') : null),
    () => null
  )
  return active !== null && (!worktreeId || active === worktreeId)
}

/** Reveals the Engineering Mode bottom dock on the Terminal/Browser tab when active for this worktree. */
export function revealPelagoIdeBottomTerminal(worktreeId?: string | null): boolean {
  if (!isPelagoIdeDedicatedEditorActive(worktreeId)) {
    return false
  }
  setPelagoIdeBottomOpen(true)
  setPelagoIdeBottomTab('terminal')
  return true
}

/** Toggles the Engineering Mode bottom integrated terminal dock (opening/switching to Terminal, or collapsing when already shown). */
export function togglePelagoIdeBottomTerminal(worktreeId?: string | null): boolean {
  if (!isPelagoIdeDedicatedEditorActive(worktreeId)) {
    return false
  }
  const cur = getState()
  if (!cur.bottomOpen || cur.bottomTab !== 'terminal') {
    persistAndNotify({ ...cur, bottomOpen: true, bottomTab: 'terminal' })
  } else {
    setPelagoIdeBottomOpen(false)
  }
  return true
}

export function setPelagoIdeNarrowLeftSheetOpen(open: boolean): void {
  if (narrowLeftSheetOpen === open) {
    return
  }
  narrowLeftSheetOpen = open
  for (const listener of dedicatedListeners) {
    listener()
  }
}

/** Requests the narrow-viewport Engineering IDE shell to open, toggle, or close its left/right overlay sheet. */
export function requestPelagoIdeNarrowSheet(
  side: PelagoIdeNarrowSheetTarget,
  mode: PelagoIdeNarrowSheetMode = 'open'
): void {
  for (const listener of narrowSheetRequestListeners) {
    listener(side, mode)
  }
}

export function subscribePelagoIdeNarrowSheetRequests(
  listener: (side: PelagoIdeNarrowSheetTarget, mode: PelagoIdeNarrowSheetMode) => void
): () => void {
  narrowSheetRequestListeners.add(listener)
  return () => narrowSheetRequestListeners.delete(listener)
}

export const usePelagoIdeNarrowLeftSheetOpen = (): boolean =>
  useSyncExternalStore(subscribeDedicated, () => narrowLeftSheetOpen, () => false)

/** True when Engineering Mode's Left Explorer Sidebar is actively displaying FileExplorer (Files or Search). */
export function usePelagoIdeExplorerVisible(): boolean {
  const layout = usePelagoIdeLayout()
  const activeWorktree = useSyncExternalStore(
    subscribeDedicated,
    () => dedicatedEditorWorktreeId,
    () => null
  )
  const narrowLeftOpen = usePelagoIdeNarrowLeftSheetOpen()
  return (
    activeWorktree !== null &&
    (layout.leftOpen || narrowLeftOpen) &&
    (layout.leftTab === 'explorer' || layout.leftTab === 'search')
  )
}

/** True when Engineering Mode's Left Explorer Sidebar is actively displaying Source Control. */
export function usePelagoIdeSourceControlVisible(): boolean {
  const layout = usePelagoIdeLayout()
  const ideWorkspaceActive = usePelagoIdeDedicatedEditorActive()
  const narrowLeftOpen = usePelagoIdeNarrowLeftSheetOpen()
  return (
    ideWorkspaceActive && (layout.leftOpen || narrowLeftOpen) && layout.leftTab === 'source-control'
  )
}
