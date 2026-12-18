// Draggable employee pill card & orthogonal bracket connector row for the Company Pyramid Org Chart.
import { Crown, Link2, PauseCircle, Shield } from 'lucide-react'
import { BotAvatar } from '@/components/bots/BotAvatar'
import { useTranslate } from '@/i18n/use-translate'
import { readBotItemsNeedingOwner } from '@/lib/bot-catalog-snapshot'
import { cn } from '@/lib/class-names'
import { tuiAgentDisplayName } from '../../../../shared/agent-launch/catalog/tui-agent-display-names'
import type { Bot } from '../../../../shared/bot-types'
import type { ResolvedPelagoOrgTerminology } from '../../../../shared/ztc-bots/pelago-org-terminology'
import { normalizeBotOrg } from '../../../../shared/ztc-bots/pelago-org-tree'
import { deduplicatedBotMeta } from './pelago-org-display'

export const DRAG_MIME_BOT = 'application/x-pelago-bot'
export const DRAG_MIME_DEPT = 'application/x-pelago-dept'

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
  const org = normalizeBotOrg(bot)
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
  const needsYou = readBotItemsNeedingOwner(bot) ?? 0
  const draggable = org.role !== 'chief'

  return (
    <button
      type="button"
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
        isHead ? 'bg-muted/45' : 'bg-card',
        selected
          ? 'border-primary bg-primary/10 ring-1 ring-primary/40'
          : highlighted
            ? 'border-primary/70 bg-primary/5'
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
        ) : taskBadge && taskBadge.active > 0 ? (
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
          {subtitleText ? (
            <span className="shrink-0" aria-hidden="true">
              ·
            </span>
          ) : null}
          <span className={subtitleText ? 'max-w-[55%] min-w-0 truncate' : 'min-w-0 truncate'}>
            {tuiAgentDisplayName(bot.agent) ?? bot.agent}
            {Object.keys(bot.launchByAgent ?? {}).length > 1
              ? ` +${Object.keys(bot.launchByAgent ?? {}).length - 1}`
              : ''}
          </span>
        </span>
      </span>

      {needsYou > 0 ? (
        <span className="flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-primary px-1 text-3xs font-semibold text-primary-foreground tabular-nums">
          {needsYou}
          <span className="sr-only">
            {t('ztc.org.pyramid.needsYouSr', ' items need your attention')}
          </span>
        </span>
      ) : taskBadge && taskBadge.active > 0 ? (
        <span
          className={cn(
            'shrink-0 rounded-full px-1.5 py-0.5 text-3xs font-medium tabular-nums',
            taskBadge.stalled > 0
              ? 'bg-destructive text-destructive-foreground'
              : 'border border-status-success-border bg-status-success-background text-status-success'
          )}
        >
          {taskBadge.active}
          <span className="sr-only">
            {taskBadge.stalled > 0
              ? t('ztc.org.pyramid.stalledSr', ' active tasks (stalled)')
              : t('ztc.org.pyramid.activeSr', ' active tasks')}
          </span>
        </span>
      ) : null}
    </button>
  )
}

/** Orthogonal hairline brackets connecting one parent card to N sibling child subtrees. */
export function PyramidChildrenRow({
  count,
  parentHighlighted,
  items
}: {
  count: number
  parentHighlighted: boolean
  items: readonly { key: string; highlighted: boolean; element: React.JSX.Element }[]
}): React.JSX.Element {
  return (
    <div className="flex flex-col items-center">
      <div className={cn('h-5 w-px', parentHighlighted ? 'bg-primary' : 'bg-border')} />
      <div className="flex items-start justify-center">
        {items.map((item, idx) => {
          const isFirst = idx === 0
          const isLast = idx === count - 1
          return (
            <div key={item.key} className="relative flex flex-col items-center px-2.5">
              {count > 1 ? (
                <div
                  aria-hidden
                  className={cn(
                    'pointer-events-none absolute top-0 h-px bg-border',
                    isFirst ? 'right-0 left-1/2' : isLast ? 'right-1/2 left-0' : 'right-0 left-0'
                  )}
                />
              ) : null}
              <div className={cn('h-5 w-px', item.highlighted ? 'bg-primary' : 'bg-border')} />
              {item.element}
            </div>
          )
        })}
      </div>
    </div>
  )
}
