// One row of work that runs by itself, in the columns of the scheduled tasks' table.
import type { LucideIcon } from 'lucide-react'
import { TriangleAlert } from 'lucide-react'
import { Switch } from '@/components/ui/switch'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import {
  isPortaledRowMenuClick,
  isRowActivationKey
} from '@/lib/list-interaction/list-row-interaction'
import {
  LIST_TABLE_ROW_CLASS,
  LIST_TABLE_STICKY_ROW_CELL_CLASS
} from '@/lib/list-interaction/list-table-layout'
import { formatAutomationDateTime, formatAutomationNextRun } from '../automation-page-parts'
import { AutomationListLastRunCell } from '../listing/AutomationListLastRunCell'
import { AutomationListNextRunCell } from '../listing/AutomationListNextRunCell'
import type { AutomationLastRunSnapshot } from '../listing/automation-list-last-run'
import { automationsTableGridClass } from '../listing/automations-table-layout'

export function AutomaticWorkRowView({
  rowId,
  icon: Icon,
  name,
  when,
  who,
  on,
  nextAt,
  last,
  problem,
  now,
  showHost,
  saving,
  onOpen,
  onSwitch,
  leading,
  nested = false
}: {
  rowId: string
  icon: LucideIcon
  name: string
  when: string
  who: string
  on: boolean
  nextAt: number | null
  last: AutomationLastRunSnapshot | null
  problem?: string | null
  now: number
  showHost: boolean
  saving: boolean
  onOpen: () => void
  onSwitch: (on: boolean) => void
  /** Before the icon, such as an arrow that unfolds the row. */
  leading?: React.ReactNode
  nested?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  return (
    <div
      role="button"
      tabIndex={0}
      data-automatic-work-row={rowId}
      aria-label={`${name}, ${when}`}
      onClick={(event) => {
        if (!isPortaledRowMenuClick(event)) {
          onOpen()
        }
      }}
      onKeyDown={(event) => {
        if (event.target === event.currentTarget && isRowActivationKey(event)) {
          event.preventDefault()
          onOpen()
        }
      }}
      className={cn(automationsTableGridClass(showHost), LIST_TABLE_ROW_CLASS)}
    >
      <span className={cn(LIST_TABLE_STICKY_ROW_CELL_CLASS, 'gap-2.5', nested && 'pl-8')}>
        {leading}
        <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <span className="flex min-w-0 flex-col">
          <span className="min-w-0 truncate font-medium">{name}</span>
          {problem ? (
            <span className="flex min-w-0 items-center gap-1 text-xs text-destructive">
              <TriangleAlert className="size-3 shrink-0" aria-hidden />
              <span className="truncate" title={problem}>
                {problem}
              </span>
            </span>
          ) : null}
          <span className="min-w-0 truncate text-xs text-muted-foreground" title={when}>
            {when}
          </span>
        </span>
      </span>
      <span className="min-w-0 truncate text-muted-foreground" title={who}>
        {who}
      </span>
      {showHost ? <span /> : null}
      {!on ? (
        <span className="text-muted-foreground">{t('pelago.automatic.off', 'Off')}</span>
      ) : nextAt === null ? (
        <span className="text-muted-foreground" aria-hidden>
          –
        </span>
      ) : (
        <AutomationListNextRunCell
          enabled
          nextRunLabel={formatAutomationNextRun(nextAt, now, t, intlLocale)}
          nextRunTitle={formatAutomationDateTime(nextAt, t, intlLocale)}
        />
      )}
      {last ? (
        <AutomationListLastRunCell snapshot={last} now={now} />
      ) : (
        <span className="text-muted-foreground" aria-hidden>
          –
        </span>
      )}
      <Switch
        checked={on}
        disabled={saving}
        className="justify-self-end"
        onClick={(event) => event.stopPropagation()}
        onCheckedChange={onSwitch}
        aria-label={t('pelago.automatic.switchAria', 'Run “{{name}}” automatically', { name })}
      />
    </div>
  )
}
