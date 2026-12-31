// Toolbar header, one-click tidy banner & unassigned talent pool tray for PelagoOrgChartCanvas.
import { useState } from 'react'
import { Building2, GitBranch, LayoutList, Plus, Sparkles, Users } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../shared/bot-types'
import { orgTermForCount } from '../../../../shared/ztc-bots/pelago-org-term-words'
import type { ResolvedPelagoOrgTerminology } from '../../../../shared/ztc-bots/pelago-org-terminology'
import {
  DRAG_MIME_BOT,
  PyramidEmployeePill,
  type PyramidTaskBadge
} from './PelagoOrgPyramidEmployeePill'

export function PelagoOrgChartHeader({
  terms,
  deptCount,
  botCount,
  activeDelegationCount,
  viewMode,
  hasCollapsed,
  compact = false,
  statusMeta,
  onViewModeChange,
  onToggleCollapseAll,
  onCreateDept
}: {
  terms: ResolvedPelagoOrgTerminology
  deptCount: number
  botCount: number
  activeDelegationCount: number
  viewMode: 'pyramid' | 'list'
  hasCollapsed: boolean
  compact?: boolean
  statusMeta?: string
  onViewModeChange: (mode: 'pyramid' | 'list') => void
  onToggleCollapseAll: () => void
  onCreateDept: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const countsText = `${t('ztc.org.pyramid.counts', '{{depts}} {{unit}} · {{bots}} {{member}}', {
    depts: deptCount,
    unit: orgTermForCount(terms.departmentLabel, deptCount, intlLocale),
    bots: botCount,
    member: orgTermForCount(terms.memberLabel, botCount, intlLocale)
  })}${
    activeDelegationCount > 0
      ? ` · ${t('ztc.org.pyramid.activeSummary', '{{count}} active', {
          count: activeDelegationCount
        })}`
      : ''
  }`

  if (compact) {
    return (
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border/60 bg-card/70 px-3 py-1.5 text-3xs text-muted-foreground tabular-nums">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span>{countsText}</span>
          {statusMeta ? (
            <>
              <span aria-hidden>·</span>
              <span className="text-foreground/80">{statusMeta}</span>
            </>
          ) : null}
        </span>
        {deptCount > 0 ? (
          <button
            type="button"
            onClick={onToggleCollapseAll}
            className="rounded px-1.5 py-0.5 font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            {hasCollapsed
              ? t('ztc.org.pyramid.expandAll', 'Expand All')
              : t('ztc.org.pyramid.collapseAll', 'Collapse All')}
          </button>
        ) : null}
      </div>
    )
  }

  return (
    <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border/80 px-3.5 py-2.5">
      <div className="flex min-w-0 items-center gap-2">
        <Building2 className="size-4 shrink-0 text-primary" />
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h2 className="truncate text-sm font-semibold text-foreground">
            {terms.companyName
              ? t('ztc.org.pyramid.companyTitle', '{{company}} Org Chart', {
                  company: terms.companyName
                })
              : t('ztc.org.pyramid.title', 'Organization Chart')}
          </h2>
          <span className="text-3xs text-muted-foreground tabular-nums">{countsText}</span>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <div className="flex items-center rounded-md border border-border bg-muted/30 p-0.5">
          <Button
            size="xs"
            aria-pressed={viewMode === 'pyramid'}
            variant={viewMode === 'pyramid' ? 'secondary' : 'ghost'}
            onClick={() => onViewModeChange('pyramid')}
          >
            <GitBranch className="size-3" />
            <span>{t('ztc.org.pyramid.viewGraph', 'Org Chart')}</span>
          </Button>
          <Button
            size="xs"
            aria-pressed={viewMode === 'list'}
            variant={viewMode === 'list' ? 'secondary' : 'ghost'}
            onClick={() => onViewModeChange('list')}
          >
            <LayoutList className="size-3" />
            <span>{t('ztc.org.pyramid.viewList', 'List')}</span>
          </Button>
        </div>

        {viewMode === 'pyramid' && deptCount > 0 ? (
          <Button size="xs" variant="outline" onClick={onToggleCollapseAll}>
            {hasCollapsed
              ? t('ztc.org.pyramid.expandAll', 'Expand All')
              : t('ztc.org.pyramid.collapseAll', 'Collapse All')}
          </Button>
        ) : null}

        <Button size="xs" onClick={onCreateDept}>
          <Plus className="size-3" />
          <span>{t('ztc.org.dept.newBtn', 'New {{unit}}', { unit: terms.departmentLabel })}</span>
        </Button>
      </div>
    </div>
  )
}

export function PelagoOrgTidyBanner({
  detachedCount,
  chiefName,
  terms,
  busy,
  onAttachAll,
  onCreateDept,
  onDismiss
}: {
  detachedCount: number
  chiefName: string
  terms: ResolvedPelagoOrgTerminology
  busy: boolean
  onAttachAll: () => void
  onCreateDept: () => void
  onDismiss: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border/70 bg-primary/5 px-3 py-1.5 text-2xs">
      <div className="flex items-center gap-2 text-foreground">
        <Sparkles className="size-3.5 shrink-0 text-primary" />
        <span>
          {t(
            'ztc.org.pyramid.tidyPrompt',
            '{{count}} employees report directly to {{owner}}. Move them under {{chief}} or into a new {{unit}}, so that their results are collected for you.',
            {
              count: detachedCount,
              defaultValue_one:
                '{{count}} employee reports directly to {{owner}}. Move them under {{chief}} or into a new {{unit}}, so that their results are collected for you.',
              owner: terms.ownerLabel,
              chief: chiefName,
              unit: terms.departmentLabel
            }
          )}
        </span>
      </div>
      <div className="flex items-center gap-1.5">
        <Button size="xs" variant="secondary" disabled={busy} onClick={onAttachAll}>
          {t('ztc.org.pyramid.attachAllBtn', 'Report to {{chief}}', { chief: chiefName })}
        </Button>
        <Button size="xs" variant="outline" onClick={onCreateDept}>
          {t('ztc.org.pyramid.groupIntoDeptBtn', 'Create {{unit}}', {
            unit: terms.departmentLabel
          })}
        </Button>
        <Button size="xs" variant="ghost" onClick={onDismiss}>
          {t('ztc.org.pyramid.dismissLater', 'Later')}
        </Button>
      </div>
    </div>
  )
}

export function PelagoOrgUnassignedPool({
  bots,
  terms,
  selectedBotId,
  highlightedBotIds,
  taskStatsByBotId,
  onSelectBot,
  onHoverBot,
  onDropUnassign
}: {
  bots: readonly Bot[]
  terms: ResolvedPelagoOrgTerminology
  selectedBotId: string | null
  highlightedBotIds: ReadonlySet<string>
  taskStatsByBotId: ReadonlyMap<string, PyramidTaskBadge>
  onSelectBot: (botId: string) => void
  onHoverBot: (botId: string | null) => void
  onDropUnassign: (botId: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [dropActive, setDropActive] = useState(false)
  return (
    <div
      data-pelago-org-unassigned-dock=""
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes(DRAG_MIME_BOT)) {
          e.preventDefault()
          e.dataTransfer.dropEffect = 'move'
          setDropActive(true)
        }
      }}
      onDragLeave={(e) => {
        if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) {
          setDropActive(false)
        }
      }}
      onDrop={(e) => {
        e.preventDefault()
        setDropActive(false)
        const botId = e.dataTransfer.getData(DRAG_MIME_BOT)
        if (botId) {
          onDropUnassign(botId)
        }
      }}
      className={cn(
        'flex shrink-0 flex-col gap-2 border-t border-border/70 bg-card/95 transition-colors motion-reduce:transition-none',
        bots.length > 0
          ? 'px-3.5 pt-2.5 pb-[calc(0.625rem+var(--pelago-floating-bar-reserve,0px))]'
          : 'min-h-10 justify-center px-3.5 pt-2 pb-[calc(0.5rem+var(--pelago-floating-bar-reserve,0px))]',
        dropActive && 'border-primary bg-primary/5 ring-2 ring-inset ring-primary/30'
      )}
    >
      <div
        className={cn(
          'flex flex-wrap items-center justify-between gap-2 text-2xs text-muted-foreground',
          bots.length === 0 && 'rounded-md border border-dashed border-border/75 px-2.5 py-1'
        )}
      >
        <span className="flex items-center gap-1.5 font-medium text-foreground/85">
          <Users className="size-3.5 text-muted-foreground" aria-hidden />
          <span>
            {t('ztc.org.pyramid.unassignedPool', 'Unassigned Pool ({{count}})', {
              count: bots.length
            })}
          </span>
        </span>
        <span className="text-3xs">
          {bots.length > 0
            ? t('ztc.org.pyramid.dragHint', 'Drag onto any {{unit}} card or click to inspect', {
                unit: terms.departmentLabel
              })
            : t(
                'ztc.org.pyramid.dropToUnassignHint',
                'Drop a member here to remove from {{unit}}',
                {
                  unit: terms.departmentLabel
                }
              )}
        </span>
      </div>
      {bots.length > 0 ? (
        <div className="scrollbar-sleek grid max-h-32 grid-cols-[repeat(auto-fill,minmax(216px,1fr))] gap-2 overflow-y-auto pr-0.5">
          {bots.map((bot) => (
            <div key={bot.id} className="min-w-0">
              <PyramidEmployeePill
                bot={bot}
                terms={terms}
                selected={selectedBotId === bot.id}
                highlighted={highlightedBotIds.has(bot.id)}
                taskBadge={taskStatsByBotId.get(bot.id)}
                onClick={() => onSelectBot(bot.id)}
                onHover={onHoverBot}
              />
            </div>
          ))}
        </div>
      ) : null}
    </div>
  )
}
