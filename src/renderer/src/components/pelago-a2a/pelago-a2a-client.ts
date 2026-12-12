// Typed renderer RPC client and live subscription hook for Pelago Cross-Team A2A (`pelago.a2a.*`).
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { ownBotHost } from '@/lib/bot-hosts'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import { runWithFinally } from '@/lib/run-with-finally'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { RuntimeRpcCallError } from '@/runtime/rpc/calls/runtime-rpc-result'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type {
  PelagoA2aClientTokenMeta,
  PelagoA2aPeerConfig,
  PelagoA2aServerConfig,
  PelagoA2aStatusSnapshot,
  PelagoA2aTask
} from '../../../../shared/pelago-a2a/pelago-a2a-contract'

export type PelagoA2aRpcTarget = Parameters<typeof callRuntimeRpc>[0]
const defaultTarget = (): PelagoA2aRpcTarget => ownBotHost().target

export function isLegacyA2aRpcError(err: unknown): boolean {
  if (err instanceof RuntimeRpcCallError && err.code === 'method_not_found') {
    return true
  }
  const msg = err instanceof Error ? err.message : String(err)
  return /method_not_found|unknown method|not implemented/i.test(msg)
}

export function fetchPelagoA2aStatus(
  target: PelagoA2aRpcTarget = defaultTarget()
): Promise<PelagoA2aStatusSnapshot> {
  return callRuntimeRpc(target, 'pelago.a2a.status', {})
}

export function configurePelagoA2aServer(
  params: Partial<
    Pick<
      PelagoA2aServerConfig,
      | 'enabled'
      | 'bindHost'
      | 'port'
      | 'publicBaseUrl'
      | 'publicCard'
      | 'companyName'
      | 'companyDescription'
      | 'exposedPipelineIds'
    >
  >,
  target: PelagoA2aRpcTarget = defaultTarget()
): Promise<PelagoA2aStatusSnapshot> {
  return callRuntimeRpc(target, 'pelago.a2a.server.configure', params)
}

export function createPelagoA2aToken(
  params: {
    label: string
    allowedSkillIds: string[]
    maxRequestsPerHour?: number
    maxCostUsdPerRun?: number
  },
  target: PelagoA2aRpcTarget = defaultTarget()
): Promise<{ token: PelagoA2aClientTokenMeta; rawToken: string }> {
  return callRuntimeRpc(target, 'pelago.a2a.tokens.create', params)
}

export function revokePelagoA2aToken(
  tokenId: string,
  target: PelagoA2aRpcTarget = defaultTarget()
): Promise<{ removed: boolean }> {
  return callRuntimeRpc(target, 'pelago.a2a.tokens.revoke', { tokenId })
}

export function upsertPelagoA2aPeerRpc(
  params: {
    peerId?: string
    name: string
    cardUrl: string
    endpointUrl?: string
    allowPrivateNetwork?: boolean
    authKind?: 'none' | 'bearer'
    bearerToken?: string | null
    enabled?: boolean
  },
  target: PelagoA2aRpcTarget = defaultTarget()
): Promise<{ peer: PelagoA2aPeerConfig }> {
  return callRuntimeRpc(target, 'pelago.a2a.peers.upsert', params)
}

export function probePelagoA2aPeerRpc(
  peerId: string,
  target: PelagoA2aRpcTarget = defaultTarget()
): Promise<{ peer: PelagoA2aPeerConfig }> {
  return callRuntimeRpc(target, 'pelago.a2a.peers.probe', { peerId })
}

export function removePelagoA2aPeerRpc(
  peerId: string,
  target: PelagoA2aRpcTarget = defaultTarget()
): Promise<{ removed: boolean }> {
  return callRuntimeRpc(target, 'pelago.a2a.peers.remove', { peerId })
}

export function sendPelagoA2aPeerTaskRpc(
  params: {
    peerId: string
    skillId?: string
    text: string
    data?: Record<string, unknown>
    timeoutMs?: number
  },
  target: PelagoA2aRpcTarget = defaultTarget()
): Promise<{ peer: PelagoA2aPeerConfig; task: PelagoA2aTask }> {
  return callRuntimeRpc(target, 'pelago.a2a.peers.send', params)
}

export function usePelagoA2aSnapshot(options?: {
  hostId?: ExecutionHostId
  target?: PelagoA2aRpcTarget
  enabled?: boolean
}) {
  const t = useTranslate()
  const hostId = options?.hostId ?? ownBotHost().hostId
  const enabled = options?.enabled !== false
  const rawTarget = options?.target ?? defaultTarget()
  const envId = rawTarget.kind === 'environment' ? rawTarget.environmentId : null
  const target = useMemo<PelagoA2aRpcTarget>(
    () => (envId === null ? { kind: 'local' } : { kind: 'environment', environmentId: envId }),
    [envId]
  )
  const [state, setState] = useState<{
    hostId: ExecutionHostId
    snapshot: PelagoA2aStatusSnapshot | null
    unsupported: boolean
    error: string | null
  }>({ hostId, snapshot: null, unsupported: false, error: null })
  const [loading, setLoading] = useState(enabled)
  const seqRef = useRef(0)
  const activeHostIdRef = useRef(hostId)
  useLayoutEffect(() => {
    activeHostIdRef.current = hostId
  }, [hostId])

  const loadFailedLabel = t('pelago.a2a.loadFailed', 'Failed to load Cross-Team A2A settings.')

  const refresh = useCallback(async () => {
    if (!enabled) {
      setLoading(false)
      return
    }
    const seq = (seqRef.current += 1)
    const callHostId = hostId
    setLoading(true)
    await runWithFinally(
      async () => {
        try {
          const snap = await fetchPelagoA2aStatus(target)
          if (seq !== seqRef.current || activeHostIdRef.current !== callHostId) {
            return
          }
          setState({ hostId: callHostId, snapshot: snap, unsupported: false, error: null })
        } catch (err) {
          if (seq !== seqRef.current || activeHostIdRef.current !== callHostId) {
            return
          }
          if (isLegacyA2aRpcError(err)) {
            setState({ hostId: callHostId, snapshot: null, unsupported: true, error: null })
          } else {
            setState({
              hostId: callHostId,
              snapshot: null,
              unsupported: false,
              error: err instanceof Error ? err.message : loadFailedLabel
            })
          }
        }
      },
      () => {
        if (seq === seqRef.current && activeHostIdRef.current === callHostId) {
          setLoading(false)
        }
      }
    )
  }, [enabled, hostId, loadFailedLabel, target])

  useEffect(() => {
    void refresh()
  }, [refresh])

  useEffect(() => {
    if (!enabled) {
      return
    }
    return onBotsChanged(() => void refresh(), hostId, { kinds: ['a2a', 'pipelines'] })
  }, [enabled, hostId, refresh])

  const sameHost = state.hostId === hostId
  return {
    snapshot: sameHost ? state.snapshot : null,
    loading,
    unsupported: sameHost ? state.unsupported : false,
    error: sameHost ? state.error : null,
    refresh
  }
}
