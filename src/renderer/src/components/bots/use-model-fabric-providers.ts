// Lightweight race-safe hook fetching Model Fabric providers with live cross-view sync via onBotsChanged.
import { useEffect, useRef, useState } from 'react'
import { listModelFabricProviders } from '@/components/settings/bots/ztc-shared/pelago-model-fabric-client'
import { isLegacyModelFabricRpcError } from '@/components/settings/bots/ztc-shared/pelago-model-fabric-labels'
import type { ZtcSharedRuntimeTarget } from '@/components/settings/bots/ztc-shared/ztc-shared-bot-client'
import { botHostTarget, ownBotHost } from '@/lib/bot-hosts'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import { getRuntimeTargetHostId } from '@/runtime/rpc/targets/runtime-client-target'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type {
  ModelFabricProvider,
  ModelFabricRouteGroup
} from '../../../../shared/model-fabric/model-fabric-schemas'

type FetchState = {
  scopeKey: string | null
  settledKey: string | null
  providers: ModelFabricProvider[]
  routeGroups: ModelFabricRouteGroup[]
  unsupported: boolean
  known: boolean
}

export function useModelFabricProviders(options: {
  hostId?: ExecutionHostId
  target?: ZtcSharedRuntimeTarget
  enabled?: boolean
}): {
  providers: readonly ModelFabricProvider[]
  routeGroups: readonly ModelFabricRouteGroup[]
  loading: boolean
  unsupported: boolean
  /** The host answered, so an empty list means there is no provider. */
  known: boolean
  reload: () => void
} {
  const { hostId, target, enabled = true } = options
  const envId =
    target?.kind === 'environment'
      ? target.environmentId
      : hostId
        ? (() => {
            const resolved = botHostTarget(hostId)
            return resolved.kind === 'environment' ? resolved.environmentId : null
          })()
        : null
  const scopeKey = envId ? `env:${envId}` : 'local'
  const [fetchEpoch, setFetchEpoch] = useState(0)
  const activeRunKey = `${enabled ? '1' : '0'}:${scopeKey}#${fetchEpoch}`
  const [state, setState] = useState<FetchState>({
    scopeKey: null,
    settledKey: null,
    providers: [],
    routeGroups: [],
    unsupported: false,
    known: false
  })
  const seqRef = useRef(0)

  const resolvedHostId: ExecutionHostId =
    hostId ??
    getRuntimeTargetHostId(
      envId ? { kind: 'environment', environmentId: envId } : ownBotHost().target
    )

  useEffect(() => {
    if (!enabled) {
      return
    }
    const seq = ++seqRef.current
    const resolvedTarget: ZtcSharedRuntimeTarget = envId
      ? { kind: 'environment', environmentId: envId }
      : ownBotHost().target
    void listModelFabricProviders(resolvedTarget)
      .then((res) => {
        if (seqRef.current === seq) {
          setState({
            scopeKey,
            settledKey: activeRunKey,
            providers: res.providers,
            routeGroups: res.routeGroups ?? [],
            unsupported: false,
            known: true
          })
        }
      })
      .catch((err: unknown) => {
        if (seqRef.current === seq) {
          setState({
            scopeKey,
            settledKey: activeRunKey,
            providers: [],
            routeGroups: [],
            unsupported: isLegacyModelFabricRpcError(err),
            known: false
          })
        }
      })
    return () => {
      seqRef.current += 1
    }
  }, [activeRunKey, enabled, envId, scopeKey])

  useEffect(() => {
    if (!enabled) {
      return
    }
    return onBotsChanged(() => setFetchEpoch((n) => n + 1), resolvedHostId, {
      kinds: ['settings']
    })
  }, [enabled, resolvedHostId])

  const reload = () => setFetchEpoch((n) => n + 1)

  if (!enabled) {
    return { providers: [], routeGroups: [], loading: false, unsupported: false, known: false, reload }
  }
  if (state.scopeKey !== scopeKey) {
    return { providers: [], routeGroups: [], loading: true, unsupported: false, known: false, reload }
  }
  return {
    providers: state.providers,
    routeGroups: state.routeGroups,
    loading: state.settledKey !== activeRunKey,
    unsupported: state.unsupported,
    known: state.known,
    reload
  }
}
