// Where an employee's settings stand in each of their two hosts (the drawer and Settings › Bots), and which tab or
// subpage a link lands on.
import { useSyncExternalStore } from 'react'
import { translate } from '@/i18n/i18n'

export const EMPLOYEE_SETTINGS_TABS = [
  'profile',
  'permissions',
  'runtime',
  'tools',
  'memory',
  'schedule'
] as const
export type EmployeeSettingsTab = (typeof EMPLOYEE_SETTINGS_TABS)[number]

/** A part of a tab that links name. */
export type EmployeeSettingsSection = 'agent' | 'permissions' | 'computer'

/** One drill-in of a tab. */
export type EmployeeSettingsSubpage =
  | 'look-around'
  | 'tidy-up'
  | 'soul'
  | 'memory'
  | 'connectors'
  | 'who-can-ask'
  | 'tools'
  | 'skills'
  | 'sharing'

/** What a link can name: a part of a tab, or a subpage. */
export type BotSettingsPage = EmployeeSettingsSection | EmployeeSettingsSubpage

/** A link's target; absent opens the first tab. */
export type BotSettingsLink = BotSettingsPage | 'memory-history' | `tab:${EmployeeSettingsTab}`

export type BotSettingsHost = 'page' | 'sheet'

/** The bot the host shows; `page` null is `tab` itself. `memoryTab` opens Memory on its History. */
export type BotSettingsPlace = {
  botId: string
  page: BotSettingsPage | null
  tab?: EmployeeSettingsTab
  memoryTab?: 'history'
}

const TAB_OF_PAGE: Record<BotSettingsPage, EmployeeSettingsTab> = {
  agent: 'runtime',
  permissions: 'permissions',
  computer: 'runtime',
  'look-around': 'schedule',
  'tidy-up': 'memory',
  soul: 'memory',
  memory: 'memory',
  connectors: 'tools',
  'who-can-ask': 'permissions',
  tools: 'tools',
  skills: 'tools',
  sharing: 'tools'
}

export type EmployeeSettingsLanding = {
  tab: EmployeeSettingsTab
  subpage: EmployeeSettingsSubpage | null
  section: EmployeeSettingsSection | null
}

/** The tab a place shows, with the subpage open over it or the part of it to bring into view. */
export function employeeSettingsLanding(place: BotSettingsPlace | null): EmployeeSettingsLanding {
  const page = place?.page ?? null
  if (page === null) {
    return { tab: place?.tab ?? 'profile', subpage: null, section: null }
  }
  const tab = TAB_OF_PAGE[page]
  return page === 'agent' || page === 'permissions' || page === 'computer'
    ? { tab, subpage: null, section: page }
    : { tab, subpage: page, section: null }
}

function isTabLink(link: BotSettingsLink): link is `tab:${EmployeeSettingsTab}` {
  return link.startsWith('tab:')
}

export function botSettingsLinkPlace(
  botId: string,
  link: BotSettingsLink | undefined
): BotSettingsPlace {
  if (link === undefined) {
    return { botId, page: null }
  }
  if (link === 'memory-history') {
    return { botId, page: 'memory', memoryTab: 'history' }
  }
  if (isTabLink(link)) {
    const tab = EMPLOYEE_SETTINGS_TABS.find((entry) => link === `tab:${entry}`)
    return { botId, page: null, tab }
  }
  return { botId, page: link }
}

let places: Record<BotSettingsHost, BotSettingsPlace | null> = { page: null, sheet: null }
const listeners = new Set<() => void>()

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Shows `place` in `host`; null forgets it, so Settings returns to the Bots list. */
export function setBotSettingsPlace(host: BotSettingsHost, place: BotSettingsPlace | null): void {
  places = { ...places, [host]: place }
  listeners.forEach((listener) => listener())
}

export function readBotSettingsPlace(host: BotSettingsHost): BotSettingsPlace | null {
  return places[host]
}

/** The place `host` shows for this bot; null when it shows another bot or none. */
export function useBotSettingsPlace(host: BotSettingsHost, botId: string): BotSettingsPlace | null {
  const place = useSyncExternalStore(subscribe, () => places[host])
  return place?.botId === botId ? place : null
}

export function employeeSubpageTitle(page: EmployeeSettingsSubpage): string {
  switch (page) {
    case 'look-around':
      return translate('settings.bots.lookAround.title', 'Look around')
    case 'tidy-up':
      return translate('settings.bots.tidyUp.title', 'Memory upkeep')
    case 'soul':
      return translate('pelago.employeeSettings.soul', 'Personality and working style')
    case 'memory':
      return translate('settings.bots.memory', 'Memory')
    case 'connectors':
      return translate('settings.bots.connectors', 'Connectors')
    case 'who-can-ask':
      return translate('bots.settingsView.whoCanAsk', 'Who can ask')
    case 'tools':
      return translate('settings.bots.tools.title', 'Tools')
    case 'skills':
      return translate('settings.bots.skills.title', 'Skills')
    case 'sharing':
      return translate('bots.settingsView.sharing', 'Sharing')
  }
}
