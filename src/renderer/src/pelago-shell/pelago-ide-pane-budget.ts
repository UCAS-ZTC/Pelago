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
  setPelagoIdeLeftTab,
  subscribePelagoIdeNarrowSheetRequests,
  togglePelagoIdeLeftOpen,
  togglePelagoIdeRightAgentOpen,
  type PelagoIdeLayoutState
} from './pelago-ide-layout-store'
import { setPelagoProjectsTreeOpen } from './pelago-shell-preferences'

const MIN_CENTER_WIDTH = 320
const MIN_LEFT_WIDTH = 188
const MAX_LEFT_WIDTH = 420
const MIN_RIGHT_WIDTH = 280
const MAX_RIGHT_WIDTH = 560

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
): {
  leftWidth: number
  rightWidth: number
  maxLeftWidth: number
  maxRightWidth: number
} {
  const [viewportWidth, setViewportWidth] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1440
  )

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') {
      return undefined
    }
    const onResize = () => setViewportWidth(window.innerWidth)
    onResize()
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [enabled])

  const available = Math.max(0, viewportWidth - MIN_CENTER_WIDTH)
  const leftOpen = ideLayout.leftOpen
  const rightOpen = ideLayout.rightAgentOpen

  let leftWidth = ideLayout.leftWidth
  let rightWidth = ideLayout.rightAgentWidth

  if (leftOpen && rightOpen && leftWidth + rightWidth > available) {
    const excess = leftWidth + rightWidth - available
    const rightSlack = Math.max(0, rightWidth - MIN_RIGHT_WIDTH)
    const takeRight = Math.min(rightSlack, Math.ceil(excess * 0.6))
    rightWidth -= takeRight
    const leftSlack = Math.max(0, leftWidth - MIN_LEFT_WIDTH)
    const takeLeft = Math.min(leftSlack, excess - takeRight)
    leftWidth -= takeLeft
    if (leftWidth + rightWidth > available) {
      const ratio = available / Math.max(1, leftWidth + rightWidth)
      leftWidth = Math.max(160, Math.floor(leftWidth * ratio))
      rightWidth = Math.max(220, Math.floor(rightWidth * ratio))
    }
  } else if (leftOpen && !rightOpen) {
    leftWidth = Math.min(leftWidth, Math.max(MIN_LEFT_WIDTH, available))
  } else if (rightOpen && !leftOpen) {
    rightWidth = Math.min(rightWidth, Math.max(MIN_RIGHT_WIDTH, available))
  }

  const maxLeftWidth = Math.min(
    MAX_LEFT_WIDTH,
    Math.max(MIN_LEFT_WIDTH, available - (rightOpen ? rightWidth : 0))
  )
  const maxRightWidth = Math.min(
    MAX_RIGHT_WIDTH,
    Math.max(MIN_RIGHT_WIDTH, available - (leftOpen ? leftWidth : 0))
  )

  return { leftWidth, rightWidth, maxLeftWidth, maxRightWidth }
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
