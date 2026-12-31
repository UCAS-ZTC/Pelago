import React, { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Bot, Code2, Home, Zap } from 'lucide-react'
import { useAppStore } from '@/store/index'
import { useTranslate } from '@/i18n/use-translate'
import { useHelpMenuController } from '@/components/sidebar/chrome/help-menu-controller'
import { useSetupGuideProgressSnapshot } from '@/components/setup-guide/setup-guide-progress-snapshot'
import { nextAppRailFocusIndex } from './app-rail-roving-focus'
import { WORKSPACE_LIST_REGION_ID } from './app-rail-layout'
import { navigateFromRail } from './app-rail-navigation'
import { decodeRailListState, selectRailListState } from './app-rail-list-state'
import {
  APP_RAIL_ICON_SIZE,
  APP_RAIL_ICON_STROKE_WIDTH,
  APP_RAIL_ITEM_ATTRIBUTE,
  AppRailButton,
  RailItem,
  isAppRailItemId,
  type AppRailItemId
} from './AppRailButton'
import { AppRailAccountMenu } from './AppRailAccountMenu'
import { PelagoDevicesRailMenu } from './PelagoDevicesRailMenu'
import { usePelagoRailAttention } from './use-pelago-rail-attention'
import { railItemOwningFocus } from './app-rail-focus-ownership'
import { useWorkspaceListRegionPresent } from './workspace-list-region-presence'
import { getTitlebarSidebarToggle } from '@/app-shell/chrome/titlebar-sidebar-toggle-ref'
import type { ZtcDashboardSection } from '@/store/slices/ui/ui-slice-contract-core'
import { useActiveTeamChatHostId } from '@/components/pelago-org/PelagoTeamChatSidebarSlot'
import { openCodeWorkspaceFromRail } from './pelago-code-workspace-switch'

const PELAGO_RAIL_ITEMS: readonly AppRailItemId[] = [
  'pelago-home',
  'pelago-team',
  'workspaces',
  'pelago-hub',
  'pelago-devices',
  'account'
]

/** Pelago's quiet 4-pillar left rail (Home / Team / Code / Hub + bottom Devices & Settings). */
export function AppRail({
  listVisible,
  style
}: {
  listVisible: boolean
  style?: React.CSSProperties
}): React.JSX.Element {
  const t = useTranslate()
  const { listShowsWorkspaces } = decodeRailListState(useAppStore(selectRailListState))
  const activeView = useAppStore((s) => s.activeView)
  const ztcSection = useAppStore((s) => s.ztcDashboardSection)
  const cloudCompatEnabled = useAppStore((s) => s.settings?.pelagoCloudCompatEnabled === true)
  const isBotWorkspaceActive = useActiveTeamChatHostId() !== null
  const listRegionPresent = useWorkspaceListRegionPresent()
  const attention = usePelagoRailAttention()
  const setupProgress = useSetupGuideProgressSnapshot()
  const milestones = useMemo(
    () =>
      setupProgress?.ready && setupProgress.done < setupProgress.total
        ? { done: setupProgress.done, total: setupProgress.total }
        : null,
    [setupProgress]
  )
  const help = useHelpMenuController(null, 'grouped')

  const toolbarRef = useRef<HTMLDivElement | null>(null)

  const homeActive = activeView === 'ztc-dashboard' && ztcSection === 'cards'
  const teamActive =
    (activeView === 'ztc-dashboard' &&
      (ztcSection === 'org' || ztcSection === 'shared' || ztcSection === 'guide')) ||
    (activeView === 'terminal' && isBotWorkspaceActive)
  const codeActive =
    (activeView === 'terminal' && !isBotWorkspaceActive) ||
    activeView === 'tasks' ||
    activeView === 'artifacts'
  const hubActive =
    (activeView === 'ztc-dashboard' &&
      (ztcSection === 'events' || ztcSection === 'integrations')) ||
    activeView === 'automations' ||
    activeView === 'skills' ||
    activeView === 'plugins'
  const devicesActive = activeView === 'mobile' || activeView === 'space'
  const settingsActive = activeView === 'settings'

  const activeItem: AppRailItemId = homeActive
    ? 'pelago-home'
    : teamActive
      ? 'pelago-team'
      : codeActive
        ? 'workspaces'
        : hubActive
          ? 'pelago-hub'
          : devicesActive
            ? 'pelago-devices'
            : settingsActive
              ? 'account'
              : 'pelago-home'

  const [lastFocusedItem, setLastFocusedItem] = useState<AppRailItemId | null>(null)
  const tabStopItem =
    lastFocusedItem && PELAGO_RAIL_ITEMS.includes(lastFocusedItem) ? lastFocusedItem : activeItem

  useLayoutEffect(() => {
    const ownedToolbar = toolbarRef.current
    return () => {
      if (!ownedToolbar || railItemOwningFocus(ownedToolbar) === null) {
        return
      }
      const fallback = getTitlebarSidebarToggle()
      if (fallback) {
        fallback.focus({ preventScroll: true })
      } else {
        const active = document.activeElement
        if (active instanceof HTMLElement) {
          active.blur()
        }
      }
    }
  }, [])

  const openDashboardDomain = (section: ZtcDashboardSection): void => {
    navigateFromRail(() => {
      const state = useAppStore.getState()
      if (state.activeView === 'settings') {
        state.closeSettingsPage()
      }
      useAppStore.getState().openZtcDashboardPage(section)
    })
  }

  const openSettings = (): void => useAppStore.getState().openSettingsPage()

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    const items = Array.from(
      toolbarRef.current?.querySelectorAll<HTMLElement>(`[${APP_RAIL_ITEM_ATTRIBUTE}]`) ?? []
    )
    const target = event.target
    const index = target instanceof HTMLElement ? items.indexOf(target) : -1
    if (index === -1) {
      return
    }
    // The account button is last, so ArrowDown opens its menu (Radix's trigger key) instead of wrapping to the top.
    if (
      event.key === 'ArrowDown' &&
      items[index]?.getAttribute(APP_RAIL_ITEM_ATTRIBUTE) === 'account'
    ) {
      return
    }
    const next = nextAppRailFocusIndex(event.key, index, items.length)
    if (next === null) {
      return
    }
    event.preventDefault()
    items[next].focus()
  }

  const handleFocus = (event: React.FocusEvent<HTMLDivElement>): void => {
    const itemId =
      event.target instanceof HTMLElement
        ? event.target.getAttribute(APP_RAIL_ITEM_ATTRIBUTE)
        : null
    if (isAppRailItemId(itemId)) {
      setLastFocusedItem(itemId)
    }
  }

  const navigationLabel = t('appRail.navigationLabel', 'App navigation')
  const toolsLabel = t('appRail.toolsLabel', 'App tools')
  const hubFullLabel = cloudCompatEnabled
    ? t('ztc.rail.hubFull', 'Hub — Automation, Events, Skills & Plugins')
    : t('ztc.rail.hubFullStandalone', 'Hub — Automation, Events & Skills')

  return (
    <nav
      aria-label={navigationLabel}
      data-app-rail-nav=""
      className="flex min-h-0 w-14 flex-1 shrink-0 flex-col border-r border-worktree-sidebar-border bg-worktree-sidebar"
      style={style}
    >
      <div
        ref={toolbarRef}
        role="toolbar"
        aria-orientation="vertical"
        aria-label={toolsLabel}
        className="flex min-h-0 flex-1 flex-col items-center justify-between overflow-y-auto scrollbar-sleek pt-2 pb-1.5"
        onKeyDownCapture={handleKeyDown}
        onFocus={handleFocus}
      >
        <div className="flex flex-col items-center gap-1.5">
          <RailItem tooltip={t('ztc.rail.homeFull', 'Pelago Home & Inbox')}>
            <AppRailButton
              itemId="pelago-home"
              icon={
                <Home
                  size={APP_RAIL_ICON_SIZE}
                  strokeWidth={APP_RAIL_ICON_STROKE_WIDTH}
                  aria-hidden
                />
              }
              label={t('ztc.rail.homeFull', 'Pelago Home & Inbox')}
              shortLabel={t('ztc.rail.home', 'Home')}
              badgeCount={attention.homeNeedsYou}
              active={homeActive}
              tabStop={tabStopItem === 'pelago-home'}
              onClick={() => openDashboardDomain('cards')}
            />
          </RailItem>

          <RailItem tooltip={t('ztc.rail.teamFull', 'Bot Team, Org & Shared Brain')}>
            <AppRailButton
              itemId="pelago-team"
              icon={
                <Bot
                  size={APP_RAIL_ICON_SIZE}
                  strokeWidth={APP_RAIL_ICON_STROKE_WIDTH}
                  aria-hidden
                />
              }
              label={t('ztc.rail.teamFull', 'Bot Team, Org & Shared Brain')}
              shortLabel={t('ztc.rail.team', 'Team')}
              badgeCount={attention.teamPendingApprovals}
              active={teamActive}
              tabStop={tabStopItem === 'pelago-team'}
              onClick={() => openDashboardDomain('org')}
            />
          </RailItem>

          <RailItem tooltip={t('ztc.rail.codeFull', 'Code & Workspaces')}>
            <AppRailButton
              itemId="workspaces"
              icon={
                <Code2
                  size={APP_RAIL_ICON_SIZE}
                  strokeWidth={APP_RAIL_ICON_STROKE_WIDTH}
                  aria-hidden
                />
              }
              label={t('ztc.rail.codeFull', 'Code & Workspaces')}
              shortLabel={t('ztc.rail.code', 'Code')}
              active={codeActive}
              aria-expanded={listShowsWorkspaces && !isBotWorkspaceActive ? listVisible : undefined}
              aria-controls={
                listShowsWorkspaces && !isBotWorkspaceActive && listRegionPresent
                  ? WORKSPACE_LIST_REGION_ID
                  : undefined
              }
              tabStop={tabStopItem === 'workspaces'}
              onClick={() => navigateFromRail(() => openCodeWorkspaceFromRail(useAppStore))}
            />
          </RailItem>

          <RailItem tooltip={hubFullLabel}>
            <AppRailButton
              itemId="pelago-hub"
              icon={
                <Zap
                  size={APP_RAIL_ICON_SIZE}
                  strokeWidth={APP_RAIL_ICON_STROKE_WIDTH}
                  aria-hidden
                />
              }
              label={hubFullLabel}
              shortLabel={t('ztc.rail.hub', 'Hub')}
              active={hubActive}
              tabStop={tabStopItem === 'pelago-hub'}
              onClick={() => openDashboardDomain('events')}
            />
          </RailItem>
        </div>

        <div className="flex flex-col items-center gap-1.5">
          <PelagoDevicesRailMenu
            active={devicesActive}
            tabStop={tabStopItem === 'pelago-devices'}
          />
          <AppRailAccountMenu
            help={help}
            milestones={milestones}
            settingsActive={settingsActive}
            onOpenSettings={openSettings}
            tabStop={tabStopItem === 'account'}
          />
        </div>
        {help.dialog}
      </div>
    </nav>
  )
}
