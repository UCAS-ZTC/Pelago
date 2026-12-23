// Live subscribed Pelago Org state hook split out from pelago-org-client.ts for file-size hygiene.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { ownBotHost } from '@/lib/bot-hosts'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import { runWithFinally } from '@/lib/run-with-finally'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import {
  fetchPelagoOrgState,
  type PelagoOrgRpcTarget,
  type PelagoOrgStateSnapshot
} from './pelago-org-client'
import { publishPelagoOrgTerminology } from './pelago-org-display'

const orgSnapshotByHost = new Map<string, PelagoOrgStateSnapshot>()
const orgSnapshotListeners = new Set<() => void>()

function publishOrgSnapshot(hostId: string, snapshot: PelagoOrgStateSnapshot): void {
  orgSnapshotByHost.set(hostId, snapshot)
  for (const listener of orgSnapshotListeners) {
    listener()
  }
}

export function usePelagoOrgState(options?: {
  hostId?: ExecutionHostId
  target?: PelagoOrgRpcTarget
  enabled?: boolean
}): {
  state: PelagoOrgStateSnapshot | null
  loading: boolean
  error: string | null
  refresh: () => Promise<void>
} {
  const t = useTranslate()
  const hostId = options?.hostId ?? ownBotHost().hostId
  const enabled = options?.enabled !== false
  const rawTarget = options?.target ?? ownBotHost().target
  const envId = rawTarget.kind === 'environment' ? rawTarget.environmentId : null
  const target = useMemo<PelagoOrgRpcTarget>(
    () => (envId === null ? { kind: 'local' } : { kind: 'environment', environmentId: envId }),
    [envId]
  )
  const [state, setState] = useState<PelagoOrgStateSnapshot | null>(
    () => orgSnapshotByHost.get(hostId) ?? null
  )
  const [loading, setLoading] = useState(enabled)
  const [error, setError] = useState<string | null>(null)
  const seqRef = useRef(0)
  const activeHostIdRef = useRef(hostId)
  useLayoutEffect(() => {
    activeHostIdRef.current = hostId
  }, [hostId])

  const refresh = useCallback(async () => {
    if (!enabled || activeHostIdRef.current !== hostId) {
      if (!enabled) {
        setLoading(false)
      }
      return
    }
    const seq = ++seqRef.current
    await runWithFinally(
      async () => {
        try {
          const next = await fetchPelagoOrgState(target)
          if (seq !== seqRef.current || activeHostIdRef.current !== hostId) {
            return
          }
          publishOrgSnapshot(hostId, next)
          setState(next)
          if (next.orgTerminology) {
            publishPelagoOrgTerminology(hostId, next.orgTerminology)
          }
          setError(null)
        } catch (err) {
          if (seq !== seqRef.current || activeHostIdRef.current !== hostId) {
            return
          }
          const rawMsg = err instanceof Error ? err.message : ''
          const friendly = /method_not_found|unknown method/i.test(rawMsg)
            ? t(
                'ztc.org.remoteUnsupported',
                'This remote host runs an older version that does not support Pelago Org & Governance yet. Update the remote host to enable it.'
              )
            : rawMsg || t('ztc.org.loadFailed', 'Failed to load organization state.')
          setError(friendly)
        }
      },
      () => {
        if (seq === seqRef.current && activeHostIdRef.current === hostId) {
          setLoading(false)
        }
      }
    )
  }, [enabled, hostId, t, target])

  useEffect(() => {
    const syncCached = () => setState(orgSnapshotByHost.get(hostId) ?? null)
    orgSnapshotListeners.add(syncCached)
    if (!enabled) {
      seqRef.current += 1
      syncCached()
      setLoading(false)
      return () => {
        orgSnapshotListeners.delete(syncCached)
      }
    }
    const cached = orgSnapshotByHost.get(hostId) ?? null
    setState(cached)
    setError(null)
    setLoading(cached === null)
    void refresh()
    const stopBots = onBotsChanged(() => void refresh(), hostId, {
      kinds: ['bot', 'org', 'events', 'settings']
    })
    return () => {
      orgSnapshotListeners.delete(syncCached)
      stopBots()
    }
  }, [enabled, hostId, refresh])

  return { state, loading, error, refresh }
}
