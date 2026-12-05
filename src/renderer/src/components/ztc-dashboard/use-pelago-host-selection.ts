// Reactive execution-host selector for Pelago Home/Team/Hub keeping host options synced via useSyncExternalStore.
import { useMemo, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { ownBotHost, useLiveBotHosts, type BotHost } from '@/lib/bot-hosts'
import { getTranslatedExecutionHostLabel } from '@/runtime/hosts/display/execution-host-label'
import { useAppStore } from '@/store/index'
import {
  parseExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { getHostSettingOverride } from '../../../../shared/execution-host/host-setting-overrides'
import type { HostComboboxOption } from '../host-picker/HostCombobox'
import { useStableMcpTarget } from '../settings/mcp-servers/use-mcp-servers'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'

export function usePelagoHostSelection(): {
  hosts: BotHost[]
  activeHost: BotHost
  activeTarget: RuntimeClientTarget
  hostOptions: HostComboboxOption[]
  setSelectedHostId: (hostId: ExecutionHostId) => void
} {
  const t = useTranslate()
  const hosts = useLiveBotHosts()
  const hostSettingOverrides = useAppStore((s) => s.settings?.hostSettingOverrides)
  const runtimeEnvironments = useAppStore((s) => s.runtimeEnvironments)
  const [selectedHostId, setSelectedHostId] = useState<ExecutionHostId>(() => ownBotHost().hostId)

  const activeHost = useMemo(
    () => hosts.find((entry) => entry.hostId === selectedHostId) ?? hosts[0] ?? ownBotHost(),
    [hosts, selectedHostId]
  )
  const activeTarget = useStableMcpTarget(activeHost.target)

  const hostOptions = useMemo<HostComboboxOption[]>(() => {
    const settingsSlice = { hostSettingOverrides }
    return hosts.map((host) => {
      const override = getHostSettingOverride(settingsSlice, host.hostId, 'displayLabel')
      const parsed = parseExecutionHostId(host.hostId)
      const envName =
        parsed?.kind === 'runtime'
          ? runtimeEnvironments?.find((env) => env.id === parsed.environmentId)?.name.trim()
          : undefined
      return {
        id: host.hostId,
        label: override || envName || getTranslatedExecutionHostLabel(host.hostId, t)
      }
    })
  }, [hostSettingOverrides, hosts, runtimeEnvironments, t])

  return { hosts, activeHost, activeTarget, hostOptions, setSelectedHostId }
}
