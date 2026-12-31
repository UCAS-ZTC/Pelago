// Dynamic viewport width clamping for the 4-pane Engineering IDE, IDE panel command routing, and shell chrome action hook.
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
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

let activeLeftSidebarToggleHandler: (() => boolean) | null = null

/** The handler answers whether it had anything on screen to toggle. */
export function registerPelagoLeftSidebarToggle(handler: () => boolean): () => void {
  activeLeftSidebarToggleHandler = handler
  return () => {
    if (activeLeftSidebarToggleHandler === handler) {
      activeLeftSidebarToggleHandler = null
    }
  }
}

export function invokePelagoLeftSidebarToggle(): boolean {
  return activeLeftSidebarToggleHandler?.() ?? false
}

export function usePelagoIdeWidthBudget(
  ideLayout: PelagoIdeLayoutState,
  enabled: boolean,
  reservedWidth = 0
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

  const effectiveViewportWidth = Math.max(0, viewportWidth - Math.max(0, reservedWidth))
  const isCompactViewport = effectiveViewportWidth <= IDE_COMPACT_VIEWPORT_MAX_WIDTH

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

  return computePelagoIdeWidthBudget(ideLayout, viewportWidth, reservedWidth)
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
  zenMode = false,
  wideDrawerViewport,
  isEngineeringMode,
  sidebarMode,
  desktopContextDrawerOpen,
  showCursorIdeChrome,
  drawerOpen = false,
  narrowContextDrawerOpen = false,
  autoCollapsedForTreeRef,
  setDrawerOpen,
  setNarrowContextDrawerOpen
}: {
  narrowMode: boolean
  zenMode?: boolean
  wideDrawerViewport: boolean
  isEngineeringMode: boolean
  sidebarMode: PelagoSidebarMode
  desktopContextDrawerOpen: boolean
  showCursorIdeChrome: boolean
  drawerOpen?: boolean
  narrowContextDrawerOpen?: boolean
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

  useLayoutEffect(() => {
    if (!narrowMode || zenMode || !showCursorIdeChrome) {
      setNarrowIdeSheet(null)
    }
  }, [narrowMode, showCursorIdeChrome, zenMode])

  useEffect(
    () =>
      subscribePelagoIdeNarrowSheetRequests((side) => {
        if (!narrowMode || !showCursorIdeChrome) {
          return
        }
        if (side !== null) {
          setDrawerOpen(false)
          setNarrowContextDrawerOpen(false)
          setPelagoProjectsTreeOpen(false)
        }
        setNarrowIdeSheet(side)
      }),
    [narrowMode, setDrawerOpen, setNarrowContextDrawerOpen, showCursorIdeChrome]
  )

  const handleManualSidebarMode = (next: PelagoSidebarMode) => {
    autoCollapsedForTreeRef.current = false
    setPelagoSidebarMode(next)
  }

  const handleToggleSidebar = () => {
    if (narrowMode) {
      const next = !drawerOpen
      if (next) {
        setNarrowIdeSheet(null)
        setNarrowContextDrawerOpen(false)
        setPelagoProjectsTreeOpen(false)
      }
      setDrawerOpen(next)
      return
    }
    if (isEngineeringMode) {
      togglePelagoIdeLeftOpen()
      return
    }
    autoCollapsedForTreeRef.current = false
    setPelagoSidebarMode(sidebarMode === 'expanded' ? 'rail' : 'expanded')
  }

  const toggleShownSidebar = (): boolean => {
    // Beside a rail page the editor's own left pane is hidden; the caller brings the workspace list back instead.
    if (!narrowMode && isEngineeringMode && useAppStore.getState().activeView !== 'terminal') {
      return false
    }
    handleToggleSidebar()
    return true
  }
  const toggleSidebarRef = useRef(toggleShownSidebar)
  toggleSidebarRef.current = toggleShownSidebar
  useEffect(() => registerPelagoLeftSidebarToggle(() => toggleSidebarRef.current()), [])

  const handleToggleNarrowIdeSheet = (side: 'left' | 'right') => {
    const next = narrowIdeSheet === side ? null : side
    if (next !== null) {
      setDrawerOpen(false)
      setNarrowContextDrawerOpen(false)
      setPelagoProjectsTreeOpen(false)
    }
    setNarrowIdeSheet(next)
  }

  const handleToggleContextDrawer = () => {
    if (narrowMode) {
      const next = !narrowContextDrawerOpen
      if (next) {
        setDrawerOpen(false)
        setNarrowIdeSheet(null)
        setPelagoProjectsTreeOpen(false)
      }
      setNarrowContextDrawerOpen(next)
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
          setNarrowContextDrawerOpen(false)
          setNarrowIdeSheet('left')
        }
      }
      return
    }
    if (narrowMode) {
      if (next) {
        setDrawerOpen(false)
        setNarrowContextDrawerOpen(false)
        setNarrowIdeSheet(null)
      }
    } else if (next && sidebarMode === 'expanded') {
      autoCollapsedForTreeRef.current = true
      setPelagoSidebarMode('rail')
    } else if (!next && autoCollapsedForTreeRef.current && sidebarMode === 'rail') {
      autoCollapsedForTreeRef.current = false
      setPelagoSidebarMode('expanded')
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
