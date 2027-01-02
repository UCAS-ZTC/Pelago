// Per-bot opt-out controls for the ZTC global shared layer (shared SOUL, shared memory, shared skills).
import React, { useState } from 'react'
import { BookOpen, Brain, Sparkles } from 'lucide-react'
import { Switch } from '@/components/ui/switch'
import {
  SettingsInsetGroup,
  SettingsInsetRow
} from '@/components/bots/settings-view/BotSettingsRows'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import type { Bot } from '../../../../../../shared/bot-types'
import type { BotUpdateParams } from '../../../../../../shared/rpc-contract/bots-params'
import {
  ztcBotSharedMemoryEnabled,
  ztcBotSharedSkillsEnabled,
  ztcBotSharedSoulEnabled
} from '../../../../../../shared/ztc-bots/ztc-shared-bot-contract'

type SharedToggleKey = 'inheritSharedSoul' | 'inheritSharedMemory' | 'inheritSharedSkills'

export function ZtcBotSharedInheritanceGroup({
  bot,
  update
}: {
  bot: Bot
  update: (updates: BotUpdateParams['updates']) => Promise<Bot | null>
}): React.JSX.Element {
  const t = useTranslate()
  const [savingKey, setSavingKey] = useState<SharedToggleKey | null>(null)
  const soulOn = ztcBotSharedSoulEnabled(bot)
  const memoryOn = ztcBotSharedMemoryEnabled(bot)
  const skillsOn = ztcBotSharedSkillsEnabled(bot)

  const toggle = async (key: SharedToggleKey, checked: boolean): Promise<void> => {
    setSavingKey(key)
    await runWithFinally(
      () => update({ [key]: checked }),
      () => setSavingKey((current) => (current === key ? null : current))
    )
  }

  return (
    <SettingsInsetGroup title={t('ztc.shared.perBot.groupTitle', 'Shared Layer')}>
      <SettingsInsetRow
        icon={<Sparkles />}
        title={t('ztc.shared.perBot.soulTitle', 'Use company policies')}
        detail={t('ztc.shared.perBot.soulDetail', 'Follows the company policies written for all employees')}
        end={
          <Switch
            size="compact"
            className="after:absolute after:-inset-2"
            checked={soulOn}
            disabled={savingKey !== null}
            aria-label={t('ztc.shared.perBot.soulTitle', 'Use company policies')}
            onCheckedChange={(checked) => void toggle('inheritSharedSoul', checked)}
          />
        }
      />
      <SettingsInsetRow
        icon={<Brain />}
        title={t('ztc.shared.perBot.memoryTitle', 'Shared global memory')}
        detail={t(
          'ztc.shared.perBot.memoryDetail',
          'Remembers all shared memories, including later updates'
        )}
        end={
          <Switch
            size="compact"
            className="after:absolute after:-inset-2"
            checked={memoryOn}
            disabled={savingKey !== null}
            aria-label={t('ztc.shared.perBot.memoryTitle', 'Shared global memory')}
            onCheckedChange={(checked) => void toggle('inheritSharedMemory', checked)}
          />
        }
      />
      <SettingsInsetRow
        icon={<BookOpen />}
        title={t('ztc.shared.perBot.skillsTitle', 'Shared global skills')}
        detail={t(
          'ztc.shared.perBot.skillsDetail',
          'Links skills from the host’s shared skills pool'
        )}
        end={
          <Switch
            size="compact"
            className="after:absolute after:-inset-2"
            checked={skillsOn}
            disabled={savingKey !== null}
            aria-label={t('ztc.shared.perBot.skillsTitle', 'Shared global skills')}
            onCheckedChange={(checked) => void toggle('inheritSharedSkills', checked)}
          />
        }
      />
    </SettingsInsetGroup>
  )
}
