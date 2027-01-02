// One tool in the list. The whole row opens its drawer; in a narrow window it reads as a small card.
import { Ellipsis, Pencil, Play, Trash2 } from 'lucide-react'
import { BotAvatar } from '@/components/bots/BotAvatar'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { toolUsersWords } from '@/lib/company-tool/company-tool-state-words'
import { usedAtWords } from '@/lib/company-tool/tools-row-words'
import type { Bot } from '../../../../shared/bot-types'
import { ToolDot, ToolIcon, useToolKindWords, useToolsRowState } from './ToolSign'
import { addressOfRow, nameOfRow, type CompanyToolsRow, type ToolsRow } from './tools-list-rows'
import { useRowStep, type RowSteps } from './use-row-step'

export const TOOLS_COLUMNS =
  '@[46rem]/tools:grid-cols-[minmax(0,29fr)_minmax(0,24fr)_minmax(0,16fr)_minmax(0,15fr)_minmax(0,14fr)_1.75rem]'
const MAX_FACES = 4

function Cell({
  label,
  className,
  children
}: {
  label: string
  className?: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div role="cell" className={cn('flex min-w-0 items-center gap-2 text-sm', className)}>
      <span className="w-20 shrink-0 text-[13px] text-muted-foreground @[46rem]/tools:sr-only">{label}</span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  )
}

function Users({ row, bots }: { row: CompanyToolsRow; bots: readonly Bot[] }): React.JSX.Element {
  const t = useTranslate()
  const { forWhom, limited } = row.tool
  const words = toolUsersWords(forWhom, t)
  const faces =
    forWhom.who === 'employees' ? forWhom.ids.flatMap((id) => bots.find((bot) => bot.id === id) ?? []) : []
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1" title={words}>
      {forWhom.who === 'employees' && faces.length === forWhom.ids.length ? (
        <>
          <span className="sr-only">{words}</span>
          {faces.slice(0, MAX_FACES).map((bot) => (
            <BotAvatar key={bot.id} bot={bot} className="size-6.5 rounded-full" />
          ))}
          {faces.length > MAX_FACES ? (
            <span className="text-[13px] text-muted-foreground">+{faces.length - MAX_FACES}</span>
          ) : null}
        </>
      ) : (
        <span className="truncate">{words}</span>
      )}
      {limited ? (
        <span className="shrink-0 text-xs text-muted-foreground">{t('pelago.tools.limited', 'limited')}</span>
      ) : null}
    </div>
  )
}

export function ToolsTableRow({
  row,
  bots,
  work,
  isSelected,
  isOffline,
  readAt,
  steps
}: {
  row: ToolsRow
  bots: readonly Bot[]
  work: string | null
  isSelected: boolean
  isOffline: boolean
  readAt: number
  steps: RowSteps
}): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const kindWords = useToolKindWords()
  const state = useToolsRowState(row, work, isOffline)
  const step = useRowStep(row, steps)
  const name = nameOfRow(row)
  const address = addressOfRow(row)
  const company = row.is === 'tool' ? row : null
  const isRequest = Boolean(company?.tool.proposalId)
  const lastUse = company?.tool.lastUse
  const canTest = row.is !== 'login' && !isRequest
  const canDelete = row.is === 'login' || (company && !isRequest && !company.tool.plugin)
  const none = <span className="text-muted-foreground">{'\u2014'}</span>

  return (
    <div
      role="row"
      data-tools-row={row.key}
      aria-selected={isSelected}
      className={cn(
        'relative grid grid-cols-1 gap-x-4 gap-y-2 border-t border-border/70 px-4 py-4',
        '@[46rem]/tools:min-h-19.5 @[46rem]/tools:items-center @[46rem]/tools:py-2',
        TOOLS_COLUMNS,
        isSelected ? 'bg-accent' : 'hover:bg-muted/40'
      )}
    >
      <div role="cell" className="flex min-w-0 items-center gap-3.5">
        <ToolIcon row={row} className="text-muted-foreground" />
        <div className="min-w-0">
          <button
            type="button"
            className="block max-w-full truncate text-left text-sm font-semibold outline-none after:absolute after:inset-0 focus-visible:after:rounded-md focus-visible:after:ring-2 focus-visible:after:ring-ring"
            onClick={() => steps.open(row)}
          >
            {name}
          </button>
          <p className="flex min-w-0 items-center gap-1.5 text-[13px] text-muted-foreground">
            <span className="shrink-0">{kindWords(row)}</span>
            {address ? (
              <>
                <span aria-hidden>·</span>
                <span className="truncate" title={address}>
                  {address}
                </span>
              </>
            ) : null}
          </p>
        </div>
      </div>
      <Cell label={t('pelago.tools.column.state', 'State')}>
        <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1">
          <ToolDot state={state} />
          {step && !state.isBusy ? (
            <Button
              type="button"
              variant="link"
              size="inline"
              className="relative z-10"
              aria-label={`${step.label}: ${name}`}
              onClick={step.run}
            >
              {step.label}
            </Button>
          ) : null}
        </div>
      </Cell>
      <Cell label={t('pelago.tools.scope.label', 'Used by')}>
        {company ? <Users row={company} bots={bots} /> : none}
      </Cell>
      <Cell label={t('pelago.tools.column.approval', 'Approval')}>
        {row.is === 'online' ? (
          <span className="truncate">{t('pelago.tools.approval.byRules', 'By approval rules')}</span>
        ) : company && !company.isElsewhere ? (
          <span className="truncate">
            {company.tool.asksFirst
              ? t('pelago.companyTool.table.asks', 'Changes need approval')
              : t('pelago.companyTool.table.asksNot', 'No approval needed')}
          </span>
        ) : (
          none
        )}
      </Cell>
      <Cell label={t('pelago.tools.column.lastUse', 'Last used')} className="tabular-nums">
        {!company || company.isElsewhere ? (
          none
        ) : lastUse ? (
          <span className="truncate text-[13px] text-muted-foreground" title={lastUse.employee}>
            {usedAtWords(lastUse.at, readAt, locale)}
          </span>
        ) : (
          <span className="truncate text-[13px] text-muted-foreground">
            {t('pelago.companyTool.table.unused', 'Not used yet')}
          </span>
        )}
      </Cell>
      <div role="cell" className="absolute top-3 right-3 z-10 @[46rem]/tools:static">
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-toolbar"
              aria-label={t('pelago.tools.more', 'More: {{name}}', { name })}
            >
              <Ellipsis aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {canTest ? (
              <DropdownMenuItem disabled={state.isBusy} onSelect={() => steps.test(row)}>
                <Play />
                {t('pelago.tools.test', 'Test')}
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuItem onSelect={() => steps.open(row)}>
              <Pencil />
              {company?.tool.plugin || isRequest
                ? t('pelago.companyTool.table.detailsShort', 'Details')
                : t('pelago.tools.edit', 'Edit')}
            </DropdownMenuItem>
            {canDelete && row.is !== 'online' ? (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" disabled={state.isBusy} onSelect={() => steps.remove(row)}>
                  <Trash2 />
                  {t('pelago.tools.delete.button', 'Delete')}
                </DropdownMenuItem>
              </>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  )
}
