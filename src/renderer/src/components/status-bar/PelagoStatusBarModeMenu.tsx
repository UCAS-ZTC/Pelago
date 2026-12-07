// Compact status-bar overflow & experience-mode switcher (Simple / Pro / Zen + floating terminal, disk space & status-bar config).
import {
  ChevronUp,
  Focus,
  HardDrive,
  Layers,
  PanelsTopLeft,
  Server,
  SlidersHorizontal,
  Sparkles
} from 'lucide-react'
import {
  setPelagoExperienceMode,
  usePelagoExperienceMode,
  type PelagoExperienceMode
} from '@/app-shell/appearance/pelago-experience-mode-store'
import { navigateFromRail } from '@/components/app-rail/app-rail-navigation'
import { TOGGLE_FLOATING_TERMINAL_EVENT } from '@/components/floating-terminal/workspace/floating-workspace-open-intent'
import { leaveSettingsThen } from '@/components/settings/page/settings-leave-guard'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import {
  setPelagoStatusBarStyle,
  usePelagoStatusBarStyle
} from '@/pelago-shell/pelago-atelier-preferences'
import { usePelagoShellVariant } from '@/pelago-shell/pelago-shell-preferences'
import { useAppStore } from '@/store/index'
import { STATUS_BAR_CONTEXT_MENU_EXEMPT_PROPS } from './composition/status-bar-context-menu-policy'

export function PelagoStatusBarModeMenu({
  showFloatingTerminalToggle,
  showFloatingWorkspaceAttentionDot
}: {
  showFloatingTerminalToggle: boolean
  showFloatingWorkspaceAttentionDot: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const mode = usePelagoExperienceMode()
  const shellVariant = usePelagoShellVariant()
  const quotaStyle = usePelagoStatusBarStyle()

  const modeLabel =
    mode === 'pro'
      ? t('ztc.mode.proTitle', 'Pro')
      : mode === 'zen'
        ? t('ztc.mode.zenTitle', 'Zen Focus')
        : t('ztc.mode.simpleTitle', 'Simple')

  const openDiskSpace = () => {
    if (window.api?.workspaceSpace?.openWindow) {
      useAppStore.getState().openSpacePage()
      return
    }
    navigateFromRail(() => {
      const s = useAppStore.getState()
      if (s.activeView === 'settings') {
        s.closeSettingsPage()
      }
      useAppStore.getState().openSpacePage()
    })
  }

  const openSettingsPane = (pane: 'appearance' | 'servers') => {
    void leaveSettingsThen(
      () => useAppStore.getState().activeView === 'settings',
      () => {
        const s = useAppStore.getState()
        s.openSettingsTarget({ pane, repoId: null })
        if (s.activeView !== 'settings') {
          s.openSettingsPage()
        }
      }
    )
  }

  const modeItems: {
    id: PelagoExperienceMode
    label: string
    icon: React.JSX.Element
  }[] = [
    {
      id: 'simple',
      label: t('ztc.statusBar.modeSimpleItem', 'Simple · 3-pill status bar'),
      icon: <Sparkles className="size-3.5" />
    },
    {
      id: 'pro',
      label: t('ztc.statusBar.modeProItem', 'Pro · all monitors & Worktree tree'),
      icon: <Layers className="size-3.5" />
    },
    {
      id: 'zen',
      label: t('ztc.statusBar.modeZenItem', 'Zen · hide rail & status bar'),
      icon: <Focus className="size-3.5" />
    }
  ]

  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          data-pelago-statusbar-mode-trigger=""
          aria-label={t(
            'ztc.statusBar.moreAriaWithMode',
            '{{mode}} — experience mode and more status indicators',
            { mode: modeLabel }
          )}
          className="relative inline-flex h-[18px] shrink-0 cursor-pointer items-center gap-1 rounded px-1.5 text-3xs font-medium text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span>{modeLabel}</span>
          <ChevronUp className="size-2.5 opacity-70" aria-hidden />
          {mode === 'simple' && showFloatingWorkspaceAttentionDot ? (
            <span aria-hidden className="size-1.5 rounded-full bg-status-warning-text" />
          ) : null}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        {...STATUS_BAR_CONTEXT_MENU_EXEMPT_PROPS}
        side="top"
        align="end"
        sideOffset={6}
        className="w-60 max-w-[calc(100vw-1rem)]"
      >
        <DropdownMenuLabel variant="title">
          {t('ztc.mode.groupTitle', 'Experience mode')}
        </DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={mode}
          onValueChange={(value) => {
            if (value === 'simple' || value === 'pro' || value === 'zen') {
              setPelagoExperienceMode(value)
            }
          }}
        >
          {modeItems.map((item) => (
            <DropdownMenuRadioItem key={item.id} value={item.id} indicator="check">
              {item.icon}
              <span className="min-w-0 flex-1 truncate">{item.label}</span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        {shellVariant === 'company-desk' && mode === 'simple' ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel variant="title">
              {t('pelago.quotaBar.styleTitle', 'Quota bar style')}
            </DropdownMenuLabel>
            <DropdownMenuRadioGroup
              value={quotaStyle}
              onValueChange={(value) => {
                if (value === 'dock' || value === 'floating' || value === 'compact') {
                  setPelagoStatusBarStyle(value)
                }
              }}
            >
              <DropdownMenuRadioItem value="dock" indicator="check">
                {t('pelago.quotaBar.styleDock', 'Capsule Dock')}
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="floating" indicator="check">
                {t('pelago.quotaBar.styleFloating', 'Floating Pill')}
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="compact" indicator="check">
                {t('pelago.quotaBar.styleCompact', 'Compact Bar')}
              </DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </>
        ) : null}
        <DropdownMenuSeparator />
        {showFloatingTerminalToggle ? (
          <DropdownMenuItem
            onSelect={() => window.dispatchEvent(new CustomEvent(TOGGLE_FLOATING_TERMINAL_EVENT))}
          >
            <PanelsTopLeft className="size-3.5" />
            <span className="min-w-0 flex-1 truncate">
              {t('ztc.statusBar.floatingTerminal', 'Toggle Floating Terminal')}
            </span>
            {showFloatingWorkspaceAttentionDot ? (
              <span aria-hidden className="size-1.5 rounded-full bg-status-warning-text" />
            ) : null}
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem onSelect={openDiskSpace}>
          <HardDrive className="size-3.5" />
          <span>{t('ztc.rail.devicesMenu.diskSpace', 'Workspace Disk Space')}</span>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => openSettingsPane('servers')}>
          <Server className="size-3.5" />
          <span>{t('ztc.rail.devicesMenu.remoteServers', 'Remote Servers')}</span>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => openSettingsPane('appearance')}>
          <SlidersHorizontal className="size-3.5" />
          <span>{t('ztc.statusBar.customizeAll', 'Customize status bar…')}</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
