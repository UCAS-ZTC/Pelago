// Who may use a tool: all employees, departments, or chosen employees, with the chosen ones in view.
import { useId, useState } from 'react'
import { Building2, Check } from 'lucide-react'
import { BotAvatar } from '@/components/bots/BotAvatar'
import type { ForWhom } from '@/components/settings/bots/ztc-shared/company-tool/company-tool-form'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../../../shared/ztc-bots/pelago-department-schema'

const SEARCH_FROM = 12

type Choice = { id: string; name: string; bot: Bot | null }

const toggled = (ids: readonly string[], id: string): string[] =>
  ids.includes(id) ? ids.filter((entry) => entry !== id) : [...ids, id]

function Face({ choice }: { choice: Choice }): React.JSX.Element {
  return choice.bot ? (
    <BotAvatar bot={choice.bot} className="size-6 rounded-full" />
  ) : (
    <Building2 className="size-4 shrink-0 text-muted-foreground" aria-hidden />
  )
}

export function ToolScopeField({
  value,
  departments,
  bots,
  disabled = false,
  labelledBy,
  onChange
}: {
  value: ForWhom
  /** Null: not known. */
  departments: readonly PelagoDepartmentRecord[] | null
  bots: readonly Bot[]
  disabled?: boolean
  labelledBy: string
  onChange: (value: ForWhom) => void
}): React.JSX.Element {
  const t = useTranslate()
  const listId = useId()
  const ids = value.who === 'departments' ? value.departmentIds : value.who === 'employees' ? value.employeeIds : []
  const [isPicking, setIsPicking] = useState(false)
  const [query, setQuery] = useState('')
  const isOpen = value.who !== 'everyone' && (isPicking || ids.length === 0)
  const choices: Choice[] =
    value.who === 'departments'
      ? (departments ?? []).map(({ deptId, name }) => ({ id: deptId, name, bot: null }))
      : bots.map((bot) => ({ id: bot.id, name: bot.name, bot }))
  const chosen = ids.map((id) => choices.find((choice) => choice.id === id) ?? { id, name: id, bot: null })
  const shown = choices.filter(({ name }) => name.toLowerCase().includes(query.trim().toLowerCase()))

  const pick = (who: ForWhom['who']): void => {
    if (who === value.who) {
      return
    }
    setQuery('')
    setIsPicking(who !== 'everyone')
    onChange(
      who === 'departments'
        ? { who, departmentIds: [] }
        : who === 'employees'
          ? { who, employeeIds: [] }
          : { who: 'everyone' }
    )
  }
  const toggle = (id: string): void =>
    onChange(
      value.who === 'departments'
        ? { who: 'departments', departmentIds: toggled(ids, id) }
        : { who: 'employees', employeeIds: toggled(ids, id) }
    )
  const segments: { who: ForWhom['who']; label: string }[] = [
    { who: 'everyone', label: t('pelago.tools.scope.everyone', 'All employees') },
    { who: 'departments', label: t('pelago.tools.scope.departments', 'Departments') },
    { who: 'employees', label: t('pelago.tools.scope.employees', 'Chosen employees') }
  ]

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div
        role="radiogroup"
        aria-labelledby={labelledBy}
        className="flex h-9 rounded-lg border border-border/70 bg-muted p-0.5"
      >
        {segments.map(({ who, label }) => (
          <button
            key={who}
            type="button"
            role="radio"
            aria-checked={value.who === who}
            disabled={disabled}
            onClick={() => pick(who)}
            className={cn(
              'flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-md px-2 text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60',
              value.who === who
                ? 'bg-card font-semibold text-foreground shadow-xs dark:bg-secondary'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            {value.who === who ? <Check className="size-3.5 shrink-0 text-primary" aria-hidden /> : null}
            <span className="truncate">{label}</span>
          </button>
        ))}
      </div>
      {value.who !== 'everyone' && chosen.length > 0 ? (
        <div className="flex min-w-0 items-start gap-3">
          <ul className="flex min-w-0 flex-1 flex-wrap gap-x-4 gap-y-2">
            {chosen.map((choice) => (
              <li key={choice.id} className="flex min-w-0 items-center gap-1.5 text-[13px]">
                <Face choice={choice} />
                <span className="truncate">{choice.name}</span>
              </li>
            ))}
          </ul>
          {disabled ? null : (
            <Button
              type="button"
              variant="link"
              size="inline"
              aria-expanded={isOpen}
              aria-controls={listId}
              onClick={() => setIsPicking((open) => !open)}
            >
              {isOpen ? t('pelago.tools.scope.done', 'Done') : t('pelago.tools.scope.change', 'Change')}
            </Button>
          )}
        </div>
      ) : null}
      {isOpen && !disabled ? (
        <div id={listId} className="flex min-w-0 flex-col gap-2">
          {choices.length > SEARCH_FROM ? (
            <Input
              density="compact"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              aria-label={t('pelago.tools.scope.search', 'Filter by name')}
              placeholder={t('pelago.tools.scope.search', 'Filter by name')}
            />
          ) : null}
          <ul className="scrollbar-sleek flex max-h-44 flex-wrap gap-1.5 overflow-y-auto">
            {shown.map((choice) => (
              <li key={choice.id} className="min-w-0">
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={ids.includes(choice.id)}
                  onClick={() => toggle(choice.id)}
                  className={cn(
                    'flex h-8 max-w-full items-center gap-1.5 rounded-full border px-2.5 text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    ids.includes(choice.id)
                      ? 'border-primary/50 bg-accent text-accent-foreground'
                      : 'border-border text-muted-foreground hover:bg-muted/60'
                  )}
                >
                  <Face choice={choice} />
                  <span className="truncate">{choice.name}</span>
                </button>
              </li>
            ))}
          </ul>
          {shown.length === 0 ? (
            <p className="text-[13px] text-muted-foreground">
              {choices.length > 0
                ? t('pelago.vault.noAclMatches', 'No matching items.')
                : value.who === 'departments'
                  ? departments === null
                    ? t('pelago.tools.scope.unread', 'The departments could not be read.')
                    : t('pelago.vault.noDepts', 'No departments created yet.')
                  : t('pelago.vault.noBots', 'No employees created yet.')}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
