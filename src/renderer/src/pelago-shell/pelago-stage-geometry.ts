// Workspace-stage geometry & responsive breakpoint hooks for PelagoWorkspaceShell.
import type React from 'react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { SYNC_FIT_PANES_EVENT } from '@/constants/terminal'
import { hasVisibleOverlay } from '@/lib/overlay-interaction/visible-overlay'
import { selectActiveTabForWorktree } from '@/store/slices/tabs/active-tab-selection'
import { setPelagoSidebarMode, type PelagoSidebarMode } from './pelago-atelier-preferences'
import { setPelagoProjectsTreeOpen } from './pelago-shell-preferences'
import { useAppStore } from '@/store/index'
import type { AppState } from '@/store/types'

const NARROW_SHELL_QUERY = '(max-width: 899px)'
const WIDE_DRAWER_QUERY = '(min-width: 1280px)'

export function useMediaQueryMatch(query: string, fallback: boolean): boolean {
  const [matches, setMatches] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia(query).matches
      : fallback
  )
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return undefined
    }
    const mq = window.matchMedia(query)
    const onChange = (event: MediaQueryListEvent) => setMatches(event.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [query])
  return matches
}

export function useNarrowShellViewport(): boolean {
  return useMediaQueryMatch(NARROW_SHELL_QUERY, false)
}

export function useWideDrawerViewport(): boolean {
  return useMediaQueryMatch(WIDE_DRAWER_QUERY, false)
}

function selectWorktreeHasVisibleBrowserPane(
  state: AppState,
  worktreeId: string | null,
  enabled: boolean
): boolean {
  if (!enabled || !worktreeId) {
    return false
  }
  const activeTab = selectActiveTabForWorktree(state, worktreeId)
  if (activeTab?.contentType === 'browser') {
    return true
  }
  const groups = state.groupsByWorktree[worktreeId]
  if (groups && groups.length > 0) {
    const unified = state.unifiedTabsByWorktree[worktreeId]
    if (!unified || unified.length === 0) {
      return false
    }
    for (const group of groups) {
      const shownId = group.activeTabId
      if (!shownId) {
        continue
      }
      if (unified.some((tab) => tab.id === shownId && tab.contentType === 'browser')) {
        return true
      }
    }
    return false
  }
  if (state.activeTabType !== 'browser' || !state.activeBrowserTabId) {
    return false
  }
  const legacyTabs = state.browserTabsByWorktree[worktreeId]
  return Boolean(legacyTabs?.some((tab) => tab.id === state.activeBrowserTabId))
}

export function useActiveWorktreeHasVisibleBrowserPane(
  worktreeId: string | null,
  enabled: boolean
): boolean {
  return useAppStore((state) => selectWorktreeHasVisibleBrowserPane(state, worktreeId, enabled))
}

const POPOVER_OPEN_SELECTOR = '[data-slot="popover-content"][data-state="open"]'

export function useNarrowShellEscape({
  enabled,
  onEscape
}: {
  enabled: boolean
  onEscape: () => void
}): void {
  const onEscapeRef = useRef(onEscape)
  useLayoutEffect(() => {
    onEscapeRef.current = onEscape
  }, [onEscape])
  useEffect(() => {
    if (!enabled) {
      return undefined
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key !== 'Escape' ||
        event.defaultPrevented ||
        event.isComposing ||
        event.keyCode === 229
      ) {
        return
      }
      const target = event.target
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        (target instanceof HTMLElement && target.isContentEditable)
      ) {
        return
      }
      if (
        hasVisibleOverlay({ ignoreMatches: '[data-pelago-narrow-drawer]' }) ||
        Array.from(document.querySelectorAll(POPOVER_OPEN_SELECTOR)).some(
          (el) => el instanceof HTMLElement && el.getClientRects().length > 0
        )
      ) {
        return
      }
      event.preventDefault()
      event.stopPropagation()
      onEscapeRef.current()
    }
    document.addEventListener('keydown', onKeyDown, true)
    return () => document.removeEventListener('keydown', onKeyDown, true)
  }, [enabled])
}

function readElementInnerWidth(el: HTMLElement): number {
  const style = window.getComputedStyle(el)
  const padX =
    (Number.parseFloat(style.paddingLeft) || 0) + (Number.parseFloat(style.paddingRight) || 0)
  return Math.round(Math.max(0, el.clientWidth - padX))
}

/** Manages narrow-viewport sidebar and context drawers with automatic reset on resize, Zen Mode, and navigation. */
export function useNarrowShellDrawers({
  narrowMode,
  zenMode,
  activeEntityKey,
  activeWorktreeId
}: {
  narrowMode: boolean
  zenMode: boolean
  activeEntityKey: string
  activeWorktreeId?: string | null
}): {
  drawerOpen: boolean
  setDrawerOpen: React.Dispatch<React.SetStateAction<boolean>>
  narrowContextDrawerOpen: boolean
  setNarrowContextDrawerOpen: React.Dispatch<React.SetStateAction<boolean>>
  closeAllNarrowDrawers: () => void
} {
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [narrowContextDrawerOpen, setNarrowContextDrawerOpen] = useState(false)
  const prevNarrowRef = useRef(narrowMode)
  const initializedNarrowRef = useRef(false)
  useLayoutEffect(() => {
    if (!initializedNarrowRef.current) {
      initializedNarrowRef.current = true
      prevNarrowRef.current = narrowMode
      if (narrowMode) {
        setPelagoProjectsTreeOpen(false)
      }
      return
    }
    if (prevNarrowRef.current && !narrowMode) {
      setDrawerOpen(false)
      setNarrowContextDrawerOpen(false)
    } else if (!prevNarrowRef.current && narrowMode) {
      setPelagoProjectsTreeOpen(false)
    }
    prevNarrowRef.current = narrowMode
  }, [narrowMode])

  const prevEntityRef = useRef(activeEntityKey)
  useEffect(() => {
    if (prevEntityRef.current !== activeEntityKey) {
      prevEntityRef.current = activeEntityKey
      setNarrowContextDrawerOpen(false)
    }
  }, [activeEntityKey])

  const prevWorktreeRef = useRef(activeWorktreeId)
  useEffect(() => {
    if (narrowMode && prevWorktreeRef.current !== activeWorktreeId && activeWorktreeId) {
      setPelagoProjectsTreeOpen(false)
    }
    prevWorktreeRef.current = activeWorktreeId
  }, [activeWorktreeId, narrowMode])

  useEffect(() => {
    if (zenMode) {
      setDrawerOpen(false)
      setNarrowContextDrawerOpen(false)
      if (narrowMode) {
        setPelagoProjectsTreeOpen(false)
      }
    }
  }, [narrowMode, zenMode])

  const closeAllNarrowDrawers = () => {
    setDrawerOpen(false)
    setNarrowContextDrawerOpen(false)
    if (narrowMode) {
      setPelagoProjectsTreeOpen(false)
    }
  }

  return {
    drawerOpen,
    setDrawerOpen,
    narrowContextDrawerOpen,
    setNarrowContextDrawerOpen,
    closeAllNarrowDrawers
  }
}

export function useElementInnerWidth(el: HTMLElement | null): number | null {
  const [width, setWidth] = useState<number | null>(() => (el ? readElementInnerWidth(el) : null))
  useLayoutEffect(() => {
    if (!el) {
      setWidth(null)
      return undefined
    }
    const measure = () => {
      const next = readElementInnerWidth(el)
      setWidth((prev) => (prev === next ? prev : next))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [el])
  return width
}

/** Fires SYNC_FIT_PANES_EVENT whenever shell chrome geometry changes while the terminal workbench is visible. */
export function useSyncFitPanesOnGeometryChange(
  fitGeometryKey: string,
  terminalWorkbenchVisible: boolean
): void {
  const prevKeyRef = useRef(fitGeometryKey)
  useLayoutEffect(() => {
    if (prevKeyRef.current === fitGeometryKey) {
      return
    }
    prevKeyRef.current = fitGeometryKey
    if (terminalWorkbenchVisible) {
      window.dispatchEvent(new CustomEvent(SYNC_FIT_PANES_EVENT))
    }
  }, [fitGeometryKey, terminalWorkbenchVisible])
}

/** Auto-collapses the Company Mode sidebar to 'rail' while inline Projects Tree is open, restoring it on close. */
export function useCompanySidebarTreeAutoCollapse({
  isEngineeringMode,
  showInlineProjectsTree,
  sidebarMode,
  autoCollapsedForTreeRef
}: {
  isEngineeringMode: boolean
  showInlineProjectsTree: boolean
  sidebarMode: PelagoSidebarMode
  autoCollapsedForTreeRef: React.MutableRefObject<boolean>
}): void {
  const prevInlineTreeRef = useRef(showInlineProjectsTree)
  useEffect(() => {
    const wasOpen = prevInlineTreeRef.current
    prevInlineTreeRef.current = showInlineProjectsTree
    if (isEngineeringMode) {
      autoCollapsedForTreeRef.current = false
      return
    }
    if (!wasOpen && showInlineProjectsTree && sidebarMode === 'expanded') {
      autoCollapsedForTreeRef.current = true
      setPelagoSidebarMode('rail')
    } else if (wasOpen && !showInlineProjectsTree && autoCollapsedForTreeRef.current) {
      autoCollapsedForTreeRef.current = false
      if (sidebarMode === 'rail') {
        setPelagoSidebarMode('expanded')
      }
    }
  }, [autoCollapsedForTreeRef, isEngineeringMode, showInlineProjectsTree, sidebarMode])
}
