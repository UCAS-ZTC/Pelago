// What Pelago does by itself without being asked: employees looking around, tidying their memory, and the
// daily review of work experience. One row each, with every employee behind it.
import { useState } from 'react'
import { BookOpenCheck, ChevronRight, Eye, Moon, type LucideIcon } from 'lucide-react'
import { toast } from 'sonner'
import { botErrorMessage } from '@/components/bots/bot-presentation'
import { openBotSettings } from '@/components/bots/bot-settings-open'
import { everyText } from '@/components/bots/bot-upcoming-copy'
import { savePelagoGovernanceSettings } from '@/components/pelago-org/pelago-org-client'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { updateBot, useBots } from '@/lib/bot-catalog'
import { ownBotHost } from '@/lib/bot-hosts'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store/index'
import { tidyUpSupported, type Bot } from '../../../../../shared/bot-types'
import { botLookAround, lookAroundSupported } from '../../../../../shared/bots/bot-look-around'
import { botTidyUp } from '../../../../../shared/bots/bot-tidy-up'
import { AutomaticWorkGroup } from './AutomaticWorkGroup'
import { AutomaticWorkRowView } from './AutomaticWorkRowView'
import type { AutomaticWork } from './use-automatic-work'

type UpkeepKind = {
  id: 'look-around' | 'tidy-up'
  icon: LucideIcon
  name: string
  employees: readonly Bot[]
  isOn: (bot: Bot) => boolean
  when: (bot: Bot) => string
  change: (on: boolean) => { lookAround: { on: boolean } } | { tidyUp: { on: boolean } }
}

function upkeepKinds(bots: readonly Bot[], t: Translate): UpkeepKind[] {
  // A paused employee does neither.
  const working = bots.filter((bot) => !bot.paused)
  return [
    {
      id: 'look-around',
      icon: Eye,
      name: t('pelago.automatic.lookAround', 'Employees look for something to do'),
      employees: working.filter((bot) => lookAroundSupported(bot.agent)),
      isOn: (bot) => botLookAround(bot).on,
      when: (bot) => everyText(botLookAround(bot)),
      change: (on) => ({ lookAround: { on } })
    },
    {
      id: 'tidy-up',
      icon: Moon,
      name: t('pelago.automatic.tidyUp', 'Employees tidy their memory'),
      employees: working.filter((bot) => tidyUpSupported(bot.agent)),
      isOn: (bot) => botTidyUp(bot).on,
      when: (bot) =>
        botTidyUp(bot).every === 'night'
          ? t('pelago.automatic.everyNight', 'Every night after 3 o’clock')
          : t('pelago.automatic.everyWeek', 'Once a week at night'),
      change: (on) => ({ tidyUp: { on } })
    }
  ]
}

function UpkeepRows({
  kind,
  now,
  showHost
}: {
  kind: UpkeepKind
  now: number
  showHost: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const { employees } = kind
  const active = employees.filter(kind.isOn)
  const first = active[0] ?? employees[0]
  if (!first) {
    return null
  }
  const switchAll = (changed: readonly Bot[], on: boolean): void => {
    setSaving(true)
    void Promise.all(changed.map((bot) => updateBot(bot, kind.change(on))))
      .catch((error: unknown) => toast.error(botErrorMessage(error)))
      .finally(() => setSaving(false))
  }
  const times = new Set((active.length > 0 ? active : employees).map(kind.when))
  return (
    <>
      <AutomaticWorkRowView
        rowId={kind.id}
        icon={kind.icon}
        name={kind.name}
        when={
          times.size === 1
            ? kind.when(first)
            : t('pelago.automatic.differentTimes', 'Different times for each employee')
        }
        who={
          active.length === employees.length
            ? t('pelago.automatic.allEmployees', 'All {{count}} employees', { count: employees.length })
            : t('pelago.automatic.someEmployees', '{{active}} of {{count}} employees', {
                active: active.length,
                count: employees.length
              })
        }
        on={active.length > 0}
        nextAt={null}
        last={null}
        now={now}
        showHost={showHost}
        saving={saving}
        onOpen={() => setOpen((value) => !value)}
        onSwitch={(on) => switchAll(on ? employees : active, on)}
        leading={
          <ChevronRight
            className={cn('size-3.5 shrink-0 text-muted-foreground transition-transform', open && 'rotate-90')}
            aria-hidden
          />
        }
      />
      {open
        ? employees.map((bot) => (
            <AutomaticWorkRowView
              key={`${bot.hostId}:${bot.id}`}
              rowId={`${kind.id}:${bot.id}`}
              nested
              icon={kind.icon}
              name={bot.name}
              when={kind.when(bot)}
              who=""
              on={kind.isOn(bot)}
              nextAt={null}
              last={null}
              now={now}
              showHost={showHost}
              saving={saving}
              onOpen={() => openBotSettings(bot.id, kind.id)}
              onSwitch={(on) => switchAll([bot], on)}
            />
          ))
        : null}
    </>
  )
}

export function AutomaticWorkUpkeep({
  settings,
  now,
  showHost
}: {
  settings: AutomaticWork['settings']
  now: number
  showHost: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  const kinds = upkeepKinds(useBots(), t).filter((kind) => kind.employees.length > 0)
  const [saving, setSaving] = useState(false)
  const { memoryReview, refresh } = settings
  if (kinds.length === 0) {
    return null
  }
  const setReview = (on: boolean): void => {
    setSaving(true)
    void savePelagoGovernanceSettings({ combatMemoryAutoEnabled: on }, ownBotHost().target)
      .catch((error: unknown) => toast.error(botErrorMessage(error)))
      .then(refresh)
      .finally(() => setSaving(false))
  }
  return (
    <AutomaticWorkGroup
      id="upkeep"
      label={t('pelago.automatic.groupUpkeep', 'Done by Pelago on its own')}
      count={kinds.length + (memoryReview ? 1 : 0)}
      note={t(
        'pelago.automatic.upkeepNote',
        'These are on from the start and use a little model credit. Turn off what you do not need.'
      )}
    >
      {kinds.map((kind) => (
        <UpkeepRows key={kind.id} kind={kind} now={now} showHost={showHost} />
      ))}
      {memoryReview ? (
        <AutomaticWorkRowView
          rowId="memory-review"
          icon={BookOpenCheck}
          name={t('pelago.automatic.memoryReview', 'Sum up what was learned at work')}
          when={t('pelago.automatic.memoryReviewWhen', 'Once a day. You or a manager decide what is kept')}
          who={t('pelago.nav.sharedBrain', 'Shared Brain')}
          on={memoryReview.autoEnabled}
          nextAt={null}
          last={
            memoryReview.lastRunAt > 0
              ? { at: memoryReview.lastRunAt, tone: 'succeeded', statusLabel: '' }
              : { at: null, tone: 'never', statusLabel: '' }
          }
          now={now}
          showHost={showHost}
          saving={saving}
          onOpen={() => useAppStore.getState().openZtcDashboardPage('shared', { sharedTab: 'memory' })}
          onSwitch={setReview}
        />
      ) : null}
    </AutomaticWorkGroup>
  )
}
