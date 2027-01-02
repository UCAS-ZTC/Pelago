// One drill-in of the settings view: each mounts the section component that owns it.
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../../shared/bot-types'
import type { BotUpdateParams } from '../../../../../shared/rpc-contract/bots-params'
import { BotConnectorsSection } from '../../settings/bots/BotConnectorsSection'
import type { BotHome } from '../../settings/bots/bot-home-files'
import { openBotHomeFileTab } from '../../settings/bots/bot-home-file-open'
import { BotLookAroundSection } from '../../settings/bots/BotLookAroundSection'
import { BotSkillsSection } from '../../settings/bots/BotSkillsSection'
import { BotMemoryBody, BotSoulBody } from '../../settings/bots/BotSoulAndMemoryBodies'
import { BotTidyUpSection } from '../../settings/bots/BotTidyUpSection'
import { BotToolsSection } from '../../settings/bots/BotToolsSection'
import { botFolderDisplay } from '../bot-presentation'
import { BotMemoryTopicFiles } from './BotMemoryTopicFiles'
import type { EmployeeSettingsSubpage } from './bot-settings-place'
import { BotSharingPage } from './BotSharingPage'
import { BotWhoCanAskPage } from './BotWhoCanAskPage'

type Update = (updates: BotUpdateParams['updates']) => Promise<Bot | null>

function SoulPage({ bot, home }: { bot: Bot; home: BotHome }): React.JSX.Element {
  return <BotSoulBody home={home} onOpenAsFile={() => openBotHomeFileTab(bot, home, 'SOUL.md')} />
}

/** The bot's home folder isn't loaded in this window, so its files can't be read here. */
export function NoBotHome({ bot }: { bot: Bot }): React.JSX.Element {
  const t = useTranslate()
  return (
    <p className="px-1 text-xs leading-5 text-muted-foreground">
      {t(
        'pelago.employeeSettings.noHome',
        'Can’t open {{name}}’s personality and memory here. They stay in their folder at {{path}}.',
        { name: bot.name, path: botFolderDisplay(bot.folder) }
      )}
    </p>
  )
}

export function BotSettingsSubpage({
  bot,
  home,
  page,
  memoryTab,
  update
}: {
  bot: Bot
  home: BotHome | null
  page: EmployeeSettingsSubpage
  /** Memory opens on its facts, or on its History. */
  memoryTab?: 'history'
  update: Update
}): React.ReactNode {
  const cloudCompatEnabled = useAppStore(
    (state) => state.settings?.pelagoCloudCompatEnabled === true
  )
  switch (page) {
    case 'look-around':
      return <BotLookAroundSection bot={bot} update={update} />
    case 'tidy-up':
      return <BotTidyUpSection bot={bot} update={update} />
    case 'soul':
      return home ? <SoulPage bot={bot} home={home} /> : <NoBotHome bot={bot} />
    case 'memory':
      return home ? (
        <BotMemoryBody
          bot={bot}
          home={home}
          defaultTab={memoryTab ?? 'facts'}
          onOpenAsFile={() => openBotHomeFileTab(bot, home, 'MEMORY.md')}
        >
          <BotMemoryTopicFiles bot={bot} home={home} />
        </BotMemoryBody>
      ) : (
        <NoBotHome bot={bot} />
      )
    case 'connectors':
      return <BotConnectorsSection bot={bot} />
    case 'who-can-ask':
      return <BotWhoCanAskPage bot={bot} />
    case 'tools':
      return <BotToolsSection bot={bot} />
    case 'skills':
      return (
        <BotSkillsSection bot={bot} onChange={(skillProjects) => void update({ skillProjects })} />
      )
    case 'sharing':
      return cloudCompatEnabled ? <BotSharingPage bot={bot} /> : null
  }
}
