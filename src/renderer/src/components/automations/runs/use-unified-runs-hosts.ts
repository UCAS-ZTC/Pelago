// Resolves all reachable hosts (bot hosts + connected non-bot runtime environments) for Unified Runs.
import { useMemo } from 'react'
import { ownBotHost, useLiveBotHosts, type BotHost } from '@/lib/bot-hosts'
import { runtimeHostConnectionStateForEntry } from '@/runtime/hosts/connections/runtime-host-connection-state'
import { useAppStore } from '@/store/index'
import {
  LOCAL_EXECUTION_HOST_ID,
  toRuntimeExecutionHostId
} from '../../../../../shared/execution-host/execution-host'

export type UnifiedRunsHostOption = {
  id: string
  label: string
}

export function useUnifiedRunsHosts(hostLabelById?: ReadonlyMap<string, string>): {
  hosts: BotHost[]
  hostOptions: UnifiedRunsHostOption[]
} {
  const liveBotHosts = useLiveBotHosts()
  const runtimeEnvironments = useAppStore((s) => s.runtimeEnvironments)
  // oxlint-disable-next-line app-store-performance/no-whole-hot-map-selector -- the page lists the runs of every connected computer.
  const runtimeStatusByEnvironmentId = useAppStore((s) => s.runtimeStatusByEnvironmentId)

  return useMemo(() => {
    const byId = new Map<string, BotHost>()
    const baseHosts = liveBotHosts.length > 0 ? liveBotHosts : [ownBotHost()]
    for (const host of baseHosts) {
      byId.set(host.hostId, host)
    }
    if (!byId.has(LOCAL_EXECUTION_HOST_ID)) {
      byId.set(LOCAL_EXECUTION_HOST_ID, ownBotHost())
    }
    for (const env of runtimeEnvironments ?? []) {
      const entry = runtimeStatusByEnvironmentId?.get(env.id)
      const connection = runtimeHostConnectionStateForEntry(entry)
      if (connection !== 'connected' && connection !== 'workspace-window-closed') {
        continue
      }
      const hostId = toRuntimeExecutionHostId(env.id)
      if (!byId.has(hostId)) {
        byId.set(hostId, {
          hostId,
          target: { kind: 'environment', environmentId: env.id }
        })
      }
    }
    const hosts = [...byId.values()]
    const envNameById = new Map<string, string>(
      (runtimeEnvironments ?? []).map((env) => [toRuntimeExecutionHostId(env.id), env.name])
    )
    const hostOptions: UnifiedRunsHostOption[] = hosts.map((host) => ({
      id: host.hostId,
      label: hostLabelById?.get(host.hostId) ?? envNameById.get(host.hostId) ?? host.hostId
    }))
    return { hosts, hostOptions }
  }, [hostLabelById, liveBotHosts, runtimeEnvironments, runtimeStatusByEnvironmentId])
}
