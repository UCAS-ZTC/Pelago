// Pure layout visibility, width-reserve, and geometry-key derivation for PelagoWorkspaceShell.
import type { AppChromeLayout } from '@/app-shell/chrome/use-app-chrome-layout'
import type { PelagoIdeLayoutState } from './pelago-ide-layout-store'

export type PelagoBaseVisibility = {
  showContextDrawer: boolean
  isCodeProjectView: boolean
  isEngineeringCodeView: boolean
  showCursorIdeChrome: boolean
  showCursorIdeLayout: boolean
  showDedicatedIdeEditor: boolean
  showWelcomeHub: boolean
  showProjectsTree: boolean
  showNarrowProjectsTree: boolean
  showInlineProjectsTree: boolean
  showInlineContextDrawer: boolean
  showDesktopRightSidebar: boolean
  showNarrowRightSidebar: boolean
  showDesktopSidebar: boolean
}

export function computePelagoBaseVisibility(input: {
  layout: Pick<AppChromeLayout, 'activeView' | 'zenMode' | 'sidebarOpen' | 'creationLayoutActive'> &
    Partial<Pick<AppChromeLayout, 'rightSidebarOpen' | 'rightSidebarTab'>>
  isEngineeringMode: boolean
  narrowMode: boolean
  projectsTreeOpen: boolean
  hasContextEntity: boolean
  contextDrawerOpen: boolean
  activeWorktreeId: string | null
  hasBotOrGroup: boolean
  showVaultRightSidebar: boolean
  sidebarMode: string
}): PelagoBaseVisibility {
  const {
    layout,
    isEngineeringMode,
    narrowMode,
    projectsTreeOpen,
    hasContextEntity,
    contextDrawerOpen,
    activeWorktreeId,
    hasBotOrGroup,
    showVaultRightSidebar,
    sidebarMode
  } = input

  const showContextDrawer = !layout.zenMode && hasContextEntity && contextDrawerOpen
  const isCodeProjectView = layout.activeView === 'terminal' && !hasBotOrGroup
  const isEngineeringCodeView = isEngineeringMode && isCodeProjectView
  const showCursorIdeChrome = isEngineeringCodeView && !layout.zenMode
  // Always retain the 4-zone Engineering IDE shell even when no workspace is active.
  const showCursorIdeLayout = showCursorIdeChrome
  const showDedicatedIdeEditor = isEngineeringCodeView && Boolean(activeWorktreeId)
  const showWelcomeHub = showCursorIdeLayout && !activeWorktreeId && !layout.creationLayoutActive

  const showProjectsTree =
    !layout.zenMode && !isEngineeringMode && isCodeProjectView && projectsTreeOpen && layout.sidebarOpen
  const showNarrowProjectsTree = showProjectsTree && narrowMode
  const showInlineProjectsTree = showProjectsTree && !narrowMode
  const showInlineContextDrawer = showContextDrawer && !narrowMode
  const showWorkersRightSidebar =
    isEngineeringMode &&
    !hasBotOrGroup &&
    layout.rightSidebarOpen === true &&
    layout.rightSidebarTab === 'bot-activity'
  const showBotChatsRightSidebar =
    hasBotOrGroup &&
    layout.rightSidebarOpen === true &&
    layout.rightSidebarTab === 'bot-chats'
  const rightSidebarAllowed =
    (!isEngineeringMode && !hasBotOrGroup) ||
    showVaultRightSidebar ||
    showWorkersRightSidebar ||
    showBotChatsRightSidebar
  const showDesktopRightSidebar = !narrowMode && rightSidebarAllowed
  const showNarrowRightSidebar =
    narrowMode && !layout.zenMode && layout.rightSidebarOpen === true && rightSidebarAllowed
  // Auto-hide the company desktop sidebar while Settings is open so Settings' own sidebar has full breathing room.
  const showDesktopSidebar =
    !layout.zenMode &&
    !narrowMode &&
    !isEngineeringMode &&
    layout.activeView !== 'settings' &&
    sidebarMode !== 'hidden'

  return {
    showContextDrawer,
    isCodeProjectView,
    isEngineeringCodeView,
    showCursorIdeChrome,
    showCursorIdeLayout,
    showDedicatedIdeEditor,
    showWelcomeHub,
    showProjectsTree,
    showNarrowProjectsTree,
    showInlineProjectsTree,
    showInlineContextDrawer,
    showDesktopRightSidebar,
    showNarrowRightSidebar,
    showDesktopSidebar
  }
}

export function computePelagoStageMetrics(input: {
  visibility: PelagoBaseVisibility
  layout: Pick<AppChromeLayout, 'zenMode' | 'sidebarWidth'>
  isEngineeringMode: boolean
  narrowMode: boolean
  sidebarMode: string
  ideLayout: PelagoIdeLayoutState
  ideLeftWidth: number
  hasAgentPanelMounted: boolean
  ideStatusBarRendered: boolean
}): {
  isFramedStage: boolean
  needsLeftStageMargin: boolean
  siblingReservePx: number
  rightSidebarMaxWidth: string
  fitGeometryKey: string
} {
  const {
    visibility,
    layout,
    isEngineeringMode,
    narrowMode,
    sidebarMode,
    ideLayout,
    ideLeftWidth,
    hasAgentPanelMounted,
    ideStatusBarRendered
  } = input
  const isFramedStage = !layout.zenMode && !isEngineeringMode
  const needsLeftStageMargin =
    !layout.zenMode && !visibility.showDesktopSidebar && !visibility.showInlineProjectsTree
  const ideLeftReservePx =
    visibility.showCursorIdeLayout && !narrowMode && ideLayout.leftOpen ? ideLeftWidth : 0
  const ideAgentReservePx =
    visibility.showCursorIdeLayout && hasAgentPanelMounted && !narrowMode && ideLayout.rightAgentOpen
      ? 280
      : 0
  const siblingReservePx =
    (visibility.showInlineProjectsTree ? layout.sidebarWidth + 8 : 0) +
    (visibility.showInlineContextDrawer ? 288 : 0) +
    ideLeftReservePx +
    ideAgentReservePx
  const rightSidebarMaxWidth = `max(220px, calc(100% - ${320 + siblingReservePx}px))`
  const ideFitKey = visibility.showCursorIdeChrome
    ? `${visibility.showCursorIdeLayout}:${ideLayout.leftOpen}:${ideLayout.leftWidth}|${ideLayout.bottomOpen}:${ideLayout.bottomTab}:${ideLayout.bottomHeight}:${ideLayout.bottomMaximized}|${ideLayout.rightAgentOpen}:${ideLayout.rightAgentWidth}`
    : 'off'
  const fitGeometryKey = `${visibility.showDesktopSidebar ? sidebarMode : 'hidden'}|${visibility.showInlineProjectsTree}|${visibility.showInlineContextDrawer}|${visibility.showDesktopRightSidebar}|${layout.zenMode}|${isEngineeringMode}|${ideFitKey}|${ideStatusBarRendered}`

  return {
    isFramedStage,
    needsLeftStageMargin,
    siblingReservePx,
    rightSidebarMaxWidth,
    fitGeometryKey
  }
}
