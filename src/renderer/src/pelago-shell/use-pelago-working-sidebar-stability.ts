// 2-second anti-jitter debounce + active-row pin for the sidebar Working list so rows never jump under clicks.
import { useEffect, useMemo, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { selectWorktreeActivityStatus } from '@/components/sidebar/workspace-card/activity/use-worktree-activity-status'
import { useAppStore } from '@/store/index'
import type { AppState } from '@/store/types'
import { chatPaneKeySessionId } from '../../../shared/agent-session/view/chat-pane-address'
import type { Bot } from '../../../shared/bot-types'
import { foldBotStatus } from '../../../shared/bots/bot-row-status'
import { folderWorkspaceKey } from '../../../shared/workspace/identity/workspace-scope'

export const WORKING_SIDEBAR_DEBOUNCE_MS = 2_000

/** Reads which bots currently have an active working status via the canonical worktree status selector. */
export function useLiveWorkingBotIds(bots: readonly Bot[]): readonly string[] {
  return useAppStore(
    useShallow((state) => {
      const out: string[] = []
      for (const bot of bots) {
        if (bot.paused || !bot.folderWorkspaceId) {
          continue
        }
        const key = folderWorkspaceKey(bot.folderWorkspaceId)
        if (foldBotStatus(selectWorktreeActivityStatus(state, key), bot.paused) === 'working') {
          out.push(bot.id)
        }
      }
      return out
    })
  )
}

/** The chat an employee is busy in now: their main chat if that is one of them, else the one that started
 *  last. Null when none is known here, such as for a terminal agent. */
export function busyChatOf(
  { agentStatusByPaneKey }: Pick<AppState, 'agentStatusByPaneKey'>,
  bot: Pick<Bot, 'chatSessionId' | 'folderWorkspaceId'>
): string | null {
  const home = folderWorkspaceKey(bot.folderWorkspaceId)
  let newest: { sessionId: string; at: number } | null = null
  for (const [paneKey, { state, worktreeId, stateStartedAt }] of agentStatusByPaneKey) {
    const sessionId = state === 'working' && worktreeId === home ? chatPaneKeySessionId(paneKey) : null
    if (sessionId && sessionId === bot.chatSessionId) {
      return sessionId
    }
    if (sessionId && stateStartedAt > (newest?.at ?? 0)) {
      newest = { sessionId, at: stateStartedAt }
    }
  }
  return newest?.sessionId ?? null
}

/**
 * Stabilizes the `Working` sidebar list:
 * - Preserves slot order as bots join (no mid-click reshuffling);
 * - Pins the currently active row (`activeBotId`) while selected so it never collapses away under focus;
 * - Holds departing non-active rows for `debounceMs` (default 2000ms) before collapsing/reordering.
 */
export function usePelagoWorkingSidebarStability<T extends { id: string }>({
  items,
  liveWorkingIds,
  activeItemId,
  debounceMs = WORKING_SIDEBAR_DEBOUNCE_MS
}: {
  items: readonly T[]
  liveWorkingIds: readonly string[]
  activeItemId: string | null
  debounceMs?: number
}): {
  stableWorkingItems: T[]
  liveWorkingSet: ReadonlySet<string>
  activePinnedId: string | null
} {
  const liveWorkingKey = liveWorkingIds.join('\0')
  const liveWorkingSet = useMemo<ReadonlySet<string>>(
    () => new Set(liveWorkingKey ? liveWorkingKey.split('\0') : []),
    [liveWorkingKey]
  )
  const itemById = useMemo(() => new Map(items.map((item) => [item.id, item])), [items])
  const [orderedIds, setOrderedIds] = useState<string[]>(() => [...liveWorkingIds])
  const timersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map())

  useEffect(() => {
    const timers = timersRef.current
    // 1. Add newly working items in stable append order and cancel pending departure timers for live/active rows.
    setOrderedIds((prev) => {
      const existing = new Set(prev)
      let changed = false
      const next = prev.filter((id) => {
        if (!itemById.has(id)) {
          changed = true
          return false
        }
        return true
      })
      for (const id of liveWorkingSet) {
        if (itemById.has(id) && !existing.has(id)) {
          next.push(id)
          existing.add(id)
          changed = true
        }
      }
      return changed ? next : prev
    })

    // 2. Cancel timers for anything currently live or pinned as active.
    for (const [id, handle] of timers.entries()) {
      if (liveWorkingSet.has(id) || id === activeItemId || !itemById.has(id)) {
        clearTimeout(handle)
        timers.delete(id)
      }
    }
  }, [activeItemId, itemById, liveWorkingSet])

  useEffect(() => {
    const timers = timersRef.current
    // 3. Schedule 2s debounced removal for items that are neither live nor pinned as active.
    for (const id of orderedIds) {
      if (liveWorkingSet.has(id) || id === activeItemId) {
        const existing = timers.get(id)
        if (existing) {
          clearTimeout(existing)
          timers.delete(id)
        }
        continue
      }
      if (!timers.has(id)) {
        const handle = setTimeout(() => {
          timers.delete(id)
          setOrderedIds((prev) => prev.filter((entry) => entry !== id))
        }, debounceMs)
        timers.set(id, handle)
      }
    }
  }, [activeItemId, debounceMs, liveWorkingSet, orderedIds])

  useEffect(
    () => () => {
      for (const handle of timersRef.current.values()) {
        clearTimeout(handle)
      }
      timersRef.current.clear()
    },
    []
  )

  const stableWorkingItems = useMemo(
    () => orderedIds.flatMap((id) => {
      const found = itemById.get(id)
      return found ? [found] : []
    }),
    [itemById, orderedIds]
  )
  const activePinnedId =
    activeItemId !== null && orderedIds.includes(activeItemId) && !liveWorkingSet.has(activeItemId)
      ? activeItemId
      : null

  return { stableWorkingItems, liveWorkingSet, activePinnedId }
}
