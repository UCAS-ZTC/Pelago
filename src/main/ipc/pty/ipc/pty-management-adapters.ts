// Shared daemon adapter resolution & session-listing helpers for pty:management IPC handlers.
import type { DaemonPtyAdapter } from '../../../daemon/providers/adapter/daemon-pty-adapter'
import { getDaemonProvider } from '../../../daemon/providers/lifecycle/daemon-provider-state'
import { getAllDaemonAdapters } from '../../../daemon/providers/lifecycle/daemon-provider-routing'
import { isHoldingForNewerProtocolDaemon } from '../../../daemon/providers/routing/daemon-newer-protocol-hold'
import type { DaemonSessionInfo } from '../../../daemon/protocol/daemon-session-info'
import { hasLiveLocalDaemonProcess } from '../../../startup/pty-startup/lazy-pty-startup-demand'
import {
  ensureTerminalRuntimeStartupServices,
  isLocalPtyStartupDeferred
} from '../../../startup/pty-startup/main-process-pty-startup'

export function getDaemonAdapters(): DaemonPtyAdapter[] {
  const provider = getDaemonProvider()
  return provider ? [...getAllDaemonAdapters(provider)] : []
}

/** Adopts a live local daemon under deferred PTY startup while staying zero-idle when none is running. */
export async function resolveDaemonAdapters(): Promise<DaemonPtyAdapter[]> {
  const adapters = getDaemonAdapters()
  if (
    adapters.length === 0 &&
    isLocalPtyStartupDeferred() &&
    !isHoldingForNewerProtocolDaemon() &&
    hasLiveLocalDaemonProcess()
  ) {
    await ensureTerminalRuntimeStartupServices().localPtyProviderReady
    return getDaemonAdapters()
  }
  return adapters
}

// A generation that failed to list may still own sessions, so its silence is not "none".
export async function listSessionsOfEveryAdapter(
  adapters: DaemonPtyAdapter[]
): Promise<{ sessions: DaemonSessionInfo[]; unlistedVersions: Set<number> }> {
  const results = await Promise.allSettled(
    adapters.map(async (adapter) => {
      const sessions = await adapter.listSessions()
      return sessions.map<DaemonSessionInfo>((s) => ({
        ...s,
        protocolVersion: adapter.protocolVersion
      }))
    })
  )
  return {
    sessions: results.flatMap((r) => (r.status === 'fulfilled' ? r.value : [])),
    unlistedVersions: new Set(
      adapters
        .filter((_, index) => results[index].status === 'rejected')
        .map((adapter) => adapter.protocolVersion)
    )
  }
}

// With no adapter (failed startup) or a held newer-build daemon, unlisted sessions can survive.
export function listedEveryGeneration(
  adapters: DaemonPtyAdapter[],
  unlistedVersions: Set<number>
): boolean {
  return adapters.length > 0 && unlistedVersions.size === 0 && !isHoldingForNewerProtocolDaemon()
}

export async function collectSessions(adapters: DaemonPtyAdapter[]): Promise<DaemonSessionInfo[]> {
  return (await listSessionsOfEveryAdapter(adapters)).sessions
}
