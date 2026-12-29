// Live standing-permissions hook: loads `bots.standing.list`, refreshes on bot/settings changes, and revokes entries.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ownBotHost } from '@/lib/bot-hosts'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import { runWithFinally } from '@/lib/run-with-finally'
import { getRuntimeTargetHostId } from '@/runtime/rpc/targets/runtime-client-target'
import type { PelagoStandingPermission } from '../../../../shared/ztc-bots/pelago-standing-permission'
import type { PelagoOrgRpcTarget } from './pelago-org-client'
import {
  listPelagoStandingPermissions,
  revokePelagoStandingPermission
} from './pelago-standing-client'

export type PelagoStandingPermissionsState = {
  permissions: readonly PelagoStandingPermission[]
  /** True once the host answered with a real list (false on older hosts or before first load). */
  loaded: boolean
  loading: boolean
  error: unknown
  readAt: number
  revokingIds: ReadonlySet<string>
  reload: (silent?: boolean) => Promise<void>
  revoke: (id: string) => Promise<{ ok: true } | { ok: false; error: unknown }>
}

export function usePelagoStandingPermissions(options?: {
  target?: PelagoOrgRpcTarget
  enabled?: boolean
}): PelagoStandingPermissionsState {
  const enabled = options?.enabled !== false
  const rawTarget = options?.target ?? ownBotHost().target
  const envId = rawTarget.kind === 'environment' ? rawTarget.environmentId : null
  const target = useMemo<PelagoOrgRpcTarget>(
    () => (envId === null ? { kind: 'local' } : { kind: 'environment', environmentId: envId }),
    [envId]
  )
  const hostId = getRuntimeTargetHostId(target)

  const [permissions, setPermissions] = useState<readonly PelagoStandingPermission[]>([])
  const [loaded, setLoaded] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [readAt, setReadAt] = useState(0)
  const [revokingIds, setRevokingIds] = useState<ReadonlySet<string>>(() => new Set())
  const revokingRef = useRef<Set<string>>(new Set())
  const seqRef = useRef(0)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const reload = useCallback(
    async (silent = false): Promise<void> => {
      const seq = ++seqRef.current
      if (!enabled) {
        if (mountedRef.current) {
          setLoading(false)
        }
        return
      }
      if (!silent && mountedRef.current) {
        setLoading(true)
        setError(null)
      }
      await runWithFinally(
        async () => {
          try {
            const list = await listPelagoStandingPermissions(target)
            if (!mountedRef.current || seq !== seqRef.current) {
              return
            }
            if (list === null) {
              throw new Error('The host gave no list of what was allowed.')
            }
            setPermissions(list)
            setLoaded(true)
            setReadAt(Date.now())
            setError(null)
          } catch (err) {
            if (!mountedRef.current || seq !== seqRef.current) {
              return
            }
            console.warn('[standing] list not read', err)
            if (!silent) {
              setError(err)
            }
          }
        },
        () => {
          if (mountedRef.current && seq === seqRef.current) {
            setLoading(false)
          }
        }
      )
    },
    [enabled, target]
  )

  useEffect(() => {
    if (!enabled) {
      setPermissions([])
      setLoaded(false)
      setError(null)
      setLoading(false)
      return
    }
    void reload(false)
    return onBotsChanged(() => void reload(true), hostId, {
      kinds: ['bot', 'org', 'settings']
    })
  }, [enabled, hostId, reload])

  const revoke = useCallback(
    async (id: string): Promise<{ ok: true } | { ok: false; error: unknown }> => {
      if (revokingRef.current.has(id)) {
        return { ok: false, error: new Error('already_revoking') }
      }
      revokingRef.current.add(id)
      if (mountedRef.current) {
        setRevokingIds(new Set(revokingRef.current))
      }
      let result: { ok: true } | { ok: false; error: unknown } = { ok: false, error: null }
      await runWithFinally(
        async () => {
          try {
            await revokePelagoStandingPermission(id, target)
            if (mountedRef.current) {
              setPermissions((prev) => prev.filter((item) => item.id !== id))
              setReadAt(Date.now())
            }
            result = { ok: true }
            void reload(true)
          } catch (err) {
            result = { ok: false, error: err }
          }
        },
        () => {
          revokingRef.current.delete(id)
          if (mountedRef.current) {
            setRevokingIds(new Set(revokingRef.current))
          }
        }
      )
      return result
    },
    [reload, target]
  )

  return { permissions, loaded, loading, error, readAt, revokingIds, reload, revoke }
}
