// Single source of truth for which execution hosts support launching built-in Pelago Direct sessions.
import { parseRoutableExecutionHostId } from '../execution-host/execution-host'
import type { ProjectExecutionRuntimeResolution } from '../execution-host/project-execution-runtime'

export type PelagoDirectHostSupportContext = {
  projectExecutionKind?: 'host' | 'ssh'
  projectRuntime?: ProjectExecutionRuntimeResolution | null
  sshConnected?: boolean
}

/**
 * Built-in Pelago Direct runs over DirectWorkspaceBridge for local workspaces (including WSL UNC),
 * paired remote runtimes (`runtime:` / WSL 2 / SSH orcad), and connected plain SSH targets (`ssh:`).
 */
export function supportsPelagoDirectHost(
  hostId: string | null | undefined,
  context?: PelagoDirectHostSupportContext
): boolean {
  if (context?.projectRuntime?.status === 'repair-required') {
    return false
  }
  if (context?.projectExecutionKind === 'ssh') {
    return context.sshConnected !== false
  }
  const parsed = parseRoutableExecutionHostId(hostId)
  if (!parsed) {
    return false
  }
  if (parsed.kind === 'local' || parsed.kind === 'runtime') {
    return true
  }
  if (parsed.kind === 'ssh') {
    return context?.sshConnected !== false
  }
  return false
}
