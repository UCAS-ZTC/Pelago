// Draggable employee pill card & orthogonal bracket connector row for the Company Pyramid Org Chart.
import { Crown, Link2, PauseCircle, Shield } from 'lucide-react'
import { BotAvatar } from '@/components/bots/BotAvatar'
import { useTranslate } from '@/i18n/use-translate'
import { readBotItemsNeedingOwner } from '@/lib/bot-catalog-snapshot'
import { cn } from '@/lib/class-names'
import { outsideAgentDisplayName } from '../../../../shared/agent-launch/catalog/tui-agent-display-names'
import type { Bot } from '../../../../shared/bot-types'
import type { ResolvedPelagoOrgTerminology } from '../../../../shared/ztc-bots/pelago-org-terminology'
import { normalizeBotOrg } from '../../../../shared/ztc-bots/pelago-org-tree'
import { deduplicatedBotMeta } from './pelago-org-display'
import { chunkBalancedPyramidRows, usePelagoOrgSearchJump } from './pelago-org-panel-state'

export const DRAG_MIME_BOT = 'application/x-pelago-bot'
export const DRAG_MIME_DEPT = 'application/x-pelago-dept'
export const PYRAMID_CONNECTOR_BG = 'bg-foreground/25 dark:bg-foreground/30'
export const PYRAMID_CONNECTOR_BORDER = 'border-foreground/25 dark:border-foreground/30'

export type PyramidTaskBadge = { active: number; stalled: number }

export function PyramidEmployeePill({
  bot,
  terms,
  selected,
  highlighted,
  isHead,
  hasExplicitOverride,
  taskBadge,
  onClick,
  onHover
}: {
  bot: Bot
  terms: ResolvedPelagoOrgTerminology
  selected: boolean
  highlighted: boolean
  isHead?: boolean
  hasExplicitOverride?: boolean
  taskBadge?: PyramidTaskBadge
  onClick: () => void
  onHover: (id: string | null) => void
}): React.JSX.Element {
  const t = useTranslate()
  const searchJump = usePelagoOrgSearchJump()
  const org = normalizeBotOrg(bot)
  const isSearchMatch = searchJump.matchedBotIds.has(bot.id)
  const isJumped = searchJump.selectedJump?.kind === 'bot' && searchJump.selectedJump.id === bot.id
  const meta = deduplicatedBotMeta(bot, terms, { departmentName: null, includeRole: false })
  const normalizedName = bot.name.trim().toLowerCase()
  const fallbackRoleLabel =
    org.role === 'chief'
      ? terms.chiefLabel.trim().toLowerCase() === normalizedName
        ? ''
        : terms.chiefLabel
      : isHead && terms.leadLabel.trim().toLowerCase() !== normalizedName
        ? terms.leadLabel
        : ''
  const subtitleText = meta.subtitle || fallbackRoleLabel
  const outsideAgent = outsideAgentDisplayName(bot.agent)
  const needsYou = readBotItemsNeedingOwner(bot) ?? 0
  const draggable = org.role !== 'chief'

  return (
    <button
      type="button"
      data-pelago-org-bot-node={bot.id}
      draggable={draggable}
      onDragStart={(e) => {
        // Stop propagation even when non-draggable so dragging a Chief acting-head does not drag the whole department card.
        e.stopPropagation()
        if (!draggable) {
          e.preventDefault()
          return
        }
        e.dataTransfer.setData(DRAG_MIME_BOT, bot.id)
        e.dataTransfer.effectAllowed = 'move'
      }}
      onClick={(e) => {
        e.stopPropagation()
        onClick()
      }}
      onMouseEnter={() => onHover(bot.id)}
      onMouseLeave={() => onHover(null)}
      onFocus={() => onHover(bot.id)}
      onBlur={() => onHover(null)}
      className={cn(
        'group flex w-full min-w-0 items-center gap-2 rounded-md border px-2 py-1.5 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring motion-reduce:transition-none',
        isHead ? 'bg-primary/[0.045]' : 'bg-card',
        selected || isJumped
          ? 'border-primary bg-primary/10 ring-1 ring-primary/40'
          : highlighted || isSearchMatch
            ? 'border-primary/70 bg-primary/5'
            : isHead
              ? 'border-primary/25 hover:border-primary/45 hover:bg-accent/70'
              : 'border-border/80 hover:border-foreground/25 hover:bg-accent',
        draggable ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'
      )}
    >
      <span className="relative shrink-0">
        <BotAvatar bot={bot} className={cn(isHead ? 'size-6' : 'size-5', 'rounded-md text-3xs')} />
        {bot.paused ? (
          <PauseCircle
            aria-hidden
            className="absolute -right-1 -bottom-1 size-3 rounded-full bg-card text-muted-foreground"
          />
        ) : taskBadge && taskBadge.active + taskBadge.stalled > 0 ? (
          <span
            aria-hidden
            className={cn(
              'absolute -right-0.5 -bottom-0.5 size-2 rounded-full ring-2 ring-card',
              taskBadge.stalled > 0 ? 'bg-destructive' : 'bg-status-success'
            )}
          />
        ) : null}
      </span>

      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1">
          {org.role === 'chief' ? (
            <Crown className="size-3 shrink-0 text-ztc-chart-3" aria-hidden />
          ) : isHead || org.role === 'lead' ? (
            <Shield className="size-3 shrink-0 text-primary" aria-hidden />
          ) : null}
          <span className="truncate text-xs font-medium text-foreground">{bot.name}</span>
          {hasExplicitOverride ? (
            <span
              title={t('ztc.org.pyramid.dottedHint', 'Explicit direct reporting override')}
              className="shrink-0 text-muted-foreground"
            >
              <Link2 className="size-2.5" aria-hidden />
              <span className="sr-only">
                {t('ztc.org.pyramid.dottedHint', 'Explicit direct reporting override')}
              </span>
            </span>
          ) : null}
        </span>
        <span className="flex min-w-0 items-center gap-1 text-3xs text-muted-foreground">
          {subtitleText ? <span className="min-w-0 truncate">{subtitleText}</span> : null}
          {subtitleText && outsideAgent ? (
            <span className="shrink-0" aria-hidden="true">
              ·
            </span>
          ) : null}
          {outsideAgent ? (
            <span className={subtitleText ? 'max-w-[70%] min-w-0 truncate' : 'min-w-0 truncate'}>
              {outsideAgent}
              {Object.keys(bot.launchByAgent ?? {}).length > 1
                ? ` +${Object.keys(bot.launchByAgent ?? {}).length - 1}`
                : ''}
            </span>
          ) : null}
        </span>
      </span>

      {needsYou > 0 ? (
        <span className="flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-primary px-1 text-3xs font-semibold text-primary-foreground tabular-nums">
          {needsYou}
          <span className="sr-only">
            {t('ztc.org.pyramid.needsYouSr', ' items need your attention')}
          </span>
        </span>
      ) : taskBadge && taskBadge.active + taskBadge.stalled > 0 ? (
        <span
          className={cn(
            'shrink-0 rounded-full px-1.5 py-0.5 text-3xs font-medium tabular-nums',
            taskBadge.stalled > 0
              ? 'bg-destructive text-destructive-foreground'
              : 'border border-status-success-border bg-status-success-background text-status-success'
          )}
        >
          {taskBadge.stalled > 0 ? taskBadge.stalled : taskBadge.active}
          <span className="sr-only">
            {taskBadge.stalled > 0
              ? t('ztc.org.pyramid.stalledSr', ' tasks without progress')
              : t('ztc.org.pyramid.activeSr', ' tasks in progress')}
          </span>
        </span>
      ) : null}
    </button>
  )
}

/** Orthogonal hairline brackets connecting one parent card to N sibling child subtrees (with balanced multi-row wrapping). */
export function PyramidChildrenRow({
  count,
  parentHighlighted,
  items,
  maxPerRow
}: {
  count: number
  parentHighlighted: boolean
  items: readonly { key: string; highlighted: boolean; element: React.JSX.Element }[]
  maxPerRow?: number
}): React.JSX.Element {
  const rows =
    maxPerRow && items.length > maxPerRow ? chunkBalancedPyramidRows(items, maxPerRow) : [items]
  return (
    <div className="flex flex-col items-center gap-5">
      {rows.map((rowItems, rowIndex) => {
        const rowCount = rowIndex === 0 && rows.length === 1 ? count : rowItems.length
        const rowHighlighted =
          rowIndex === 0 ? parentHighlighted : rowItems.some((entry) => entry.highlighted)
        return (
          <div
            key={rowItems[0]?.key ?? `row-${rowIndex}`}
            data-pelago-pyramid-wrap-row={rows.length > 1 ? rowIndex : undefined}
            className="flex flex-col items-center"
          >
            <div
              className={cn(
                rowIndex === 0 ? 'h-5' : 'h-3',
                'w-0.5',
                rowHighlighted ? 'bg-primary' : PYRAMID_CONNECTOR_BG
              )}
            />
            <div className="flex items-start justify-center">
              {rowItems.map((item, idx) => {
                const isFirst = idx === 0
                const isLast = idx === rowCount - 1
                return (
                  <div key={item.key} className="relative flex flex-col items-center px-2.5">
                    {rowCount > 1 ? (
                      <div
                        aria-hidden
                        className={cn(
                          'pointer-events-none absolute top-0 h-0.5',
                          PYRAMID_CONNECTOR_BG,
                          isFirst
                            ? 'right-0 left-[calc(50%-1px)]'
                            : isLast
                              ? 'right-[calc(50%-1px)] left-0'
                              : 'right-0 left-0'
                        )}
                      />
                    ) : null}
                    <div
                      className={cn(
                        'h-5 w-0.5',
                        item.highlighted ? 'bg-primary' : PYRAMID_CONNECTOR_BG
                      )}
                    />
                    {item.element}
                  </div>
                )
              })}
            </div>
          </div>
        )
      })}
    </div>
  )
}
