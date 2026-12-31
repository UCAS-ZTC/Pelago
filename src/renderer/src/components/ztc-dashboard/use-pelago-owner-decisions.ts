// What waits for the owner, in order and counted once: the sidebar, the home page and its card all ask here.
import { useMemo } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { useNow } from '@/lib/window-activity/use-now'
import type { Bot } from '../../../../shared/bot-types'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import {
  partitionAttentionTriage,
  type PartitionedAttentionTriage
} from '../../../../shared/ztc-bots/pelago-attention-triage'
import type { PelagoOrgRpcTarget, PelagoOrgStateSnapshot } from '../pelago-org/pelago-org-client'
import {
  buildBriefingDecisionEntries,
  type BriefingDecisionCounts,
  type BriefingDecisionEntry,
  type BriefingDecisionsLeft
} from './pelago-briefing-decisions-model'
import { usePelagoTriageLocalState } from './pelago-triage-snooze-store'
import { usePelagoNeedsYouInbox, type PelagoNeedsYouItem } from './use-pelago-needs-you-inbox'

export function usePelagoOwnerDecisions({
  hostId,
  target,
  bots,
  orgState,
  enabled = true
}: {
  hostId: ExecutionHostId
  target: PelagoOrgRpcTarget
  bots: readonly Bot[]
  orgState: PelagoOrgStateSnapshot | null
  enabled?: boolean
}): {
  inbox: ReturnType<typeof usePelagoNeedsYouInbox>
  partitioned: PartitionedAttentionTriage<PelagoNeedsYouItem>
  entries: BriefingDecisionEntry[]
  counts: BriefingDecisionCounts
  left: BriefingDecisionsLeft
  botNameById: ReadonlyMap<string, string>
} {
  const t = useTranslate()
  const now = useNow(60_000)
  const inbox = usePelagoNeedsYouInbox({ hostId, target, bots, orgState, enabled })
  const { items, waiting, unreadBotItems } = inbox
  const triage = usePelagoTriageLocalState()
  const botNameById = useMemo(() => new Map(bots.map((bot) => [bot.id, bot.name])), [bots])
  const partitioned = useMemo(
    () =>
      partitionAttentionTriage(items, {
        settledItemIds: triage.settledItemIds,
        snoozedUntilById: triage.snoozedUntilById,
        now
      }),
    [items, now, triage]
  )
  const left = useMemo<BriefingDecisionsLeft>(
    () => ({
      stuck: waiting ? waiting.stuckCount - waiting.stuck.length : 0,
      results: waiting ? waiting.resultCount - waiting.results.length : 0,
      replies: enabled ? unreadBotItems : 0
    }),
    [enabled, unreadBotItems, waiting]
  )
  const { entries, counts } = useMemo(
    () =>
      buildBriefingDecisionEntries({
        items: [...partitioned.attention, ...partitioned.items],
        botNameById,
        now,
        t,
        left
      }),
    [botNameById, left, now, partitioned, t]
  )
  return { inbox, partitioned, entries, counts, left, botNameById }
}
