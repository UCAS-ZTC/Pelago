// Tools & skills: what the employee works with, what they take from the company, and how their items age.
import { BookOpen, Plug, Wrench } from 'lucide-react'
import { useBotConnectorState } from '@/components/bots/bot-connectors'
import { countValue } from '@/components/bots/bot-settings-row-states'
import { useBotTools } from '@/components/bots/bot-tool-checks'
import { BotItemsSettingsGroup } from '@/components/bots/settings-view/BotItemsSettingsGroup'
import {
  SettingsInsetGroup,
  SettingsInsetRow
} from '@/components/bots/settings-view/BotSettingsRows'
import { BotSharingGroup } from '@/components/bots/settings-view/BotSharingPage'
import type { EmployeeSettingsSubpage } from '@/components/bots/settings-view/bot-settings-place'
import { botSkillSourceNames, useBotOwnSkills } from '@/components/settings/bots/use-bot-skill-projects'
import { ZtcBotSharedInheritanceGroup } from '@/components/settings/bots/ztc-shared/ZtcBotSharedInheritanceGroup'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../shared/bot-types'
import type { BotUpdateParams } from '../../../../shared/rpc-contract/bots-params'

function useToolCount(bot: Bot): string | null {
  const { view } = useBotTools(bot, 'finished')
  if (view.status !== 'ready') {
    return null
  }
  const { own, inherited, hostShared } = view.tools
  const shared = hostShared?.filter(
    (tool) => !tool.disabled && !own.some((entry) => entry.name === tool.name)
  )
  return countValue((shared?.length ?? 0) + own.length + inherited.length)
}

function useSkillCount(bot: Bot): string | null {
  const repos = useAppStore((state) => state.repos)
  const own = useBotOwnSkills(bot)
  const projects = (bot.skillProjects ?? []).flatMap(
    (id) => repos.find((repo) => repo.id === id)?.displayName ?? []
  )
  return countValue(botSkillSourceNames(own, projects).length)
}

export function EmployeeToolsTab({
  bot,
  cloudCompatEnabled,
  update,
  open
}: {
  bot: Bot
  cloudCompatEnabled: boolean
  update: (updates: BotUpdateParams['updates']) => Promise<Bot | null>
  open: (page: EmployeeSettingsSubpage) => void
}): React.JSX.Element {
  const t = useTranslate()
  const connectors = useBotConnectorState(bot)
  const toolCount = useToolCount(bot)
  const skillCount = useSkillCount(bot)
  return (
    <>
      <SettingsInsetGroup>
        <SettingsInsetRow
          icon={<Wrench />}
          title={t('settings.bots.tools.title', 'Tools')}
          value={toolCount}
          page="tools"
          onOpen={() => open('tools')}
        />
        <SettingsInsetRow
          icon={<Plug />}
          title={t('settings.bots.connectors', 'Connectors')}
          value={countValue(connectors.catalog.filter(connectors.added).length)}
          page="connectors"
          onOpen={() => open('connectors')}
        />
        <SettingsInsetRow
          icon={<BookOpen />}
          title={t('settings.bots.skills.title', 'Skills')}
          value={skillCount}
          page="skills"
          onOpen={() => open('skills')}
        />
      </SettingsInsetGroup>
      <ZtcBotSharedInheritanceGroup bot={bot} update={update} />
      <BotItemsSettingsGroup bot={bot} update={update} />
      {cloudCompatEnabled ? <BotSharingGroup bot={bot} open={open} /> : null}
    </>
  )
}
