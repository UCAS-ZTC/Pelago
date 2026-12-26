// Settle-All (Ctrl/Cmd+Shift+S), single-item settle, and Snooze orchestration for PelagoNeedsYouInbox.
import { useCallback, useEffect } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { botTarget } from '@/lib/bot-hosts'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type { PelagoNeedsYouItem } from './pelago-needs-you-inbox-filter'
import {
  DEFAULT_TRIAGE_SNOOZE_MS,
  settleTriageItems,
  snoozeTriageItem,
  unsettleTriageItems,
  unsnoozeTriageItem
} from './pelago-triage-snooze-store'

function isEditableKeyboardEvent(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false
  }
  return Boolean(
    target.closest('input, textarea, select, [contenteditable="true"], [contenteditable=""], .xterm')
  )
}

export function usePelagoNeedsYouTriageActions({
  progressItems,
  refreshBotItems
}: {
  progressItems: readonly PelagoNeedsYouItem[]
  refreshBotItems: () => Promise<void>
}): {
  settleAllProgressItems: () => void
  settleSingleItem: (item: PelagoNeedsYouItem) => void
  snoozeItem: (item: PelagoNeedsYouItem) => Promise<void>
} {
  const t = useTranslate()

  const settleAllProgressItems = useCallback(() => {
    const ids = progressItems.filter((item) => item.tier === 'items').map((item) => item.id)
    if (ids.length === 0) {
      return
    }
    const settled = settleTriageItems(ids)
    if (settled.length === 0) {
      return
    }
    toast.success(
      t('pelago.triage.settledAllToast', 'Settled {{count}} update(s); decisions preserved.', {
        count: settled.length
      }),
      {
        duration: 5_000,
        action: {
          label: t('pelago.triage.undo', 'Undo'),
          onClick: () => unsettleTriageItems(settled)
        }
      }
    )
  }, [progressItems, t])

  const settleSingleItem = useCallback(
    (item: PelagoNeedsYouItem) => {
      if (item.tier !== 'items') {
        return
      }
      const settled = settleTriageItems([item.id])
      if (settled.length === 0) {
        return
      }
      toast.success(t('pelago.triage.settledOneToast', 'Marked update as read.'), {
        duration: 5_000,
        action: {
          label: t('pelago.triage.undo', 'Undo'),
          onClick: () => unsettleTriageItems(settled)
        }
      })
    },
    [t]
  )

  const snoozeItem = useCallback(
    async (item: PelagoNeedsYouItem) => {
      const until = Date.now() + DEFAULT_TRIAGE_SNOOZE_MS
      if (item.kind === 'bot-item') {
        try {
          await callRuntimeRpc(botTarget(item.bot), 'bots.items.owner.snooze', {
            uids: [item.item.uid],
            until,
            versions: { [item.item.uid]: item.item.version }
          })
          await refreshBotItems()
          toast.success(t('pelago.triage.snoozedToast', 'Snoozed for 2 hours.'))
          return
        } catch {
          // Fall back gracefully to local triage snooze when host does not expose snooze RPC.
        }
      }
      snoozeTriageItem(item.id, until)
      toast.success(t('pelago.triage.snoozedToast', 'Snoozed for 2 hours.'), {
        duration: 5_000,
        action: {
          label: t('pelago.triage.undo', 'Undo'),
          onClick: () => unsnoozeTriageItem(item.id)
        }
      })
    },
    [refreshBotItems, t]
  )

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (
        event.defaultPrevented ||
        !(event.metaKey || event.ctrlKey) ||
        !event.shiftKey ||
        event.altKey ||
        event.key.toLowerCase() !== 's' ||
        isEditableKeyboardEvent(event.target)
      ) {
        return
      }
      if (progressItems.length === 0) {
        return
      }
      event.preventDefault()
      settleAllProgressItems()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [progressItems.length, settleAllProgressItems])

  return { settleAllProgressItems, settleSingleItem, snoozeItem }
}
