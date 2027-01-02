// When an employee's settings stand beside the Organization page instead of over it, and the room the page gives them.
import { useState } from 'react'
import { isSameBot, type BotRef } from '@/lib/bot-hosts'
import { useAppStore } from '@/store/index'
import { usePelagoBotSettingsSheetRequest } from './pelago-context-drawer-events'
import { useElementInnerWidth, useMediaQueryMatch } from './pelago-stage-geometry'

/** Below this the chart beside a 608px drawer is too narrow to read, so the drawer covers the page as elsewhere. */
const DOCK_QUERY = '(min-width: 1330px)'

/** The drawer and the gap before it, less the margin the page has anyway; see pelago-theme.css. */
const DOCKED_DRAWER_RESERVE = 612

export function useOnOrganizationPage(): boolean {
  return useAppStore(
    (state) => state.activeView === 'ztc-dashboard' && state.ztcDashboardSection === 'org'
  )
}

/** Who of `bots` the open drawer is about, whatever opened it. */
export function useEmployeeInDrawer(bots: readonly BotRef[]): string | null {
  const shown = usePelagoBotSettingsSheetRequest()?.bot
  return shown && bots.some((bot) => isSameBot(bot, shown)) ? shown.id : null
}

export function useEmployeeDrawerDocked(): boolean {
  const wide = useMediaQueryMatch(DOCK_QUERY, false)
  const onOrganizationPage = useOnOrganizationPage()
  const open = usePelagoBotSettingsSheetRequest() !== null
  return wide && onOrganizationPage && open
}

/**
 * Whether the drawer stands beside the page, and the width `panel` has without it, so its layout stays the same while
 * it makes room. The measured width follows the drawer one frame later; until then it belongs to the state before.
 */
export function usePanelBesideDrawer(panel: HTMLElement | null): {
  drawerDocked: boolean
  panelWidth: number | null
} {
  const docked = useEmployeeDrawerDocked()
  const measured = useElementInnerWidth(panel)
  const [last, setLast] = useState({ measured, docked })
  if (last.measured !== measured) {
    setLast({ measured, docked })
  }
  const inDock = last.measured === measured ? last.docked : docked
  return {
    drawerDocked: docked,
    panelWidth: measured === null ? null : measured + (inDock ? DOCKED_DRAWER_RESERVE : 0)
  }
}
