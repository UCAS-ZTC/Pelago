// Reads the opened matter, and again whenever something of the company changes while it is shown.
import { useCallback, useEffect, useRef, useState } from 'react'
import { cannotReadSingleTasks } from '@/components/pelago-org/pelago-delegation-read-client'
import type { PelagoOrgRpcTarget } from '@/components/pelago-org/pelago-org-client'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import { useNow } from '@/lib/window-activity/use-now'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { PelagoMatterDetails, PelagoMatterRef } from '../../../../shared/ztc-bots/pelago-matter-contract'
import { fetchPelagoMatter } from './pelago-matter-client'

/** Changes come in bursts while somebody works; they are read together. */
const CHANGES_TOGETHER_MS = 800

export type MatterView = {
  matter: PelagoMatterDetails | null
  /** Kept with the last good read, which stays in sight. */
  error: string | null
  /** No matter stands behind what was clicked, or the host cannot show one. */
  isNone: boolean
  refresh: () => Promise<void>
}

export function usePelagoMatter(
  hostId: ExecutionHostId,
  ref: PelagoMatterRef,
  target: PelagoOrgRpcTarget
): MatterView {
  const [state, setState] = useState<Omit<MatterView, 'refresh'>>({ matter: null, error: null, isNone: false })
  const asked = useRef({ ref, target })
  const latest = useRef(0)
  const isMounted = useRef(true)
  const minute = useNow(60_000)

  const refresh = useCallback(async (): Promise<void> => {
    latest.current += 1
    const turn = latest.current
    const show = (next: (before: Omit<MatterView, 'refresh'>) => Omit<MatterView, 'refresh'>): void => {
      // An answer that was overtaken by a newer one is old news.
      if (isMounted.current && turn === latest.current) {
        setState(next)
      }
    }
    try {
      const matter = await fetchPelagoMatter(asked.current.ref, asked.current.target)
      if (matter) {
        // From here on by its own name: what was clicked may be settled and gone by then.
        asked.current = { ...asked.current, ref: matter.ref }
      }
      show((before) => ({ matter: matter ?? before.matter, error: null, isNone: !matter && !before.matter }))
    } catch (error) {
      console.warn('[pelago-matter] could not be read:', error)
      show((before) => ({
        ...before,
        error: error instanceof Error ? error.message : String(error),
        isNone: before.matter === null && cannotReadSingleTasks(error)
      }))
    }
  }, [])

  useEffect(() => {
    isMounted.current = true
    return () => {
      isMounted.current = false
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [minute, refresh])

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const stop = onBotsChanged(
      () => {
        if (timer === undefined) {
          timer = setTimeout(() => {
            timer = undefined
            void refresh()
          }, CHANGES_TOGETHER_MS)
        }
      },
      hostId,
      { kinds: ['org', 'pipelines', 'automations', 'bot', 'chats', 'status'] }
    )
    return () => {
      clearTimeout(timer)
      stop()
    }
  }, [hostId, refresh])

  return { ...state, refresh }
}
