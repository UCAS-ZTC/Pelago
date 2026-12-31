// Primary navigation sidebar slot switching between Engineering Mode's narrow IDE drawer and Company Mode's roster sidebar.
import type { AppChromeLayout } from '@/app-shell/chrome/use-app-chrome-layout'
import { useAppStore } from '@/store/index'
import type { Bot } from '../../../shared/bot-types'
import type { BotGroup } from '../../../shared/bots/bot-group'
import type { ExecutionHostId } from '../../../shared/execution-host/execution-host'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import type { PelagoSidebarMode } from './pelago-atelier-preferences'
import { PelagoCompanySidebar } from './PelagoCompanySidebar'
import { PelagoEngineeringNarrowDrawer } from './PelagoEngineeringNarrowDrawer'

export function PelagoPrimarySidebarSlot({
  inDrawer,
  isEngineeringMode,
  isWebClient,
  layout,
  sidebarMode,
  projectsTreeOpen,
  appVersion,
  statusBarRendered,
  hostId,
  bots,
  groups,
  departments,
  deptNameById,
  activeBot,
  activeGroup,
  onAfterNavigate,
  onChangeMode,
  onToggleProjectsTree,
  onOpenWhatsNew,
  onOpenFeedback
}: {
  inDrawer: boolean
  isEngineeringMode: boolean
  isWebClient: boolean
  layout: AppChromeLayout
  sidebarMode: PelagoSidebarMode
  projectsTreeOpen: boolean
  appVersion: string
  statusBarRendered: boolean
  hostId: ExecutionHostId
  bots: readonly Bot[]
  groups: readonly BotGroup[]
  departments?: readonly PelagoDepartmentRecord[]
  deptNameById: ReadonlyMap<string, string>
  activeBot: Bot | null
  activeGroup: BotGroup | null
  onAfterNavigate?: () => void
  onChangeMode?: (next: PelagoSidebarMode) => void
  onToggleProjectsTree: (next: boolean) => void
  onOpenWhatsNew: () => void
  onOpenFeedback: () => void
}): React.JSX.Element {
  const isCodeProjectView =
    layout.activeView === 'terminal' && activeBot === null && activeGroup === null
  const handleOpenProjectsTree = () => {
    if (!useAppStore.getState().sidebarOpen) {
      useAppStore.getState().setSidebarOpen(true)
    }
    onToggleProjectsTree(true)
  }

  if (isEngineeringMode) {
    return (
      <PelagoEngineeringNarrowDrawer
        appVersion={appVersion}
        activeView={layout.activeView}
        isCodeProjectView={isCodeProjectView}
        projectsTreeActive={projectsTreeOpen && layout.sidebarOpen}
        isFullScreen={layout.isFullScreen}
        isWebClient={isWebClient}
        onAfterNavigate={onAfterNavigate}
        onOpenProjectsTree={handleOpenProjectsTree}
        onOpenWhatsNew={onOpenWhatsNew}
        onOpenFeedback={onOpenFeedback}
      />
    )
  }

  return (
    <PelagoCompanySidebar
      hostId={hostId}
      bots={bots}
      groups={groups}
      departments={departments}
      deptNameById={deptNameById}
      activeBotId={activeBot && activeBot.hostId === hostId ? activeBot.id : null}
      activeGroupId={activeGroup && activeGroup.hostId === hostId ? activeGroup.id : null}
      appVersion={appVersion}
      statusBarRendered={statusBarRendered}
      mode={inDrawer ? 'expanded' : sidebarMode === 'rail' ? 'rail' : 'expanded'}
      isEngineeringMode={isEngineeringMode}
      isFullScreen={layout.isFullScreen}
      inDrawer={inDrawer}
      isWebClient={isWebClient}
      onAfterNavigate={onAfterNavigate}
      onChangeMode={onChangeMode}
      onOpenWhatsNew={onOpenWhatsNew}
      onOpenFeedback={onOpenFeedback}
    />
  )
}
