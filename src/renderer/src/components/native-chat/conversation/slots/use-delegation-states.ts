// How the tasks this chat handed out stand, asked of the host by their ids; the window's own list holds only the
// newest tasks of the whole company, so an older one looked unknown.
import { useEffect, useMemo, useState } from 'react'
import {
  cannotReadSingleTasks,
  fetchPelagoDelegationStates
} from '@/components/pelago-org/pelago-delegation-read-client'
import { usePelagoOrgState } from '@/components/pelago-org/use-pelago-org-state'
import { ownBotHost } from '@/lib/bot-hosts'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import { BoundedMap } from '../../../../../../shared/collections/bounded-map'
import {
  PELAGO_ACTIVE_DELEGATION_STATUSES,
  PELAGO_TERMINAL_DELEGATION_STATUSES,
  type PelagoDelegationStatus
} from '../../../../../../shared/ztc-bots/pelago-delegation-contract'
import { DELEGATION_STATES_MAX_IDS } from '../../../../../../shared/ztc-bots/pelago-owner-waiting-contract'

const CHANGE_SETTLES_MS = 250
const NO_STATES: ReadonlyMap<string, PelagoDelegationStatus> = new Map()

/** Accepted and canceled tasks never change again, so no chat asks for them twice. */
const settled = new BoundedMap<string, PelagoDelegationStatus>({ maxEntries: 5_000 })

export type DelegationStates = {
  delegationOpenById: ReadonlyMap<string, boolean>
  canceledDelegationIds: ReadonlySet<string>
}

/** `askedIds`: the tasks whose state the chat shows, oldest first, joined by spaces. */
export function useDelegationStates(askedIds: string, enabled: boolean): DelegationStates {
  const [read, setRead] = useState<ReadonlyMap<string, PelagoDelegationStatus>>(NO_STATES)
  const [unsupported, setUnsupported] = useState(false)

  useEffect(() => {
    const ids = askedIds ? askedIds.split(' ') : []
    if (!enabled || unsupported || ids.length === 0) {
      return
    }
    const host = ownBotHost()
    let live = true
    let timer: ReturnType<typeof setTimeout> | null = null
    const ask = async (): Promise<void> => {
      const open = ids.filter((id) => !settled.has(id)).slice(-DELEGATION_STATES_MAX_IDS)
      try {
        const states = open.length > 0 ? await fetchPelagoDelegationStates(open, host.target) : []
        for (const { delegationId, status } of states) {
          if (PELAGO_TERMINAL_DELEGATION_STATUSES.includes(status)) {
            settled.set(delegationId, status)
          }
        }
        if (live) {
          setRead(new Map(states.map((state) => [state.delegationId, state.status])))
        }
      } catch (error) {
        // Not reachable right now: what was known stays shown.
        if (live && cannotReadSingleTasks(error)) {
          setUnsupported(true)
        }
      }
    }
    void ask()
    const stop = onBotsChanged(
      () => {
        if (timer === null) {
          timer = setTimeout(() => {
            timer = null
            void ask()
          }, CHANGE_SETTLES_MS)
        }
      },
      host.hostId,
      { kinds: ['org'] }
    )
    return () => {
      live = false
      stop()
      if (timer !== null) {
        clearTimeout(timer)
      }
    }
  }, [askedIds, enabled, unsupported])

  const { state: org } = usePelagoOrgState({ enabled: enabled && unsupported })
  // A key of words, so a refresh that changed nothing here does not rebuild the transcript.
  const key = useMemo(() => {
    const ids = enabled && askedIds ? askedIds.split(' ') : []
    const listed = new Map(org?.delegations.map((task) => [task.delegationId, task.status]))
    return ids
      .flatMap((id) => {
        const status = settled.get(id) ?? read.get(id) ?? listed.get(id)
        if (!status) {
          return []
        }
        if (PELAGO_ACTIVE_DELEGATION_STATUSES.includes(status)) {
          return [`${id} open`]
        }
        return status === 'canceled'
          ? [`${id} canceled`]
          : PELAGO_TERMINAL_DELEGATION_STATUSES.includes(status)
            ? [`${id} over`]
            : []
      })
      .join('\n')
  }, [askedIds, enabled, org, read])

  return useMemo(() => {
    const delegationOpenById = new Map<string, boolean>()
    const canceledDelegationIds = new Set<string>()
    for (const line of key ? key.split('\n') : []) {
      const [id, word] = line.split(' ')
      delegationOpenById.set(id!, word === 'open')
      if (word === 'canceled') {
        canceledDelegationIds.add(id!)
      }
    }
    return { delegationOpenById, canceledDelegationIds }
  }, [key])
}

export function resetDelegationStatesForTests(): void {
  settled.clear()
}
