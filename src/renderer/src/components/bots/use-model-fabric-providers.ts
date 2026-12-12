// Lightweight race-safe hook fetching Model Fabric providers for a host target (React Compiler safe).
import { useEffect, useRef, useState } from 'react'
import { listModelFabricProviders } from '@/components/settings/bots/ztc-shared/pelago-model-fabric-client'
import { isLegacyModelFabricRpcError } from '@/components/settings/bots/ztc-shared/pelago-model-fabric-labels'
import type { ZtcSharedRuntimeTarget } from '@/components/settings/bots/ztc-shared/ztc-shared-bot-client'
import { botHostTarget, ownBotHost } from '@/lib/bot-hosts'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type {
  ModelFabricProvider,
  ModelFabricRouteGroup
} from '../../../../shared/model-fabric/model-fabric-schemas'

type FetchState = {
  settledKey: string | null
  providers: ModelFabricProvider[]
  routeGroups: ModelFabricRouteGroup[]
  unsupported: boolean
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
  const [prevKey, setPrevKey] = useState(`${enabled ? '1' : '0'}:${scopeKey}`)
  const requestKey = `${enabled ? '1' : '0'}:${scopeKey}`
  if (requestKey !== prevKey) {
    setPrevKey(requestKey)
    if (enabled) {
      setFetchEpoch((n) => n + 1)
    }
  }
  const activeRunKey = `${scopeKey}#${fetchEpoch}`
  const [state, setState] = useState<FetchState>({
    settledKey: null,
    providers: [],
    routeGroups: [],
    unsupported: false
  })
  const seqRef = useRef(0)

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
            settledKey: activeRunKey,
            providers: res.providers,
            routeGroups: res.routeGroups ?? [],
            unsupported: false
          })
        }
      })
      .catch((err: unknown) => {
        if (seqRef.current === seq) {
          setState({
            settledKey: activeRunKey,
            providers: [],
            routeGroups: [],
            unsupported: isLegacyModelFabricRpcError(err)
          })
        }
      })
    return () => {
      seqRef.current += 1
    }
  }, [activeRunKey, enabled, envId])

  const reload = () => setFetchEpoch((n) => n + 1)

  if (!enabled) {
    return { providers: [], routeGroups: [], loading: false, unsupported: false, reload }
  }
  if (state.settledKey !== activeRunKey) {
    return { providers: [], routeGroups: [], loading: true, unsupported: false, reload }
  }
  return {
    providers: state.providers,
    routeGroups: state.routeGroups,
    loading: false,
    unsupported: state.unsupported,
    reload
  }
}
