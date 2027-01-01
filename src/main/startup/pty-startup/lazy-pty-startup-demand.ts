// Determines whether local PTY daemon + AgentHookServer must boot eagerly or defer until first terminal/agent demand.
import { app } from 'electron'
import { join } from 'node:path'
import { nativeChatIdleStopMs } from '../../../shared/native-chat/settings/native-chat-idle-stop'
import { configureKeptToolGrants } from '../../bots/tool-relay/kept-tool-grants'
import {
  hasAnyRecordedLegacyWslCodexPane,
  hasRecordedManagedHostCodexPane
} from '../../codex/configuration/homes/codex-pane-account-registry'
import { readDaemonPidRecord } from '../../daemon/endpoint/identity/daemon-endpoint-incarnation'
import { getDaemonRuntimeDir } from '../../daemon/launch/daemon-launch-paths'
import { getDaemonPidPath } from '../../daemon/launch/daemon-spawner'
import {
  PREVIOUS_DAEMON_PROTOCOL_VERSIONS,
  PROTOCOL_VERSION
} from '../../daemon/protocol/daemon-protocol-version'
import { reportDaemonPtyCwdVerdict } from '../../daemon/observability/daemon-adoption-telemetry-event'
import {
  adoptExistingLazyRelayClients,
  ensureLazyRelayClient
} from '../../daemon/provider-relay/lazy-relay-daemon-host'
import {
  getDaemonEndpointFacts,
  getProviderProcessHostClient,
  getProviderRelayHostClient,
  getProviderRelayHostClients
} from '../../daemon/providers/lifecycle/daemon-provider-state'
import { newerDaemonUnreachable } from '../../daemon/providers/routing/daemon-newer-protocol-relay-clients'
import type { Store } from '../../persistence/loading-store/store'
import { installProviderProcessHost } from '../../provider-process/provider-process-spawn'
import { installProviderRelayRoute } from '../../provider-relay/app-provider-relays'
import type { WindowsDesktopStartupServices } from '../shell-environment/windows-desktop-shell-path-startup'
import { RESTART_LOCAL_TERMINALS_ARG } from '../../windows/windows-administrator-restart'

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error instanceof Error && 'code' in error && error.code === 'EPERM'
  }
}

function hasLiveDaemonInDir(dir: string): boolean {
  for (const version of [PROTOCOL_VERSION, ...PREVIOUS_DAEMON_PROTOCOL_VERSIONS]) {
    try {
      const pidRecord = readDaemonPidRecord(getDaemonPidPath(dir, version))
      if (
        pidRecord &&
        Number.isInteger(pidRecord.pid) &&
        pidRecord.pid > 0 &&
        isProcessAlive(pidRecord.pid)
      ) {
        return true
      }
    } catch {
      // ignore corrupt or absent PID file
    }
  }
  return false
}

export function hasLiveLocalDaemonProcess(): boolean {
  try {
    const runtimeDir = getDaemonRuntimeDir()
    if (hasLiveDaemonInDir(runtimeDir)) {
      return true
    }
    // Dedicated Node relay daemons on macOS/Linux live under `<runtimeDir>/relay` and survive primary idle exit.
    if (process.platform === 'darwin' || process.platform === 'linux') {
      return hasLiveDaemonInDir(join(runtimeDir, 'relay'))
    }
    return false
  } catch {
    return false
  }
}

function hasPersistedLocalTerminalState(store: Store | null): boolean {
  if (!store) {
    return false
  }
  const session = store.getWorkspaceSession()
  if (Object.keys(session.terminalLayoutsByTabId ?? {}).length > 0) {
    return true
  }
  if (Object.values(session.tabsByWorktree ?? {}).some((tabs) => tabs.length > 0)) {
    return true
  }
  return Object.values(session.unifiedTabs ?? {}).some((tabs) =>
    tabs.some((tab) => tab.contentType === 'terminal')
  )
}

export function hasEagerLocalTerminalDemand(store: Store | null, isServeMode: boolean): boolean {
  if (
    isServeMode ||
    process.env.ORCA_EAGER_PTY_DAEMON === '1' ||
    process.argv.includes(RESTART_LOCAL_TERMINALS_ARG)
  ) {
    return true
  }
  if (hasPersistedLocalTerminalState(store)) {
    return true
  }
  if (hasRecordedManagedHostCodexPane() || hasAnyRecordedLegacyWslCodexPane()) {
    return true
  }
  return hasLiveLocalDaemonProcess()
}

export function installDesktopProviderRoutes(deps: {
  ensureServices: () => WindowsDesktopStartupServices
  awaitActiveProviderReady: () => Promise<void>
  getStore: () => Store | null
  isServeMode: boolean
}): void {
  if (deps.isServeMode) {
    return
  }
  if (process.platform === 'darwin') {
    installProviderProcessHost(
      async () => {
        await deps.ensureServices().localPtyProviderReady
        const primary = getProviderProcessHostClient()
        if (!primary) {
          return null
        }
        return primary.getDaemonIdentity()?.providerSpawn
          ? primary
          : ensureLazyRelayClient(getDaemonEndpointFacts()?.runtimeDir ?? null)
      },
      (verdict) => {
        void reportDaemonPtyCwdVerdict({
          ...verdict,
          pidPath: getDaemonEndpointFacts()?.pidPath ?? null
        })
      }
    )
  }
  installProviderRelayRoute({
    current: async () => {
      await deps.ensureServices().localPtyProviderReady
      const primary = getProviderRelayHostClient()
      if (!primary) {
        return null
      }
      return primary.getDaemonIdentity()?.providerRelay
        ? primary
        : ensureLazyRelayClient(getDaemonEndpointFacts()?.runtimeDir ?? getDaemonRuntimeDir())
    },
    all: async () => {
      await deps.awaitActiveProviderReady()
      const clients = getProviderRelayHostClients().filter(
        (client) => client.getDaemonIdentity()?.providerRelay
      )
      const lazyClients = await adoptExistingLazyRelayClients(
        getDaemonEndpointFacts()?.runtimeDir ?? getDaemonRuntimeDir()
      )
      return [...lazyClients.filter((client) => !clients.includes(client)), ...clients]
    },
    appVersion: app.getVersion(),
    idleStopMs: () => nativeChatIdleStopMs(deps.getStore()?.getSettings()),
    heldByNewerOrca: (instance) => newerDaemonUnreachable(instance)
  })
  configureKeptToolGrants({ bots: () => deps.getStore()?.getBots() ?? null })
}

export function hydrateLocalPtyRegistryAfterProviderReady(
  providerReady: Promise<void>,
  getStore: () => Store | null
): void {
  void providerReady.then(() => {
    const store = getStore()
    if (!store) {
      return
    }
    void import('../../memory/hydrate-local-pty-registry')
      .then(({ hydrateLocalPtyRegistryAtBoot }) => hydrateLocalPtyRegistryAtBoot(store))
      .catch((error: unknown) => {
        console.warn(
          '[memory] Lazy pty-registry hydration skipped:',
          error instanceof Error ? error.message : String(error)
        )
      })
  })
}
