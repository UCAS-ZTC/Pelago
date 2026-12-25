import { defineMethod } from '../../core'
import { assertNonBrowserNonPluginNonBotCaller } from '../bots-caller-gates'
import {
  WorkspacePortKillHostParams,
  WorkspacePortKillParams,
  WorkspacePortProbePageParams,
  WorkspacePortScanHostParams,
  WorkspacePortScanParams
} from '../../../../../shared/rpc-contract/workspaces/workspace-ports-params'
import { probeWorkspacePortPage } from '../../../../ports/workspace-port-page-probe'

const PORT_KILL_REFUSAL = 'Only the owner or local CLI can terminate processes on workspace ports.'

export const WORKSPACE_PORT_METHODS = [
  defineMethod({
    name: 'workspacePorts.scan',
    permission: 'workspace',
    params: WorkspacePortScanParams,
    handler: async (params, { runtime }) => runtime.scanWorkspacePorts(params.repoId)
  }),
  defineMethod({
    name: 'workspacePorts.kill',
    permission: 'workspace',
    params: WorkspacePortKillParams,
    handler: async (params, context) => {
      assertNonBrowserNonPluginNonBotCaller(context, PORT_KILL_REFUSAL)
      return context.runtime.killWorkspacePort({
        repoId: params.repoId,
        pid: params.pid,
        port: params.port
      })
    }
  }),
  defineMethod({
    name: 'workspacePorts.probePage',
    permission: 'workspace',
    params: WorkspacePortProbePageParams,
    handler: async (params) => probeWorkspacePortPage(params)
  }),
  defineMethod({
    name: 'workspacePorts.scanHost',
    permission: 'workspace',
    params: WorkspacePortScanHostParams,
    handler: async (params, { runtime }) => runtime.scanWorkspacePortsOnHost(params.worktree)
  }),
  defineMethod({
    name: 'workspacePorts.killHost',
    permission: 'workspace',
    params: WorkspacePortKillHostParams,
    handler: async (params, context) => {
      assertNonBrowserNonPluginNonBotCaller(context, PORT_KILL_REFUSAL)
      return context.runtime.killWorkspacePortOnHost({
        worktree: params.worktree,
        executionHostId: params.executionHostId,
        pid: params.pid,
        port: params.port
      })
    }
  })
]
