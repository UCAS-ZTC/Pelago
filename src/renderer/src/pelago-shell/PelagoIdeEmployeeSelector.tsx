// Compact company employee identity selector popover for the Engineering Mode AI Coding Agent panel.
import { useState } from 'react'
import { Check, ChevronDown, Sparkles, UserCheck } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../shared/bot-types'
import { deduplicateOrgLabels } from '../../../shared/ztc-bots/pelago-org-terminology'
import { normalizeBotOrg } from '../../../shared/ztc-bots/pelago-org-tree'

export function PelagoIdeEmployeeSelector({
  employees,
  selectedBotId,
  fallbackSelectedName,
  disabled = false,
  onSelect
}: {
  employees: readonly Bot[]
  selectedBotId: string | null
  fallbackSelectedName?: string | null
  disabled?: boolean
  onSelect: (botId: string | null) => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const [open, setOpen] = useState(false)

  if (employees.length === 0 && !selectedBotId) {
    return null
  }

  const selectedBot = selectedBotId
    ? (employees.find((entry) => entry.id === selectedBotId) ?? null)
    : null
  const effectiveSelectedId = selectedBot
    ? selectedBot.id
    : selectedBotId
      ? selectedBotId
      : null
  const label = selectedBot
    ? selectedBot.name
    : selectedBotId
      ? (fallbackSelectedName ??
        t('pelago.ide.employeeSelector.unavailableLabel', 'Unavailable employee'))
      : t('pelago.ide.employeeSelector.general', 'General Assistant')

  const choose = (nextId: string | null) => {
    setOpen(false)
    if (nextId !== selectedBotId) {
      onSelect(nextId)
    }
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          data-pelago-ide-employee-selector=""
          data-pelago-ide-bound-bot={effectiveSelectedId ?? ''}
          title={t(
            'pelago.ide.employeeSelector.tooltip',
            'Choose which employee helps with this project. It brings its role, the company policies and its department’s memory.'
          )}
          className={cn(
            'inline-flex max-w-[144px] shrink-0 cursor-pointer items-center gap-1 rounded-md border px-1.5 py-0.5 text-3xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring disabled:cursor-not-allowed disabled:opacity-50',
            effectiveSelectedId
              ? 'border-primary/35 bg-primary/12 text-foreground hover:bg-primary/18'
              : 'border-sidebar-border/80 bg-background/60 text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground'
          )}
        >
          {effectiveSelectedId ? (
            <UserCheck className="size-3 shrink-0 text-primary" aria-hidden />
          ) : (
            <Sparkles className="size-3 shrink-0 text-muted-foreground" aria-hidden />
          )}
          <span className="truncate">{label}</span>
          <ChevronDown className="size-2.5 shrink-0 opacity-70" aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={6} className="w-64">
        <div className="p-1.5">
        <div className="px-2 py-1 text-3xs font-medium text-muted-foreground">
          {t('pelago.ide.employeeSelector.heading', 'Workspace Assistant Identity')}
        </div>
        <div className="scrollbar-sleek flex max-h-64 flex-col gap-0.5 overflow-y-auto">
          <button
            type="button"
            data-pelago-ide-employee-option="general"
            onClick={() => choose(null)}
            className={cn(
              'flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              !effectiveSelectedId && 'bg-accent/60 font-medium'
            )}
          >
            <span className="min-w-0 flex-1">
              <span className="block truncate text-foreground">
                {t('pelago.ide.employeeSelector.general', 'General Assistant')}
              </span>
              <span className="block truncate text-3xs text-muted-foreground">
                {t(
                  'pelago.ide.employeeSelector.generalDesc',
                  'Neutral coding assistant without company persona'
                )}
              </span>
            </span>
            {!effectiveSelectedId ? <Check className="size-3.5 shrink-0 text-primary" aria-hidden /> : null}
          </button>

          {employees.length > 0 ? (
            <div className="my-1 border-t border-border/60" />
          ) : null}

          {employees.map((bot) => {
            const org = normalizeBotOrg(bot)
            const subtitle = deduplicateOrgLabels(
              [org.title, org.department, org.role === 'chief' ? t('pelago.org.role.chief', 'Chief') : org.role === 'lead' ? t('pelago.org.role.lead', 'Lead') : null],
              [bot.name]
            ).join(' · ')
            const active = effectiveSelectedId === bot.id
            return (
              <button
                key={bot.id}
                type="button"
                data-pelago-ide-employee-option={bot.id}
                onClick={() => choose(bot.id)}
                className={cn(
                  'flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  active && 'bg-accent/60 font-medium'
                )}
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-foreground">{bot.name}</span>
                  {subtitle ? (
                    <span className="block truncate text-3xs text-muted-foreground">{subtitle}</span>
                  ) : null}
                </span>
                {active ? <Check className="size-3.5 shrink-0 text-primary" aria-hidden /> : null}
              </button>
            )
          })}
        </div>
        <div className="mt-1 border-t border-border/60 px-2 pt-1.5 pb-0.5 text-3xs leading-snug text-muted-foreground">
          {t(
            'pelago.ide.employeeSelector.switchNote',
            'Switching identity starts a clean conversation to prevent cross-employee memory bleed.'
          )}
        </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}
