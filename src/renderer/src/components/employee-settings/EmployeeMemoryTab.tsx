// Memory: how the employee works, what they remember, and the nightly upkeep of it.
import { Brain, Moon, Smile } from 'lucide-react'
import { memoryValue, tidyUpValue } from '@/components/bots/bot-settings-row-states'
import {
  SettingsInsetGroup,
  SettingsInsetRow
} from '@/components/bots/settings-view/BotSettingsRows'
import { NoBotHome } from '@/components/bots/settings-view/BotSettingsSubpage'
import type { EmployeeSettingsSubpage } from '@/components/bots/settings-view/bot-settings-place'
import type { BotHome } from '@/components/settings/bots/bot-home-files'
import { useBotMemoryTopicCount } from '@/components/settings/bots/use-bot-memory-topics'
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import { tidyUpSupported, type Bot } from '../../../../shared/bot-types'
import { botTidyUp } from '../../../../shared/bots/bot-tidy-up'
import type { BotUpdateParams } from '../../../../shared/rpc-contract/bots-params'

function SoulAndMemoryRows({
  home,
  open
}: {
  home: BotHome
  open: (page: EmployeeSettingsSubpage) => void
}): React.JSX.Element {
  const t = useTranslate()
  const topicFiles = useBotMemoryTopicCount(home)
  return (
    <SettingsInsetGroup>
      <SettingsInsetRow
        icon={<Smile />}
        title={t('pelago.employeeSettings.soul', 'Personality and working style')}
        page="soul"
        onOpen={() => open('soul')}
      />
      <SettingsInsetRow
        icon={<Brain />}
        title={t('settings.bots.memory', 'Memory')}
        value={memoryValue(topicFiles)}
        page="memory"
        onOpen={() => open('memory')}
      />
    </SettingsInsetGroup>
  )
}

export function EmployeeMemoryTab({
  bot,
  home,
  update,
  open
}: {
  bot: Bot
  home: BotHome | null
  update: (updates: BotUpdateParams['updates']) => Promise<Bot | null>
  open: (page: EmployeeSettingsSubpage) => void
}): React.JSX.Element {
  const t = useTranslate()
  const tidyUp = botTidyUp(bot)
  const tidyUpTitle = t('settings.bots.tidyUp.title', 'Memory upkeep')
  return (
    <>
      {home ? <SoulAndMemoryRows home={home} open={open} /> : <NoBotHome bot={bot} />}
      {tidyUpSupported(bot.agent) ? (
        <SettingsInsetGroup>
          <SettingsInsetRow
            icon={<Moon />}
            title={tidyUpTitle}
            value={tidyUpValue(tidyUp)}
            page="tidy-up"
            onOpen={() => open('tidy-up')}
            end={
              <Switch
                checked={tidyUp.on}
                aria-label={tidyUpTitle}
                onCheckedChange={() => void update({ tidyUp: { on: !tidyUp.on } })}
              />
            }
          />
        </SettingsInsetGroup>
      ) : null}
    </>
  )
}
