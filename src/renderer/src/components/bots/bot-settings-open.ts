import { useAppStore } from '@/store'
import { openBotHome, readBots } from '@/lib/bot-catalog'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import {
  openPelagoBotSettingsSheet,
  requestPelagoDrawerChats
} from '@/pelago-shell/pelago-context-drawer-events'
import { askSettingsDraftGuard, hasSettingsDraftGuard } from '../settings/page/settings-leave-guard'
import { botConnectorRowKey, openBotConnectorPage } from './bot-connector-page'
import type { Bot } from '../../../../shared/bot-types'
import {
  botSettingsLinkPlace,
  type BotSettingsLink,
  readBotSettingsPlace,
  setBotSettingsPlace
} from './settings-view/bot-settings-place'

/** A tab, a part or a subpage of the bot's settings, or Memory on its History; absent opens the first tab. */
export type BotSettingsPlace = BotSettingsLink

function showBotSettingsPage(botId: string, place: BotSettingsPlace | undefined): void {
  const { openSettingsTarget, openSettingsPage } = useAppStore.getState()
  setBotSettingsPlace('page', botSettingsLinkPlace(botId, place))
  openSettingsTarget({ pane: 'bots', repoId: null, sectionId: botId })
  openSettingsPage()
}

/** The bot in Settings › Bots, its view at `place`; asks first when another one shown there has unsaved changes. */
export function openBotSettingsPage(botId: string, place?: BotSettingsPlace): void {
  if (!hasSettingsDraftGuard() || readBotSettingsPlace('page')?.botId === botId) {
    showBotSettingsPage(botId, place)
    return
  }
  void askSettingsDraftGuard().then((allowed) => {
    if (allowed) {
      showBotSettingsPage(botId, place)
    }
  })
}

/**
 * The bot's settings at `place`, where the link was clicked: Settings › Bots from Settings, else the
 * drawer over the page that shows. Settings when no drawer is mounted or the bot isn't known here.
 */
export function openBotSettings(botId: string, place?: BotSettingsPlace): void {
  const bot = readBots().find((entry) => entry.id === botId)
  if (
    useAppStore.getState().activeView === 'settings' ||
    !bot ||
    !openPelagoBotSettingsSheet(bot, place)
  ) {
    openBotSettingsPage(botId, place)
  }
}

/** The bot's Connectors, in the drawer or else on its page's Connectors tab; false when neither can open. */
export function openBotConnectorsTab(bot: Bot, entryKey?: string): boolean {
  openBotConnectorPage(entryKey === undefined ? null : botConnectorRowKey(bot, entryKey))
  if (openPelagoBotSettingsSheet(bot, 'connectors')) {
    return true
  }
  if (!openBotHome(bot)) {
    return false
  }
  const { setRightSidebarTab, setRightSidebarOpen } = useAppStore.getState()
  setRightSidebarTab('bot-connectors')
  setRightSidebarOpen(true)
  return true
}

/** Opens the bot's page with its chats showing, in the employee drawer where there is one; false when its page can't open. */
export function openBotChatsTab(bot: Bot): boolean {
  const state = useAppStore.getState()
  const alreadyOnBotHome = state.activeWorktreeId === folderWorkspaceKey(bot.folderWorkspaceId)
  if (!alreadyOnBotHome && !openBotHome(bot)) {
    return false
  }
  if (requestPelagoDrawerChats(bot.id)) {
    return true
  }
  const { setRightSidebarTab, setRightSidebarOpen } = useAppStore.getState()
  setRightSidebarTab('bot-chats')
  setRightSidebarOpen(true)
  return true
}
