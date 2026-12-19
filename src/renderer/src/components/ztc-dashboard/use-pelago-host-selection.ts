// Reactive execution-host selector for Pelago shell, Home, Team, and Hub shared via useSyncExternalStore.
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { ownBotHost, useLiveBotHosts, type BotHost } from '@/lib/bot-hosts'
import { getTranslatedExecutionHostLabel } from '@/runtime/hosts/display/execution-host-label'
import { useAppStore } from '@/store/index'
import {
  normalizeExecutionHostId,
  parseExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { getHostSettingOverride } from '../../../../shared/execution-host/host-setting-overrides'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { HostComboboxOption } from '../host-picker/HostCombobox'
import { useStableMcpTarget } from '../settings/mcp-servers/use-mcp-servers'

const SELECTED_HOST_STORAGE_KEY = 'pelago.selectedHostId.v1'

let sharedSelectedHostId: ExecutionHostId | null = null
let restoredFromStorage = false
const hostSelectionListeners = new Set<() => void>()

function readPersistedHostId(): ExecutionHostId | null {
  if (typeof window === 'undefined') {
    return null
  }
  try {
    const raw = window.sessionStorage.getItem(SELECTED_HOST_STORAGE_KEY)
    return raw ? normalizeExecutionHostId(raw) : null
  } catch {
    return null
  }
}

function writePersistedHostId(hostId: ExecutionHostId): void {
  if (typeof window === 'undefined') {
    return
  }
  try {
    window.sessionStorage.setItem(SELECTED_HOST_STORAGE_KEY, hostId)
  } catch {
    // Ignore sessionStorage errors.
  }
}

function getSharedSelectedHostId(): ExecutionHostId {
  if (sharedSelectedHostId === null) {
    const persisted = readPersistedHostId()
    if (persisted) {
      sharedSelectedHostId = persisted
      restoredFromStorage = true
    } else {
      sharedSelectedHostId = ownBotHost().hostId
    }
  }
  return sharedSelectedHostId
}

export function setSharedPelagoHostId(hostId: ExecutionHostId): void {
  restoredFromStorage = false
  writePersistedHostId(hostId)
  if (sharedSelectedHostId === hostId) {
    return
  }
  sharedSelectedHostId = hostId
  for (const listener of hostSelectionListeners) {
    listener()
  }
}

export function resetSharedPelagoHostIdForTest(): void {
  sharedSelectedHostId = null
  restoredFromStorage = false
  for (const listener of hostSelectionListeners) {
    listener()
  }
}

function subscribeHostSelection(listener: () => void): () => void {
  hostSelectionListeners.add(listener)
  return () => hostSelectionListeners.delete(listener)
}

export function useSelectedPelagoHostId(): ExecutionHostId {
  return useSyncExternalStore(
    subscribeHostSelection,
    getSharedSelectedHostId,
    () => ownBotHost().hostId
  )
}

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
  const runtimeEnvironmentCatalogHydrated = useAppStore((s) => s.runtimeEnvironmentCatalogHydrated)
  const selectedHostId = useSyncExternalStore(
    subscribeHostSelection,
    getSharedSelectedHostId,
    () => ownBotHost().hostId
  )

  const activeHost = useMemo(
    () => hosts.find((entry) => entry.hostId === selectedHostId) ?? hosts[0] ?? ownBotHost(),
    [hosts, selectedHostId]
  )
  useEffect(() => {
    if (hosts.some((entry) => entry.hostId === selectedHostId)) {
      restoredFromStorage = false
      return
    }
    if (hosts.length === 0) {
      return
    }
    if (restoredFromStorage) {
      const parsed = parseExecutionHostId(selectedHostId)
      if (parsed?.kind === 'runtime') {
        // Preserve a reloaded remote host preference until the catalog hydrates or that known server connects.
        if (!runtimeEnvironmentCatalogHydrated) {
          return
        }
        if (runtimeEnvironments?.some((env) => env.id === parsed.environmentId)) {
          return
        }
      }
      restoredFromStorage = false
    }
    setSharedPelagoHostId(hosts[0]!.hostId)
  }, [hosts, runtimeEnvironmentCatalogHydrated, runtimeEnvironments, selectedHostId])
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

  return {
    hosts,
    activeHost,
    activeTarget,
    hostOptions,
    setSelectedHostId: setSharedPelagoHostId
  }
}
