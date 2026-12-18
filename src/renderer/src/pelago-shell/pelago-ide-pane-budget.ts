// Dynamic viewport width clamping for the 4-pane Engineering IDE, IDE panel command routing, and shell chrome action hook.
import { useEffect, useRef, useState } from 'react'
import { useAppStore } from '@/store/index'
import {
  setPelagoDrawerOverride,
  setPelagoSidebarMode,
  type PelagoSidebarMode
} from './pelago-atelier-preferences'
import {
  isPelagoIdeDedicatedEditorActive,
  requestPelagoIdeNarrowSheet,
  setPelagoIdeBottomTab,
  setPelagoIdeLeftOpen,
  setPelagoIdeLeftTab,
  subscribePelagoIdeNarrowSheetRequests,
  togglePelagoIdeLeftOpen,
  togglePelagoIdeRightAgentOpen,
  type PelagoIdeLayoutState
} from './pelago-ide-layout-store'
import {
  computePelagoIdeWidthBudget,
  IDE_COMPACT_VIEWPORT_MAX_WIDTH,
  type PelagoIdeWidthBudget
} from './pelago-ide-width-budget'
import { setPelagoProjectsTreeOpen } from './pelago-shell-preferences'

export { computePelagoIdeWidthBudget, IDE_COMPACT_VIEWPORT_MAX_WIDTH }

let activeLeftSidebarToggleHandler: (() => void) | null = null

export function registerPelagoLeftSidebarToggle(handler: () => void): () => void {
  activeLeftSidebarToggleHandler = handler
  return () => {
    if (activeLeftSidebarToggleHandler === handler) {
      activeLeftSidebarToggleHandler = null
    }
  }
}

export function invokePelagoLeftSidebarToggle(): boolean {
  if (!activeLeftSidebarToggleHandler) {
    return false
  }
  activeLeftSidebarToggleHandler()
  return true
}

export function usePelagoIdeWidthBudget(
  ideLayout: PelagoIdeLayoutState,
  enabled: boolean
): PelagoIdeWidthBudget {
  const [viewportWidth, setViewportWidth] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1440
  )
  const autoCollapsedLeftRef = useRef(false)
  const wasCompactRef = useRef(false)

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') {
      return undefined
    }
    const onResize = () => setViewportWidth(window.innerWidth)
    onResize()
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [enabled])

  const isCompactViewport = viewportWidth <= IDE_COMPACT_VIEWPORT_MAX_WIDTH

  useEffect(() => {
    if (!enabled) {
      wasCompactRef.current = false
      autoCollapsedLeftRef.current = false
      return
    }
    const enteredCompact = isCompactViewport && !wasCompactRef.current
    const leftCompact = !isCompactViewport && wasCompactRef.current
    wasCompactRef.current = isCompactViewport

    if (enteredCompact && ideLayout.leftOpen && ideLayout.rightAgentOpen) {
      autoCollapsedLeftRef.current = true
      setPelagoIdeLeftOpen(false, false)
    } else if (isCompactViewport && ideLayout.leftOpen && autoCollapsedLeftRef.current) {
      autoCollapsedLeftRef.current = false
    } else if (leftCompact && autoCollapsedLeftRef.current) {
      autoCollapsedLeftRef.current = false
      if (!ideLayout.leftOpen) {
        setPelagoIdeLeftOpen(true, false)
      }
    }
  }, [enabled, ideLayout.leftOpen, ideLayout.rightAgentOpen, isCompactViewport])

  return computePelagoIdeWidthBudget(ideLayout, viewportWidth)
}

/** Routes RightSidebar/Explorer/Search/Git/Checks/Ports shortcuts to the 4-pane Engineering IDE when active. */
export function runPelagoIdeSidebarCommand(
  command: 'right' | 'explorer' | 'search' | 'source-control' | 'checks' | 'ports',
  worktreeId: string | null
): boolean {
  if (!isPelagoIdeDedicatedEditorActive(worktreeId)) {
    return false
  }
  if (command === 'right') {
    togglePelagoIdeRightAgentOpen()
  } else if (command === 'search') {
    useAppStore.getState().showRightSidebarSearch()
    setPelagoIdeLeftTab('search')
  } else if (command === 'explorer' || command === 'source-control') {
    setPelagoIdeLeftTab(command)
    requestPelagoIdeNarrowSheet('left')
  } else {
    setPelagoIdeBottomTab(command)
  }
  return true
}

export function wrapPelagoIdeSidebarAction(
  command: string,
  worktreeId: string | null,
  fallback: () => void
): () => void {
  return () => {
    if (
      (command === 'right' ||
        command === 'explorer' ||
        command === 'search' ||
        command === 'source-control' ||
        command === 'checks' ||
        command === 'ports') &&
      runPelagoIdeSidebarCommand(command, worktreeId)
    ) {
      return
    }
    fallback()
  }
}

export function usePelagoShellChromeActions({
  narrowMode,
  wideDrawerViewport,
  isEngineeringMode,
  sidebarMode,
  desktopContextDrawerOpen,
  showCursorIdeChrome,
  autoCollapsedForTreeRef,
  setDrawerOpen,
  setNarrowContextDrawerOpen
}: {
  narrowMode: boolean
  wideDrawerViewport: boolean
  isEngineeringMode: boolean
  sidebarMode: PelagoSidebarMode
  desktopContextDrawerOpen: boolean
  showCursorIdeChrome: boolean
  autoCollapsedForTreeRef: React.MutableRefObject<boolean>
  setDrawerOpen: React.Dispatch<React.SetStateAction<boolean>>
  setNarrowContextDrawerOpen: React.Dispatch<React.SetStateAction<boolean>>
}): {
  narrowIdeSheet: 'left' | 'right' | null
  setNarrowIdeSheet: React.Dispatch<React.SetStateAction<'left' | 'right' | null>>
  handleManualSidebarMode: (next: PelagoSidebarMode) => void
  handleToggleSidebar: () => void
  handleToggleNarrowIdeSheet: (side: 'left' | 'right') => void
  handleToggleContextDrawer: () => void
  handleToggleProjectsTree: (next: boolean) => void
  handleNarrowEscape: (flags: {
    showContextDrawer: boolean
    drawerOpen: boolean
    showNarrowProjectsTree: boolean
  }) => void
} {
  const [rawNarrowIdeSheet, setNarrowIdeSheet] = useState<'left' | 'right' | null>(null)
  const narrowIdeSheet = narrowMode && showCursorIdeChrome ? rawNarrowIdeSheet : null

  useEffect(
    () =>
      subscribePelagoIdeNarrowSheetRequests((side) => {
        if (!narrowMode || !showCursorIdeChrome) {
          return
        }
        if (side !== null) {
          setDrawerOpen(false)
        }
        setNarrowIdeSheet(side)
      }),
    [narrowMode, setDrawerOpen, showCursorIdeChrome]
  )

  const handleManualSidebarMode = (next: PelagoSidebarMode) => {
    autoCollapsedForTreeRef.current = false
    setPelagoSidebarMode(next)
  }

  const handleToggleSidebar = () => {
    if (narrowMode) {
      setNarrowIdeSheet(null)
      setDrawerOpen((prev) => !prev)
      return
    }
    if (isEngineeringMode) {
      togglePelagoIdeLeftOpen()
      return
    }
    autoCollapsedForTreeRef.current = false
    setPelagoSidebarMode(sidebarMode === 'expanded' ? 'rail' : 'expanded')
  }

  const toggleSidebarRef = useRef(handleToggleSidebar)
  toggleSidebarRef.current = handleToggleSidebar
  useEffect(() => registerPelagoLeftSidebarToggle(() => toggleSidebarRef.current()), [])

  const handleToggleNarrowIdeSheet = (side: 'left' | 'right') => {
    setDrawerOpen(false)
    setNarrowIdeSheet((prev) => (prev === side ? null : side))
  }

  const handleToggleContextDrawer = () => {
    if (narrowMode) {
      setNarrowContextDrawerOpen((prev) => !prev)
      return
    }
    const nextOpen = !desktopContextDrawerOpen
    setPelagoDrawerOverride(nextOpen === wideDrawerViewport ? 'auto' : nextOpen ? 'open' : 'closed')
  }

  const handleToggleProjectsTree = (next: boolean) => {
    if (next && !useAppStore.getState().sidebarOpen) {
      useAppStore.getState().setSidebarOpen(true)
    }
    if (isEngineeringMode) {
      if (next) {
        setPelagoIdeLeftTab('worktrees')
        if (narrowMode) {
          setDrawerOpen(false)
          setNarrowIdeSheet('left')
        }
      }
      return
    }
    if (!narrowMode) {
      if (next && sidebarMode === 'expanded') {
        autoCollapsedForTreeRef.current = true
        setPelagoSidebarMode('rail')
      } else if (!next && autoCollapsedForTreeRef.current && sidebarMode === 'rail') {
        autoCollapsedForTreeRef.current = false
        setPelagoSidebarMode('expanded')
      }
    }
    setPelagoProjectsTreeOpen(next)
  }

  return {
    narrowIdeSheet,
    setNarrowIdeSheet,
    handleManualSidebarMode,
    handleToggleSidebar,
    handleToggleNarrowIdeSheet,
    handleToggleContextDrawer,
    handleToggleProjectsTree,
    handleNarrowEscape: (flags: {
      showContextDrawer: boolean
      drawerOpen: boolean
      showNarrowProjectsTree: boolean
    }) => {
      if (narrowIdeSheet !== null) {
        setNarrowIdeSheet(null)
      } else if (flags.showContextDrawer) {
        setNarrowContextDrawerOpen(false)
      } else if (flags.drawerOpen) {
        setDrawerOpen(false)
      } else if (flags.showNarrowProjectsTree) {
        setPelagoProjectsTreeOpen(false)
      }
    }
  }
}
