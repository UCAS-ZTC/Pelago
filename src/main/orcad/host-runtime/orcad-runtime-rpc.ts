import { OrcaRuntimeRpcServer } from '../../runtime/rpc/server/runtime-rpc'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import type { OrcadOptions } from '../serve-startup/orcad-start-contract'
import { orcadCandidateUncommitted } from '../host-lifecycle/orcad-supervisor-channel'
import { resolveOrcadWebClientRoot } from '../serve-startup/orcad-command-arguments'
import {
  clearDesktopRuntimeFallbackPort,
  orcadWsPortOptions
} from '../serve-startup/orcad-ws-port-policy'
import { WORKSPACE_EXEC_METHODS } from '../../runtime/rpc/methods/workspaces/workspace-exec-method'
import { EAGER_RPC_METHODS } from '../../runtime/rpc/methods/eager-rpc-method-registry'
import type { RpcAnyMethodDeclaration } from '../../runtime/rpc/core'

export const ORCAD_WORKSPACE_BRIDGE_METHOD_NAMES = [
  'workspace.exec',
  'folderSnapshot.statusDiff',
  'folderSnapshot.createCheckpoint',
  'folderSnapshot.rollback',
  'folderSnapshot.discard'
] as const

export { WORKSPACE_EXEC_METHODS }

/** Builds an explicit eager method list if `orcad` is ever constructed with custom methods. */
export function buildOrcadExtraWorkspaceMethods(
  extraMethods: readonly RpcAnyMethodDeclaration[] = []
): readonly RpcAnyMethodDeclaration[] {
  return [...EAGER_RPC_METHODS, ...WORKSPACE_EXEC_METHODS, ...extraMethods]
}

export function createOrcadRuntimeRpcServer(
  runtime: OrcaRuntimeService,
  userDataPath: string,
  options: OrcadOptions,
  bindHost: string,
  onRemoteRuntimeClientReady?: () => void
): OrcaRuntimeRpcServer {
  clearDesktopRuntimeFallbackPort(userDataPath)
  return new OrcaRuntimeRpcServer({
    runtime,
    userDataPath,
    enableWebSocket: true,
    fenceUntilCommitted: orcadCandidateUncommitted(),
    // Pin operator exposure across restarts; pairing must not silently widen a loopback bind.
    pinnedBindHost: bindHost,
    onRemoteRuntimeClientReady: onRemoteRuntimeClientReady && {
      notify: onRemoteRuntimeClientReady,
      includeForwardedPairings: Boolean(options.pairingAddress)
    },
    serveNetworkSources: {
      allowPublic: options.allowPublic === true,
      refusePublic: options.refusePublic === true,
      pairingAddress: options.pairingAddress ?? null
    },
    webClientRoot: resolveOrcadWebClientRoot(options.webClientRoot),
    ...orcadWsPortOptions(options.port)
  })
}
