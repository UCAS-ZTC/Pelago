// The next scheduled tasks on "Tasks & schedules": name, when, on or off; the rest is on the Automations page.
import { useMemo, useState } from 'react'
import { CalendarClock, ChevronRight } from 'lucide-react'
import { toast } from 'sonner'
import { formatAutomationNextRun } from '@/components/automations/automation-page-parts'
import { automationNextRunLabel } from '@/components/automations/details/automation-when-label'
import { updateAutomationForTarget } from '@/components/automations/hosts/automation-host-client'
import { openBotAutomation } from '@/components/bots/bot-automation-open'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { useNow } from '@/lib/window-activity/use-now'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { useAppStore } from '@/store/index'
import { automationNextRunAt, hasAutomationSchedule } from '../../../../shared/automation-event-triggers'
import type { Automation } from '../../../../shared/automations/automation-definition'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { createHostSharedRead } from './pelago-host-shared-read'
import type { ZtcCardsRuntimeTarget } from './ztc-cards-client'

const SHOWN_SCHEDULES = 5

const schedules = createHostSharedRead<Automation[], { target: ZtcCardsRuntimeTarget }>({
  kinds: ['automations'],
  sameQuestion: () => true,
  read: async ({ target }) =>
    (
      await callRuntimeRpc<{ automations?: Automation[] }>(target, 'automation.list', undefined, {
        timeoutMs: 15_000
      })
    ).automations ?? []
})

export const resetSchedulesForTests = schedules.resetForTests

/**
 * What runs next first, one-time reminders too, then what is switched off. A reminder that has fired is over.
 * `switchedOffHere`: tasks just switched off, with the time they would have run; they keep that place.
 */
export function shownSchedules(
  automations: readonly Automation[],
  switchedOffHere: ReadonlyMap<string, number> = new Map()
): Automation[] {
  const nextAt = (entry: Automation): number =>
    automationNextRunAt(entry) ?? switchedOffHere.get(entry.id) ?? Infinity
  return automations
    .filter((entry) =>
      entry.enabled
        ? automationNextRunAt(entry) !== null
        : hasAutomationSchedule(entry) || switchedOffHere.has(entry.id)
    )
    .toSorted((a, b) =>
      nextAt(a) === nextAt(b) ? a.name.localeCompare(b.name) : nextAt(a) - nextAt(b)
    )
}

export function PelagoBriefingSchedulesCard({
  hostId,
  target,
  offline
}: {
  hostId: ExecutionHostId
  target: ZtcCardsRuntimeTarget
  offline: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const now = useNow(60_000)
  const openAutomationsPage = useAppStore((s) => s.openAutomationsPage)
  const question = useMemo(() => ({ target }), [target])
  const { value, loading, error } = schedules.useRead(hostId, question, !offline)
  const [switchingId, setSwitchingId] = useState<string | null>(null)
  const [switchedOffHere, setSwitchedOffHere] = useState<ReadonlyMap<string, number>>(new Map())
  const list = useMemo(() => shownSchedules(value ?? [], switchedOffHere), [switchedOffHere, value])

  const switchOn = (automation: Automation, enabled: boolean): void => {
    setSwitchingId(automation.id)
    const wouldRunAt = automationNextRunAt(automation)
    if (!enabled && wouldRunAt !== null) {
      setSwitchedOffHere((before) => new Map(before).set(automation.id, wouldRunAt))
    }
    void updateAutomationForTarget(automation, { enabled }, target)
      .then(() => schedules.refresh(hostId))
      .catch((failure: unknown) => {
        toast.error(
          failure instanceof Error
            ? failure.message
            : t('pelago.briefing.schedules.switchFailed', 'Could not switch this task. Try again.')
        )
      })
      .finally(() => setSwitchingId(null))
  }

  const title = t('pelago.briefing.schedules.title', 'Scheduled tasks')
  return (
    <section
      aria-label={title}
      data-pelago-briefing-schedules=""
      className="pelago-surface-card flex min-w-0 flex-col rounded-[14px] border border-border bg-card px-4 py-3 shadow-xs"
    >
      <div className="flex min-h-8 items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <CalendarClock className="size-4 shrink-0 text-primary" aria-hidden />
          <h3 className="text-sm font-semibold text-foreground">{title}</h3>
        </div>
        <Button type="button" size="xs" variant="ghost-muted" onClick={openAutomationsPage}>
          <span>
            {list.length > SHOWN_SCHEDULES
              ? t('pelago.briefing.schedules.all', 'All {{count}}', { count: list.length })
              : t('pelago.briefing.schedules.open', 'Automations')}
          </span>
          <ChevronRight className="size-3.5" aria-hidden />
        </Button>
      </div>
      {error && !value ? (
        <div className="flex items-center justify-between gap-2 py-2 text-xs text-destructive" role="alert">
          <span>{t('ztc.cards.liveRoutines.loadFailed', 'Could not load scheduled tasks.')}</span>
          <Button
            type="button"
            size="xs"
            variant="outline"
            onClick={() => void schedules.refresh(hostId)}
          >
            {t('ztc.commandCenter.retry', 'Retry')}
          </Button>
        </div>
      ) : loading || (offline && !value) ? (
        <p className="py-2 text-xs text-muted-foreground">
          {offline
            ? t('pelago.briefing.offline.empty', 'Offline — will appear when reconnected')
            : t('ztc.cards.liveRoutines.loading', 'Loading scheduled tasks…')}
        </p>
      ) : list.length === 0 ? (
        <p className="py-2 text-xs text-muted-foreground">
          {t('pelago.briefing.schedules.empty', 'No scheduled tasks yet.')}
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-border/70">
          {list.slice(0, SHOWN_SCHEDULES).map((automation) => (
            <li
              key={automation.id}
              data-pelago-briefing-schedule={automation.id}
              className="flex min-h-10 items-center gap-3"
            >
              <button
                type="button"
                title={automation.name}
                onClick={() => openBotAutomation(hostId, automation.id, null)}
                className="min-w-0 flex-1 cursor-pointer truncate rounded-sm text-left text-sm text-foreground transition-colors hover:text-primary focus-visible:outline-2 focus-visible:outline-ring"
              >
                {automation.name}
              </button>
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                {!automation.enabled
                  ? t('pelago.briefing.schedules.off', 'Off')
                  : automation.once
                    ? formatAutomationNextRun(automation.once.by, now, t, intlLocale)
                    : automationNextRunLabel(automation, now, t, intlLocale)}
              </span>
              <Switch
                checked={automation.enabled}
                disabled={offline || switchingId === automation.id}
                aria-label={t('pelago.briefing.schedules.switchAria', 'Run {{name}} on schedule', {
                  name: automation.name
                })}
                onCheckedChange={(enabled) => switchOn(automation, enabled)}
              />
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
