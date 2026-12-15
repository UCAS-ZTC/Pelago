// Unified domain sub-navigation bar for Automation & Hub, Code auxiliary pages (Tasks/Artifacts), and Devices pages.
import {
  ArrowLeft,
  Blocks,
  BookOpen,
  CalendarClock,
  Files,
  HardDrive,
  Link2,
  List,
  Plug,
  Server,
  Share2,
  SlidersHorizontal,
  Smartphone,
  Terminal,
  Zap
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { useAppStore } from '@/store/index'
import { activateListRailItem, navigateFromRail } from './app-rail-navigation'

type SubBarSettingsPane =
  | 'servers'
  | 'ssh'
  | 'mobile'
  | 'tasks'
  | 'artifacts'
  | 'share-skills'
  | 'shared-links'

export function PelagoDomainSubBar(): React.JSX.Element | null {
  const t = useTranslate()
  const activeView = useAppStore((s) => s.activeView)
  const ztcSection = useAppStore((s) => s.ztcDashboardSection)
  const cloudCompatEnabled = useAppStore((s) => s.settings?.pelagoCloudCompatEnabled === true)
  const webClient = isWebClientLocation()

  const isHub =
    (activeView === 'ztc-dashboard' &&
      (ztcSection === 'events' || ztcSection === 'integrations')) ||
    activeView === 'automations' ||
    activeView === 'skills' ||
    activeView === 'plugins'
  const isCodeAux = activeView === 'tasks' || activeView === 'artifacts'
  const isDevices = activeView === 'mobile' || activeView === 'space'

  if (!isHub && !isCodeAux && !isDevices) {
    return null
  }

  const runNav = (fn: (state: ReturnType<typeof useAppStore.getState>) => void) => {
    navigateFromRail(() => {
      const state = useAppStore.getState()
      if (state.activeView === 'settings') {
        state.closeSettingsPage()
      }
      fn(useAppStore.getState())
    })
  }

  const openDiskSpace = () => {
    if (window.api?.workspaceSpace?.openWindow) {
      useAppStore.getState().openSpacePage()
      return
    }
    runNav((s) => s.openSpacePage())
  }

  const openSettingsPane = (pane: SubBarSettingsPane) => {
    const state = useAppStore.getState()
    state.openSettingsTarget({ pane, repoId: null })
    state.openSettingsPage()
  }

  const subBarClass =
    'flex shrink-0 flex-wrap items-center justify-between gap-2 bg-worktree-sidebar px-3 pt-0.5 pb-1.5'

  if (isHub) {
    const eventsActive = activeView === 'ztc-dashboard' && ztcSection === 'events'
    const integrationsActive = activeView === 'ztc-dashboard' && ztcSection === 'integrations'
    return (
      <div
        role="navigation"
        data-pelago-domain-subbar="hub"
        aria-label={
          cloudCompatEnabled
            ? t('ztc.rail.hubFull', 'Hub — Automation, Events, Skills & Plugins')
            : t('ztc.rail.hubFullStandalone', 'Hub — Automation, Events & Skills')
        }
        className={subBarClass}
      >
        <div className="flex flex-wrap items-center gap-1">
          <Button
            size="xs"
            variant={eventsActive ? 'secondary' : 'ghost'}
            aria-current={eventsActive ? 'page' : undefined}
            onClick={() => runNav((s) => s.openZtcDashboardPage('events'))}
          >
            <Zap className="size-3.5" />
            <span>{t('ztc.hub.tabs.events', 'Events & Webhooks')}</span>
          </Button>
          <Button
            size="xs"
            variant={activeView === 'automations' ? 'secondary' : 'ghost'}
            aria-current={activeView === 'automations' ? 'page' : undefined}
            onClick={() => runNav((s) => s.openAutomationsPage())}
          >
            <CalendarClock className="size-3.5" />
            <span>{t('ztc.hub.tabs.schedules', 'Schedules')}</span>
          </Button>
          <Button
            size="xs"
            variant={integrationsActive ? 'secondary' : 'ghost'}
            aria-current={integrationsActive ? 'page' : undefined}
            onClick={() => runNav((s) => s.openZtcDashboardPage('integrations'))}
          >
            <Plug className="size-3.5" />
            <span>{t('ztc.hub.tabs.mcpLink', 'MCP & Integrations')}</span>
          </Button>
          <Button
            size="xs"
            variant={activeView === 'skills' ? 'secondary' : 'ghost'}
            aria-current={activeView === 'skills' ? 'page' : undefined}
            onClick={() => runNav((s) => s.openSkillsPage())}
          >
            <BookOpen className="size-3.5" />
            <span>{t('ztc.hub.tabs.skills', 'Skills')}</span>
          </Button>
          {!webClient && cloudCompatEnabled ? (
            <Button
              size="xs"
              variant={activeView === 'plugins' ? 'secondary' : 'ghost'}
              aria-current={activeView === 'plugins' ? 'page' : undefined}
              onClick={() => runNav((s) => s.openPluginsPage())}
            >
              <Blocks className="size-3.5" />
              <span>{t('ztc.hub.tabs.plugins', 'Plugins')}</span>
            </Button>
          ) : null}
        </div>
        {activeView === 'skills' && cloudCompatEnabled ? (
          <div className="flex flex-wrap items-center gap-1">
            <Button size="xs" variant="ghost" onClick={() => openSettingsPane('share-skills')}>
              <Share2 className="size-3.5" />
              <span>{t('ztc.domainSubBar.shareSkillsSettings', 'Skill sharing')}</span>
            </Button>
            <Button size="xs" variant="ghost" onClick={() => openSettingsPane('shared-links')}>
              <Link2 className="size-3.5" />
              <span>{t('ztc.domainSubBar.sharedLinksSettings', 'Shared links')}</span>
            </Button>
          </div>
        ) : null}
      </div>
    )
  }

  if (isCodeAux) {
    return (
      <div
        role="navigation"
        data-pelago-domain-subbar="code"
        aria-label={t('ztc.rail.codeFull', 'Code & Workspaces')}
        className={subBarClass}
      >
        <div className="flex flex-wrap items-center gap-1">
          <Button
            size="xs"
            variant="ghost"
            onClick={() => navigateFromRail(() => activateListRailItem(useAppStore, 'workspaces'))}
          >
            <ArrowLeft className="size-3.5" />
            <span>{t('ztc.code.tabs.workbench', 'Workbench')}</span>
          </Button>
          <Button
            size="xs"
            variant={activeView === 'tasks' ? 'secondary' : 'ghost'}
            aria-current={activeView === 'tasks' ? 'page' : undefined}
            onClick={() => runNav((s) => s.openTaskPage())}
          >
            <List className="size-3.5" />
            <span>{t('ztc.code.tabs.externalTasks', 'Issues & PRs')}</span>
          </Button>
          <Button
            size="xs"
            variant={activeView === 'artifacts' ? 'secondary' : 'ghost'}
            aria-current={activeView === 'artifacts' ? 'page' : undefined}
            onClick={() => runNav((s) => s.openArtifactsPage())}
          >
            <Files className="size-3.5" />
            <span>{t('ztc.code.tabs.artifacts', 'Artifacts')}</span>
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          {activeView === 'tasks' ? (
            <Button size="xs" variant="ghost" onClick={() => openSettingsPane('tasks')}>
              <SlidersHorizontal className="size-3.5" />
              <span>{t('ztc.domainSubBar.taskSettings', 'Task settings')}</span>
            </Button>
          ) : cloudCompatEnabled ? (
            <Button size="xs" variant="ghost" onClick={() => openSettingsPane('artifacts')}>
              <Share2 className="size-3.5" />
              <span>{t('ztc.domainSubBar.artifactSettings', 'Sharing settings')}</span>
            </Button>
          ) : null}
        </div>
      </div>
    )
  }

  return (
    <div
      role="navigation"
      data-pelago-domain-subbar="devices"
      aria-label={t('ztc.rail.devicesFull', 'Devices & Remote Hosts')}
      className={subBarClass}
    >
      <div className="flex flex-wrap items-center gap-1">
        {!webClient ? (
          <Button
            size="xs"
            variant={activeView === 'mobile' ? 'secondary' : 'ghost'}
            aria-current={activeView === 'mobile' ? 'page' : undefined}
            onClick={() => runNav((s) => s.openMobilePage())}
          >
            <Smartphone className="size-3.5" />
            <span>{t('ztc.rail.devicesMenu.mobile', 'Mobile Companion Pairing')}</span>
          </Button>
        ) : null}
        <Button
          size="xs"
          variant={activeView === 'space' ? 'secondary' : 'ghost'}
          aria-current={activeView === 'space' ? 'page' : undefined}
          onClick={openDiskSpace}
        >
          <HardDrive className="size-3.5" />
          <span>{t('ztc.rail.devicesMenu.diskSpace', 'Workspace Disk Space')}</span>
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-1">
        {!webClient && activeView === 'mobile' ? (
          <Button size="xs" variant="ghost" onClick={() => openSettingsPane('mobile')}>
            <SlidersHorizontal className="size-3.5" />
            <span>{t('ztc.domainSubBar.mobileSettings', 'Mobile settings')}</span>
          </Button>
        ) : null}
        <Button size="xs" variant="ghost" onClick={() => openSettingsPane('servers')}>
          <Server className="size-3.5" />
          <span>{t('ztc.rail.devicesMenu.remoteServers', 'Remote Servers')}</span>
        </Button>
        {!webClient ? (
          <Button size="xs" variant="ghost" onClick={() => openSettingsPane('ssh')}>
            <Terminal className="size-3.5" />
            <span>{t('ztc.rail.devicesMenu.sshHosts', 'SSH Hosts')}</span>
          </Button>
        ) : null}
      </div>
    </div>
  )
}
