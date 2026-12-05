// Bottom-rail Devices & Remote Hosts menu unifying Mobile Companion, Disk Space, Remote Servers, and SSH Hosts.
import { useRef, useState } from 'react'
import { HardDrive, Server, Smartphone, Terminal } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { leaveSettingsThen } from '@/components/settings/page/settings-leave-guard'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { refocusTriggerIfFocusLost } from './app-rail-menu-focus'
import { navigateFromRail } from './app-rail-navigation'
import { APP_RAIL_ICON_SIZE, APP_RAIL_ICON_STROKE_WIDTH, AppRailButton } from './AppRailButton'

export function PelagoDevicesRailMenu({
  active,
  tabStop
}: {
  active: boolean
  tabStop: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const webClient = isWebClientLocation()
  const label = t('ztc.rail.devicesFull', 'Devices & Remote Hosts')
  const shortLabel = t('ztc.rail.devices', 'Devices')
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const viewAtOpenRef = useRef<string | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)

  const openPage = (fn: (state: ReturnType<typeof useAppStore.getState>) => void) => {
    navigateFromRail(() => {
      const state = useAppStore.getState()
      if (state.activeView === 'settings') {
        state.closeSettingsPage()
      }
      fn(useAppStore.getState())
    })
  }

  const openDiskSpace = () => {
    // Desktop opens Workspace Disk Space in a dedicated OS window without closing Settings in the main window.
    if (window.api?.workspaceSpace?.openWindow) {
      useAppStore.getState().openSpacePage()
      return
    }
    openPage((s) => s.openSpacePage())
  }

  const openSettingsPane = (pane: 'servers' | 'ssh') => {
    void leaveSettingsThen(
      () => useAppStore.getState().activeView === 'settings',
      () => {
        const state = useAppStore.getState()
        state.openSettingsTarget({ pane, repoId: null })
        if (state.activeView !== 'settings') {
          state.openSettingsPage()
        }
      }
    )
  }

  return (
    <DropdownMenu
      modal={false}
      open={menuOpen}
      onOpenChange={(open) => {
        if (open) {
          viewAtOpenRef.current = useAppStore.getState().activeView
        }
        setMenuOpen(open)
      }}
    >
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <AppRailButton
              ref={triggerRef}
              itemId="pelago-devices"
              label={label}
              shortLabel={shortLabel}
              active={active}
              isMenuTrigger
              tabStop={tabStop}
              icon={
                <Smartphone
                  size={APP_RAIL_ICON_SIZE}
                  strokeWidth={APP_RAIL_ICON_STROKE_WIDTH}
                  aria-hidden
                />
              }
            />
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent side="right" sideOffset={6}>
          {label}
        </TooltipContent>
      </Tooltip>
      <DropdownMenuContent
        side="right"
        align="end"
        sideOffset={8}
        className="w-56"
        onCloseAutoFocus={(event) => {
          const currentView = useAppStore.getState().activeView
          if (currentView !== viewAtOpenRef.current) {
            event.preventDefault()
          }
          refocusTriggerIfFocusLost(triggerRef.current)
        }}
      >
        <DropdownMenuLabel variant="title">{label}</DropdownMenuLabel>
        {!webClient ? (
          <DropdownMenuItem onSelect={() => openPage((s) => s.openMobilePage())}>
            <Smartphone className="size-3.5" />
            <span>{t('ztc.rail.devicesMenu.mobile', 'Mobile Companion Pairing')}</span>
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem onSelect={openDiskSpace}>
          <HardDrive className="size-3.5" />
          <span>{t('ztc.rail.devicesMenu.diskSpace', 'Workspace Disk Space')}</span>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => openSettingsPane('servers')}>
          <Server className="size-3.5" />
          <span>{t('ztc.rail.devicesMenu.remoteServers', 'Remote Servers')}</span>
        </DropdownMenuItem>
        {!webClient ? (
          <DropdownMenuItem onSelect={() => openSettingsPane('ssh')}>
            <Terminal className="size-3.5" />
            <span>{t('ztc.rail.devicesMenu.sshHosts', 'SSH Hosts')}</span>
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
