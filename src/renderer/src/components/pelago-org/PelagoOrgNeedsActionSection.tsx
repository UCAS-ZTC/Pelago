// The team page shows approvals and handed-in tasks in lists of their own. This section holds the rest of what Home
// counts as needing the owner, and the way to the whole list, so that everything in the number can be reached here.
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import type { Bot } from '../../../../shared/bot-types'
import {
  LOCAL_EXECUTION_HOST_ID,
  normalizeExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { Button } from '@/components/ui/button'
import {
  PelagoBriefingDecisionsCard,
  type BriefingDecisionsViewProps
} from '../ztc-dashboard/PelagoBriefingDecisionsCard'
import { usePelagoOwnerDecisions } from '../ztc-dashboard/use-pelago-owner-decisions'
import type { PelagoOrgRpcTarget, PelagoOrgStateSnapshot } from './pelago-org-client'

const MAX_ROWS = 6

/** What needs the owner in this company: the number of Home and of every badge. */
export function useNeedsActionCount(args: {
  hostId: string
  target: PelagoOrgRpcTarget
  bots: readonly Bot[]
  orgState: PelagoOrgStateSnapshot | null
  offline: boolean
}): number {
  return usePelagoOwnerDecisions({
    hostId: normalizeExecutionHostId(args.hostId) ?? LOCAL_EXECUTION_HOST_ID,
    target: args.target,
    bots: args.bots,
    orgState: args.orgState,
    enabled: !args.offline
  }).counts.all
}

function OtherNeedsActionView({
  entries,
  counts,
  onOpenItem,
  onOpenAll
}: BriefingDecisionsViewProps): React.JSX.Element | null {
  const t = useTranslate()
  const others = entries.filter(
    ({ item }) => item.kind !== 'approval' && item.kind !== 'delegation'
  )
  if (counts.all === 0) {
    return null
  }
  return (
    <section
      data-pelago-org-needs-action={counts.all}
      className="flex min-w-0 flex-col gap-1 rounded-xl border border-border bg-background/70 px-3 py-2"
    >
      <div className="flex min-w-0 items-center justify-between gap-2">
        <h3 className="min-w-0 truncate text-xs font-medium text-foreground">
          {t('pelago.briefing.needsActionCount', 'Needs your action: {{count}}', {
            count: counts.all
          })}
        </h3>
        <Button type="button" size="xs" variant="ghost" onClick={onOpenAll}>
          {t('pelago.briefing.decisions.viewAll', 'View all')}
        </Button>
      </div>
      {others.slice(0, MAX_ROWS).map((entry) => (
        <button
          key={entry.item.id}
          type="button"
          data-pelago-org-needs-action-row={entry.item.id}
          onClick={() => onOpenItem(entry.item)}
          className="flex min-w-0 flex-col rounded-md px-1.5 py-1 text-left hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <span className="w-full truncate text-xs text-foreground">{entry.item.title}</span>
          <span className="w-full truncate text-3xs text-muted-foreground">
            {[entry.categoryLabel, entry.who, entry.ago].filter(Boolean).join(' · ')}
          </span>
        </button>
      ))}
    </section>
  )
}

export function PelagoOrgNeedsActionSection({
  hostId,
  target,
  bots,
  orgState,
  offline,
  refreshSeq,
  onRefresh
}: {
  hostId: string
  target: PelagoOrgRpcTarget
  bots: readonly Bot[]
  orgState: PelagoOrgStateSnapshot | null
  offline: boolean
  refreshSeq: number
  onRefresh: () => Promise<void>
}): React.JSX.Element {
  return (
    <PelagoBriefingDecisionsCard
      hostId={normalizeExecutionHostId(hostId) ?? LOCAL_EXECUTION_HOST_ID}
      target={target}
      bots={bots}
      orgState={orgState}
      offline={offline}
      refreshSeq={refreshSeq}
      onNavigateSection={(section) => useAppStore.getState().openZtcDashboardPage(section)}
      onRefreshOrg={onRefresh}
      View={OtherNeedsActionView}
    />
  )
}
