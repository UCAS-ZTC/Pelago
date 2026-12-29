// What the employees of one computer suggest doing next, newest first.
import { useEffect, useMemo, useState } from 'react'
import { botHostTarget } from '@/lib/bot-hosts'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type { Bot } from '../../../../shared/bot-types'
import type { Suggestion } from '../../../../shared/bots/bot-look-around'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'

export type EmployeeSuggestion = { bot: Bot; item: Suggestion }
type ByEmployee = Readonly<Record<string, readonly Suggestion[]>>

const NONE: ByEmployee = {}

export function listEmployeeSuggestions(
  bots: readonly Bot[],
  byEmployee: ByEmployee
): EmployeeSuggestion[] {
  return bots
    .flatMap((bot) => (byEmployee[bot.id] ?? []).map((item) => ({ bot, item })))
    .toSorted((left, right) => right.item.createdAt - left.item.createdAt)
}

export function useEmployeeSuggestions(
  hostId: ExecutionHostId,
  bots: readonly Bot[],
  offline: boolean
): readonly EmployeeSuggestion[] {
  const [read, setRead] = useState<{ hostId: ExecutionHostId; byEmployee: ByEmployee } | null>(null)
  useEffect(() => {
    if (offline) {
      return undefined
    }
    let latest = 0
    const refresh = (): void => {
      const mine = (latest += 1)
      // A host of an older version has no such list: then there is nothing to show.
      void callRuntimeRpc<{ suggestions: ByEmployee }>(botHostTarget(hostId), 'bots.upNext.list')
        .then(({ suggestions }) => suggestions, () => NONE)
        .then((byEmployee) => {
          if (mine === latest) {
            setRead({ hostId, byEmployee })
          }
        })
    }
    refresh()
    const stop = onBotsChanged(refresh, hostId, { kinds: ['lookAround', 'bot'] })
    return () => {
      latest += 1
      stop()
    }
  }, [hostId, offline])
  const byEmployee = read?.hostId === hostId ? read.byEmployee : NONE
  return useMemo(() => listEmployeeSuggestions(bots, byEmployee), [bots, byEmployee])
}
