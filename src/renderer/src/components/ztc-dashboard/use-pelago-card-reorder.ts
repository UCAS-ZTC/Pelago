// Host-scoped optimistic sortOrder persistence, epoch-safe rollback, and identity-keyed DnD state for PelagoCardsSection.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { ZtcCardRecord } from '../../../../shared/ztc-cards/ztc-card-types'
import {
  applyOptimisticCardOrder,
  chunkPelagoCardOrderUpdates,
  computeResetCardOrderUpdates,
  computeZoneReorderUpdates,
  hasCustomPelagoCardOrder,
  partitionPelagoCards,
  pelagoCardKey,
  type PelagoCardOrderUpdate
} from './pelago-card-ordering'
import { updateZtcCardMeta, type ZtcCardsRuntimeTarget } from './ztc-cards-client'

export const PELAGO_CARD_DRAG_MIME = 'application/x-pelago-card-drag'

export type PelagoCardDragSlot = { zone: 'pinned' | 'regular'; key: string } | null

export function usePelagoCardReorder({
  hostId,
  target,
  offline,
  filtersActive,
  cards,
  filteredCards,
  onRefreshCards
}: {
  hostId: ExecutionHostId
  target: ZtcCardsRuntimeTarget
  offline: boolean
  filtersActive: boolean
  cards: readonly ZtcCardRecord[]
  filteredCards: readonly ZtcCardRecord[]
  onRefreshCards: () => Promise<void>
}) {
  const t = useTranslate()
  const mountedRef = useRef(true)
  const hostIdRef = useRef(hostId)
  const epochRef = useRef(0)
  const busyHostsRef = useRef(new Set<string>())
  useLayoutEffect(() => {
    hostIdRef.current = hostId
    epochRef.current += 1
  }, [hostId])
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const [orderOverrides, setOrderOverrides] = useState<ReadonlyMap<string, number>>(() => new Map())
  const [reorderingHostIds, setReorderingHostIds] = useState<readonly string[]>([])
  const [dragState, setDragState] = useState<PelagoCardDragSlot>(null)
  const [dropTarget, setDropTarget] = useState<PelagoCardDragSlot>(null)
  const [prevHostId, setPrevHostId] = useState(hostId)
  if (prevHostId !== hostId) {
    setPrevHostId(hostId)
    setOrderOverrides(new Map())
    setDragState(null)
    setDropTarget(null)
  }

  // Clear stuck drag state if the dragged handle unmounts mid-drag due to a live card update.
  useEffect(() => {
    if (!dragState) {
      return undefined
    }
    const clearDrag = (): void => {
      setDragState(null)
      setDropTarget(null)
    }
    window.addEventListener('dragend', clearDrag)
    window.addEventListener('drop', clearDrag)
    return () => {
      window.removeEventListener('dragend', clearDrag)
      window.removeEventListener('drop', clearDrag)
    }
  }, [dragState])

  // Retain optimistic overrides only for cards whose server record has not yet caught up.
  const effectiveOverrides = useMemo(() => {
    if (orderOverrides.size === 0) {
      return orderOverrides
    }
    const pending = new Map<string, number>()
    for (const card of cards) {
      const key = pelagoCardKey(card)
      const desired = orderOverrides.get(key)
      if (desired !== undefined && card.sortOrder !== desired) {
        pending.set(key, desired)
      }
    }
    return pending
  }, [cards, orderOverrides])

  const orderedAllCards = useMemo(
    () => applyOptimisticCardOrder(cards, effectiveOverrides),
    [cards, effectiveOverrides]
  )
  const orderedFilteredCards = useMemo(
    () => applyOptimisticCardOrder(filteredCards, effectiveOverrides),
    [filteredCards, effectiveOverrides]
  )
  const { pinned: pinnedCards, regular: regularCards } = useMemo(
    () => partitionPelagoCards(orderedFilteredCards),
    [orderedFilteredCards]
  )
  const hasCustomOrder = useMemo(() => hasCustomPelagoCardOrder(orderedAllCards), [orderedAllCards])
  const reordering = reorderingHostIds.includes(hostId)

  const commitOrderUpdates = (updates: PelagoCardOrderUpdate[]) => {
    const startedHost = hostId
    if (updates.length === 0 || busyHostsRef.current.has(startedHost) || offline) {
      return
    }
    const runEpoch = ++epochRef.current
    const runTarget = target
    const prevOrderByKey = new Map(cards.map((c) => [pelagoCardKey(c), c.sortOrder]))
    const nextOverrides = new Map(effectiveOverrides)
    for (const item of updates) {
      nextOverrides.set(pelagoCardKey(item), item.sortOrder)
    }
    busyHostsRef.current.add(startedHost)
    setReorderingHostIds((prev) => (prev.includes(startedHost) ? prev : [...prev, startedHost]))
    setOrderOverrides(nextOverrides)

    const isSameRun = () =>
      mountedRef.current && hostIdRef.current === startedHost && epochRef.current === runEpoch

    void runWithFinally(
      async () => {
        const applied: PelagoCardOrderUpdate[] = []
        try {
          // Bounded-concurrency batches of 8 keep 100-card reorders fast without hammering IPC.
          for (const chunk of chunkPelagoCardOrderUpdates(updates)) {
            const results = await Promise.allSettled(
              chunk.map((item) => updateZtcCardMeta(item, runTarget).then(() => item))
            )
            let firstError: unknown = null
            for (const result of results) {
              if (result.status === 'fulfilled') {
                applied.push(result.value)
              } else if (firstError === null) {
                firstError = result.reason
              }
            }
            if (firstError !== null) {
              throw firstError
            }
          }
        } catch (err) {
          // Best-effort bounded rollback of all prior successful writes in this batch if any write fails.
          const rollbackUpdates: PelagoCardOrderUpdate[] = []
          for (const prevItem of applied) {
            const oldOrder = prevOrderByKey.get(pelagoCardKey(prevItem))
            if (typeof oldOrder === 'number' && Number.isFinite(oldOrder)) {
              rollbackUpdates.push({ ...prevItem, sortOrder: oldOrder })
            }
          }
          for (const chunk of chunkPelagoCardOrderUpdates(rollbackUpdates)) {
            await Promise.all(
              chunk.map((item) => updateZtcCardMeta(item, runTarget).catch(() => undefined))
            )
          }
          if (isSameRun()) {
            setOrderOverrides(new Map())
            await onRefreshCards().catch(() => undefined)
            if (isSameRun()) {
              toast.error(
                err instanceof Error
                  ? err.message
                  : t('pelago.cards.reorderFailed', 'Failed to save card order.')
              )
            }
          }
          return
        }
        if (isSameRun()) {
          await onRefreshCards().catch(() => undefined)
        }
      },
      () => {
        busyHostsRef.current.delete(startedHost)
        if (mountedRef.current) {
          setReorderingHostIds((prev) => prev.filter((id) => id !== startedHost))
        }
      }
    )
  }

  const handleZoneMove = (
    zoneCards: readonly ZtcCardRecord[],
    fromIndex: number,
    toIndex: number
  ) => {
    if (filtersActive || offline) {
      return
    }
    commitOrderUpdates(computeZoneReorderUpdates(zoneCards, fromIndex, toIndex))
  }

  const handleZoneDropByKey = (
    zoneCards: readonly ZtcCardRecord[],
    fromKey: string,
    toKey: string
  ) => {
    if (fromKey === toKey || filtersActive || offline) {
      return
    }
    const fromIndex = zoneCards.findIndex((card) => pelagoCardKey(card) === fromKey)
    const toIndex = zoneCards.findIndex((card) => pelagoCardKey(card) === toKey)
    if (fromIndex !== -1 && toIndex !== -1 && fromIndex !== toIndex) {
      commitOrderUpdates(computeZoneReorderUpdates(zoneCards, fromIndex, toIndex))
    }
  }

  const handleResetOrder = () => {
    if (filtersActive || offline) {
      return
    }
    commitOrderUpdates(computeResetCardOrderUpdates(orderedAllCards))
  }

  return {
    orderedFilteredCards,
    pinnedCards,
    regularCards,
    hasCustomOrder,
    reordering,
    dragState,
    dropTarget,
    setDragState,
    setDropTarget,
    handleZoneMove,
    handleZoneDropByKey,
    handleResetOrder
  }
}
