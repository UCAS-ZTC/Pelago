// Toolbar header, one-click tidy banner & unassigned talent pool tray for PelagoOrgChartCanvas.
import { useState } from 'react'
import {
  Building2,
  GitBranch,
  LayoutList,
  Maximize2,
  Minus,
  Plus,
  Sparkles,
  Users
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../shared/bot-types'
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
  zoom,
  autoFit,
  hasCollapsed,
  onViewModeChange,
  onZoomChange,
  onAutoFit,
  onToggleCollapseAll,
  onCreateDept
}: {
  terms: ResolvedPelagoOrgTerminology
  deptCount: number
  botCount: number
  activeDelegationCount: number
  viewMode: 'pyramid' | 'list'
  zoom: number
  autoFit: boolean
  hasCollapsed: boolean
  onViewModeChange: (mode: 'pyramid' | 'list') => void
  onZoomChange: (next: number) => void
  onAutoFit: () => void
  onToggleCollapseAll: () => void
  onCreateDept: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const zoomOutLabel = t('ztc.org.pyramid.zoomOut', 'Zoom out')
  const zoomInLabel = t('ztc.org.pyramid.zoomIn', 'Zoom in')
  const autoFitLabel = t('ztc.org.pyramid.autoFit', 'Auto-Fit')
  const autoFitTooltip = t('ztc.org.pyramid.autoFitTooltip', 'Automatically fit chart to viewport')
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/80 px-3.5 py-2.5">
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
          <span className="text-3xs text-muted-foreground tabular-nums">
            {t('ztc.org.pyramid.counts', '{{unit}}: {{depts}} · {{member}}: {{bots}}', {
              depts: deptCount,
              unit: terms.departmentLabel,
              bots: botCount,
              member: terms.memberLabel
            })}
            {activeDelegationCount > 0
              ? ` · ${t('ztc.org.pyramid.activeSummary', '{{count}} active', {
                  count: activeDelegationCount
                })}`
              : ''}
          </span>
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

        {viewMode === 'pyramid' ? (
          <div className="flex items-center gap-0.5 rounded-md border border-border bg-background px-1 py-0.5">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  size="icon-xs"
                  variant="ghost"
                  disabled={zoom <= 0.6}
                  aria-label={zoomOutLabel}
                  onClick={() => onZoomChange(Math.max(0.6, +(zoom - 0.1).toFixed(2)))}
                >
                  <Minus className="size-3" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom">{zoomOutLabel}</TooltipContent>
            </Tooltip>
            <span className="w-9 text-center text-3xs font-medium text-muted-foreground tabular-nums">
              {Math.round(zoom * 100)}%
            </span>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  size="icon-xs"
                  variant="ghost"
                  disabled={zoom >= 1.4}
                  aria-label={zoomInLabel}
                  onClick={() => onZoomChange(Math.min(1.4, +(zoom + 0.1).toFixed(2)))}
                >
                  <Plus className="size-3" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom">{zoomInLabel}</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  size="xs"
                  variant={autoFit ? 'secondary' : 'ghost'}
                  aria-pressed={autoFit}
                  aria-label={autoFitTooltip}
                  onClick={onAutoFit}
                >
                  <Maximize2 className="size-3" aria-hidden />
                  <span className="hidden @[36rem]/team-pane:inline">{autoFitLabel}</span>
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom">{autoFitTooltip}</TooltipContent>
            </Tooltip>
          </div>
        ) : null}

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
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 bg-primary/5 px-3.5 py-2 text-xs">
      <div className="flex items-center gap-2 text-foreground">
        <Sparkles className="size-3.5 shrink-0 text-primary" />
        <span>
          {t(
            'ztc.org.pyramid.tidyPrompt',
            '{{count}} bot(s) still report directly to {{owner}}. Group them under {{chief}} or a {{unit}} to activate event-driven supervision.',
            {
              count: detachedCount,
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
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes(DRAG_MIME_BOT)) {
          e.preventDefault()
          e.dataTransfer.dropEffect = 'move'
          setDropActive(true)
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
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
        'mt-7 flex w-full max-w-5xl flex-col gap-2 rounded-lg border border-dashed bg-card/70 transition-colors motion-reduce:transition-none',
        bots.length > 0 ? 'p-3' : 'px-3 py-2',
        dropActive ? 'border-primary bg-primary/5 ring-2 ring-primary/30' : 'border-border'
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-2xs text-muted-foreground">
        <span className="flex items-center gap-1.5 font-medium">
          <Users className="size-3.5" />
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
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 md:grid-cols-3">
          {bots.map((bot) => (
            <PyramidEmployeePill
              key={bot.id}
              bot={bot}
              terms={terms}
              selected={selectedBotId === bot.id}
              highlighted={highlightedBotIds.has(bot.id)}
              taskBadge={taskStatsByBotId.get(bot.id)}
              onClick={() => onSelectBot(bot.id)}
              onHover={onHoverBot}
            />
          ))}
        </div>
      ) : null}
    </div>
  )
}
