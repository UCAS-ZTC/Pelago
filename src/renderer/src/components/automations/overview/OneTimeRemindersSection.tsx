// One-time reminders and event waits on the Automations overview, separate from scheduled tasks.
import { Bell, Hourglass } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import {
  LIST_TABLE_ROW_CLASS,
  LIST_TABLE_STICKY_ROW_CELL_CLASS
} from '@/lib/list-interaction/list-table-layout'
import { formatAutomationDateTime } from '../automation-page-parts'
import { AutomationListTableHeader } from '../listing/AutomationListTableHeader'
import type { AutomationListRow } from '../listing/automation-list-row-identity'
import { automationsTableGridClass } from '../listing/automations-table-layout'
import { AutomaticWorkGroup } from './AutomaticWorkGroup'
import {
  formatReminderDeadline,
  openOneTimeReminderChat,
  type OneTimeReminderItem
} from './one-time-reminders'

export function OneTimeRemindersSection({
  items,
  now,
  showHost,
  withHeader,
  isFirst,
  canCancel,
  onCancel
}: {
  items: readonly OneTimeReminderItem[]
  now: number
  showHost: boolean
  withHeader: boolean
  isFirst: boolean
  canCancel: (row: AutomationListRow) => boolean
  onCancel: (row: AutomationListRow) => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  if (items.length === 0) {
    return null
  }
  const words = { t, intlLocale }
  return (
    <div data-one-time-reminders="" className="w-full min-w-full">
      {withHeader ? <AutomationListTableHeader showHost={showHost} /> : null}
      <AutomaticWorkGroup
        id="reminders"
        label={t('pelago.automatic.groupReminders', 'One-time reminders')}
        count={items.length}
        isFirst={isFirst}
      >
        {items.map((item) => {
          const Icon = item.isEventWait ? Hourglass : Bell
          const deadlineLabel =
            item.dueAt !== null ? formatReminderDeadline(item.dueAt, now, words) : null
          const deadlineTitle =
            item.dueAt !== null ? formatAutomationDateTime(item.dueAt, t, intlLocale) : undefined
          return (
            <div
              key={item.id}
              data-one-time-reminder-row={item.id}
              className={cn(automationsTableGridClass(showHost), LIST_TABLE_ROW_CLASS, 'cursor-default')}
            >
              <span className={cn(LIST_TABLE_STICKY_ROW_CELL_CLASS, 'gap-2.5')}>
                <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                <span className="flex min-w-0 flex-col">
                  <button
                    type="button"
                    onClick={() => openOneTimeReminderChat(item, t)}
                    aria-label={t('pelago.automatic.openReminderChatAria', 'Open chat for “{{name}}”', {
                      name: item.name
                    })}
                    className="min-w-0 cursor-pointer truncate text-left font-medium text-foreground hover:underline focus-visible:rounded-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    title={item.name}
                  >
                    {item.name}
                  </button>
                  <span className="min-w-0 truncate text-xs text-muted-foreground" title={item.when}>
                    {item.when}
                  </span>
                </span>
              </span>
              <span className="min-w-0 truncate text-muted-foreground" title={item.who}>
                {item.who}
              </span>
              {showHost ? (
                <span className="min-w-0 truncate text-muted-foreground" title={item.row.hostLabel}>
                  {item.row.hostLabel}
                </span>
              ) : null}
              {deadlineLabel ? (
                <span
                  className="min-w-0 truncate text-muted-foreground tabular-nums"
                  title={deadlineTitle}
                >
                  {deadlineLabel}
                </span>
              ) : (
                <span className="text-muted-foreground" aria-hidden>
                  –
                </span>
              )}
              <div className="col-span-2 flex justify-end">
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  disabled={!canCancel(item.row)}
                  onClick={() => onCancel(item.row)}
                  aria-label={t('pelago.automatic.cancelReminderAria', 'Cancel “{{name}}”', {
                    name: item.name
                  })}
                >
                  {t('components.native-chat.automationRun.cancel', 'Cancel')}
                </Button>
              </div>
            </div>
          )
        })}
      </AutomaticWorkGroup>
    </div>
  )
}
