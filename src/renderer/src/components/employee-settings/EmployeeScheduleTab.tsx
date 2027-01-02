// Schedule: when the employee looks around on their own, and the way to their scheduled tasks.
import { CalendarClock, Eye } from 'lucide-react'
import { lookAroundValue } from '@/components/bots/bot-settings-row-states'
import {
  SettingsInsetGroup,
  SettingsInsetRow
} from '@/components/bots/settings-view/BotSettingsRows'
import type { EmployeeSettingsSubpage } from '@/components/bots/settings-view/bot-settings-place'
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import { tidyUpSupported, type Bot } from '../../../../shared/bot-types'
import { botLookAround, lookAroundSupported } from '../../../../shared/bots/bot-look-around'
import type { BotUpdateParams } from '../../../../shared/rpc-contract/bots-params'

export function EmployeeScheduleTab({
  bot,
  update,
  open,
  onOpenAutomations
}: {
  bot: Bot
  update: (updates: BotUpdateParams['updates']) => Promise<Bot | null>
  open: (page: EmployeeSettingsSubpage) => void
  onOpenAutomations: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const lookAround = botLookAround(bot)
  const lookAroundTitle = t('settings.bots.lookAround.title', 'Look around')
  return (
    <SettingsInsetGroup>
      {tidyUpSupported(bot.agent) && lookAroundSupported(bot.agent) ? (
        <SettingsInsetRow
          icon={<Eye />}
          title={lookAroundTitle}
          value={lookAroundValue(lookAround)}
          page="look-around"
          onOpen={() => open('look-around')}
          end={
            <Switch
              checked={lookAround.on}
              aria-label={lookAroundTitle}
              onCheckedChange={() => void update({ lookAround: { on: !lookAround.on } })}
            />
          }
        />
      ) : null}
      <SettingsInsetRow
        icon={<CalendarClock />}
        title={t('pelago.employeeSettings.scheduledTasks', 'Scheduled tasks')}
        onOpen={onOpenAutomations}
      />
    </SettingsInsetGroup>
  )
}
