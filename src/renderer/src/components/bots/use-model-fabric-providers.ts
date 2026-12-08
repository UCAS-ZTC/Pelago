// Lightweight race-safe hook fetching Model Fabric providers for a host target (React Compiler safe).
import { useEffect, useRef, useState } from 'react'
import { listModelFabricProviders } from '@/components/settings/bots/ztc-shared/pelago-model-fabric-client'
import { isLegacyModelFabricRpcError } from '@/components/settings/bots/ztc-shared/pelago-model-fabric-labels'
import type { ZtcSharedRuntimeTarget } from '@/components/settings/bots/ztc-shared/ztc-shared-bot-client'
import { botHostTarget, ownBotHost } from '@/lib/bot-hosts'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { ModelFabricProvider } from '../../../../shared/model-fabric/model-fabric-schemas'

type FetchState = {
  scopeKey: string
  providers: ModelFabricProvider[]
  loading: boolean
  unsupported: boolean
}

export function useModelFabricProviders(options: {
  hostId?: ExecutionHostId
  target?: ZtcSharedRuntimeTarget
  enabled?: boolean
}): {
  providers: readonly ModelFabricProvider[]
  loading: boolean
  unsupported: boolean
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
  const [state, setState] = useState<FetchState>({
    scopeKey,
    providers: [],
    loading: enabled,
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
          setState({ scopeKey, providers: res.providers, loading: false, unsupported: false })
        }
      })
      .catch((err: unknown) => {
        if (seqRef.current === seq) {
          setState({
            scopeKey,
            providers: [],
            loading: false,
            unsupported: isLegacyModelFabricRpcError(err)
          })
        }
      })
    return () => {
      seqRef.current += 1
    }
  }, [enabled, envId, scopeKey])

  if (!enabled) {
    return { providers: [], loading: false, unsupported: false }
  }
  if (state.scopeKey !== scopeKey) {
    return { providers: [], loading: true, unsupported: false }
  }
  return {
    providers: state.providers,
    loading: state.loading,
    unsupported: state.unsupported
  }
}
