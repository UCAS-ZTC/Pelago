// The employees' own matters that wait for the owner, read once per host for every place that shows or counts them.
import { useMemo } from 'react'
import { readBotItemsNeedingOwner } from '@/lib/bot-catalog-snapshot'
import { botTarget } from '@/lib/bot-hosts'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type { Bot } from '../../../../shared/bot-types'
import type { BotItem } from '../../../../shared/bots/bot-items'
import { mapWithConcurrency } from '../../../../shared/concurrency/map-with-concurrency'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { createHostSharedRead, type HostSharedView } from './pelago-host-shared-read'
import type { BotNeedsYouEntry } from './pelago-needs-you-inbox-filter'

const READS_AT_ONCE = 6

export type OwnerBotItems = {
  entries: BotNeedsYouEntry[]
  /** Matters of employees whose list could not be read; their number is known all the same. */
  unread: number
  error: string | null
}

type Question = { key: string; bots: readonly Bot[] }

/** Paused employees' matters wait with them. */
function asking(bots: readonly Bot[], hostId: ExecutionHostId): Bot[] {
  return bots.filter(
    (bot) => bot.hostId === hostId && !bot.paused && readBotItemsNeedingOwner(bot) !== 0
  )
}

const store = createHostSharedRead<OwnerBotItems, Question>({
  kinds: ['items'],
  sameQuestion: (before, after) => before.key === after.key,
  read: async ({ bots }, hostId) => {
    const lists = await mapWithConcurrency(asking(bots, hostId), READS_AT_ONCE, async (bot) => {
      try {
        const { items } = await callRuntimeRpc<{ items: BotItem[] }>(
          botTarget(bot),
          'bots.items.owner.list',
          { botId: bot.id, summary: true }
        )
        return {
          entries: items
            .filter((item) => item.status === 'needs_you')
            .map((item) => ({ bot, item })),
          unread: 0,
          error: null
        }
      } catch (error) {
        return {
          entries: [],
          unread: readBotItemsNeedingOwner(bot) ?? 0,
          error: error instanceof Error ? error.message : String(error)
        }
      }
    })
    return {
      entries: lists.flatMap((list) => list.entries),
      unread: lists.reduce((sum, list) => sum + list.unread, 0),
      error: lists.find((list) => list.error)?.error ?? null
    }
  }
})

export function useOwnerBotItems(
  hostId: ExecutionHostId,
  bots: readonly Bot[],
  enabled: boolean
): HostSharedView<OwnerBotItems> {
  const question = useMemo<Question>(
    () => ({
      key: asking(bots, hostId)
        .map((bot) => `${bot.id}:${readBotItemsNeedingOwner(bot) ?? '?'}`)
        .join('\0'),
      bots
    }),
    [bots, hostId]
  )
  const view = store.useRead(hostId, question, enabled)
  return useMemo(
    () =>
      view.value || !enabled
        ? view
        : {
            ...view,
            value: {
              entries: [],
              unread: asking(bots, hostId).reduce(
                (sum, bot) => sum + (readBotItemsNeedingOwner(bot) ?? 0),
                0
              ),
              error: null
            }
          },
    [bots, enabled, hostId, view]
  )
}

export const refreshOwnerBotItems = store.refresh
export const resetOwnerBotItemsForTests = store.resetForTests
