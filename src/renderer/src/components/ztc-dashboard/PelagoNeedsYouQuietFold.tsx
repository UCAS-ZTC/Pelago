// Compact 3-tier filter bar, Settle-All button, and quiet-patrol fold for PelagoNeedsYouInbox.
import { Archive, CheckCheck, ChevronDown, ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { PelagoNeedsYouFilter, PelagoNeedsYouItem } from './pelago-needs-you-inbox-filter'

export function PelagoNeedsYouFilterBar({
  totalCount,
  attentionCount,
  itemsCount,
  govCount,
  botCount,
  agentCount,
  effectiveFilter,
  onSelectFilter,
  onSettleAll
}: {
  totalCount: number
  attentionCount: number
  itemsCount: number
  govCount: number
  botCount: number
  agentCount: number
  effectiveFilter: PelagoNeedsYouFilter
  onSelectFilter: (next: PelagoNeedsYouFilter) => void
  onSettleAll: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="flex flex-wrap items-center gap-1">
      {itemsCount > 0 ? (
        <Button
          type="button"
          size="xs"
          variant="ghost-muted"
          data-pelago-triage-settle-all=""
          onClick={onSettleAll}
          title={t(
            'pelago.triage.settleAllTooltip',
            'Settle all non-blocking updates without touching approvals or decisions (Ctrl/Cmd+Shift+S)'
          )}
        >
          <CheckCheck className="size-3" aria-hidden />
          <span>{t('pelago.triage.settleAll', 'Settle all ({{count}})', { count: itemsCount })}</span>
        </Button>
      ) : null}
      <Button
        size="xs"
        aria-pressed={effectiveFilter === 'all'}
        variant={effectiveFilter === 'all' ? 'secondary' : 'ghost'}
        onClick={() => onSelectFilter('all')}
      >
        {t('ztc.home.inbox.filterAllCount', 'All ({{count}})', { count: totalCount })}
      </Button>
      {attentionCount > 0 && itemsCount > 0 ? (
        <>
          <Button
            size="xs"
            aria-pressed={effectiveFilter === 'attention'}
            variant={effectiveFilter === 'attention' ? 'secondary' : 'ghost'}
            onClick={() => onSelectFilter('attention')}
          >
            {t('pelago.triage.tierAttentionCount', 'Decisions ({{count}})', {
              count: attentionCount
            })}
          </Button>
          <Button
            size="xs"
            aria-pressed={effectiveFilter === 'items'}
            variant={effectiveFilter === 'items' ? 'secondary' : 'ghost'}
            onClick={() => onSelectFilter('items')}
          >
            {t('pelago.triage.tierItemsCount', 'Updates ({{count}})', { count: itemsCount })}
          </Button>
        </>
      ) : null}
      {govCount > 0 ? (
        <Button
          size="xs"
          aria-pressed={effectiveFilter === 'governance'}
          variant={effectiveFilter === 'governance' ? 'secondary' : 'ghost'}
          onClick={() => onSelectFilter('governance')}
        >
          {t('ztc.home.inbox.filterGovCount', 'Approvals & Delegations ({{count}})', {
            count: govCount
          })}
        </Button>
      ) : null}
      {botCount > 0 ? (
        <Button
          size="xs"
          aria-pressed={effectiveFilter === 'bot'}
          variant={effectiveFilter === 'bot' ? 'secondary' : 'ghost'}
          onClick={() => onSelectFilter('bot')}
        >
          {t('ztc.home.inbox.filterBotCount', 'Bot Items ({{count}})', { count: botCount })}
        </Button>
      ) : null}
      {agentCount > 0 ? (
        <Button
          size="xs"
          aria-pressed={effectiveFilter === 'agent'}
          variant={effectiveFilter === 'agent' ? 'secondary' : 'ghost'}
          onClick={() => onSelectFilter('agent')}
        >
          {t('ztc.home.inbox.filterAgentCount', 'Coding Agents ({{count}})', {
            count: agentCount
          })}
        </Button>
      ) : null}
    </div>
  )
}

export function PelagoNeedsYouQuietFold({
  quietItems,
  expanded,
  onToggle,
  onActivateItem
}: {
  quietItems: readonly PelagoNeedsYouItem[]
  expanded: boolean
  onToggle: () => void
  onActivateItem: (item: PelagoNeedsYouItem) => void
}): React.JSX.Element | null {
  const t = useTranslate()
  if (quietItems.length === 0) {
    return null
  }
  return (
    <div
      data-pelago-triage-quiet-fold=""
      className="mt-1 rounded-lg border border-border/60 bg-muted/20 px-2.5 py-1.5 text-2xs text-muted-foreground"
    >
      <button
        type="button"
        data-pelago-triage-quiet-toggle=""
        aria-expanded={expanded}
        onClick={onToggle}
        className="flex w-full items-center gap-1.5 text-left transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {expanded ? (
          <ChevronDown className="size-3 shrink-0" aria-hidden />
        ) : (
          <ChevronRight className="size-3 shrink-0" aria-hidden />
        )}
        <Archive className="size-3 shrink-0 opacity-75" aria-hidden />
        <span className="min-w-0 flex-1 truncate">
          {t(
            'pelago.triage.quietArchivedSummary',
            '{{count}} routine heartbeat / silent check-in(s) auto-archived',
            { count: quietItems.length }
          )}
        </span>
      </button>
      {expanded ? (
        <ul className="mt-1.5 flex flex-col gap-1 border-t border-border/50 pt-1.5">
          {quietItems.map((item) => (
            <li key={item.id} className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => onActivateItem(item)}
                className="min-w-0 flex-1 truncate text-left text-3xs text-muted-foreground hover:text-foreground"
                title={item.subtitle}
              >
                {`${item.title} · ${item.tidyGist || item.subtitle}`}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
