// mcpServers.*: the host's own MCP server list, for any of the user's clients. Every change tells
// the other clients to re-read.
import {
  McpServerAdd,
  McpServerAgentFilesAllow,
  McpServerConnect,
  McpServerDiscover,
  McpServerImport,
  McpServerMove,
  McpServerProblems,
  McpServerProblemsCancel,
  McpServerSessions,
  McpServerSetAgentEnabled,
  McpServerSetSharedProcess,
  McpServerSetWorkspaces,
  McpServerTarget,
  McpServerUpdate,
  McpServersList
} from '../../../../shared/rpc-contract/mcp-servers-params'
import { botToolsEpoch } from '../../../bots/bot-tools-revision'
import {
  cancelHostListHealthChecks,
  joinHostListHealthCheck
} from '../../../mcp-servers/mcp-host-list-health-checks'
import { giveLateSignIns } from '../../../bots/tool-oauth/bot-tool-late-sign-in'
import { resolveBotToolInput } from '../../../bots/bot-tool-details'
import {
  readMcpHostList,
  setMcpAgentFileAllowed,
  mcpServerDetails,
  setMcpServerAgentEnabled,
  setMcpServerSharedProcess,
  setMcpServerWorkspaces,
  updateMcpServer
} from '../../../mcp-servers/mcp-host-list'
import { addMcpServers } from '../../../mcp-servers/mcp-host-list-add'
import { mcpHostListFolder } from '../../../mcp-servers/mcp-host-list-folder'
import { withMcpAgentProblems } from '../../../mcp-servers/mcp-agent-problems'
import { mcpServerConnection } from '../../../mcp-servers/mcp-server-connection'
import { removeHostToolServer } from '../../../bots/pelago-company-tools/pelago-company-tool-rollback'
import { defineMethod } from '../core'
import { mcpServersOfPaste } from '../../../mcp-servers/mcp-server-paste'
import {
  assertHostMcpConnectCaller,
  assertHostMcpOwner,
  assertHostMcpReadCaller,
  changed,
  onHost,
  problemsClient
} from './mcp-servers-auth'
import { resolveHostMcpServerProblems } from './mcp-servers-problems'
import {
  agentMcpImportHost,
  copyAgentMcpServer,
  importAgentMcpServer,
  listAgentMcpServers,
  moveAgentMcpServer
} from './mcp-servers-import'

export { changed, onHost }

export const MCP_SERVER_METHODS = [
  defineMethod({
    name: 'mcpServers.list',
    permission: 'workspace',
    params: McpServersList,
    handler: (_params, context) => {
      assertHostMcpReadCaller(context)
      return onHost(context, async () => withMcpAgentProblems(await readMcpHostList()))
    }
  }),
  defineMethod({
    name: 'mcpServers.add',
    permission: 'workspace',
    params: McpServerAdd,
    handler: (params, context) => {
      assertHostMcpOwner(context)
      return onHost(
        context,
        async () => {
          const given =
            'config' in params
              ? [resolveBotToolInput(params.config)]
              : mcpServersOfPaste(params.source, params.name)
          // A name the user gave is refused when taken; a paste's own names move to a free one.
          const nameGiven = 'config' in params || (params.name !== undefined && given.length === 1)
          const servers = await addMcpServers(given, {
            nameGiven,
            signal: context.signal,
            workspaces: params.workspaces
          })
          return { ...changed(servers[0]), servers }
        },
        'written'
      )
    }
  }),
  defineMethod({
    name: 'mcpServers.details',
    permission: 'workspace',
    params: McpServerTarget,
    handler: (params, context) => {
      assertHostMcpReadCaller(context)
      return onHost(context, () => mcpServerDetails(params.id))
    }
  }),
  defineMethod({
    name: 'mcpServers.update',
    permission: 'workspace',
    params: McpServerUpdate,
    handler: (params, context) => {
      assertHostMcpOwner(context)
      return onHost(
        context,
        async () =>
          changed(
            await updateMcpServer(params.id, params.version, params.config, {
              signal: context.signal
            })
          ),
        'written'
      )
    }
  }),
  defineMethod({
    name: 'mcpServers.remove',
    permission: 'workspace',
    params: McpServerTarget,
    handler: (params, context) => {
      assertHostMcpOwner(context)
      return onHost(
        context,
        async () => {
          await removeHostToolServer(context.runtime, params.id)
          return { removed: params.id }
        },
        'written'
      )
    }
  }),
  defineMethod({
    name: 'mcpServers.problems',
    permission: 'workspace',
    params: McpServerProblems,
    handler: (params, context) => {
      assertHostMcpOwner(context)
      return onHost(context, async () => {
        const remote = params.scope === 'remote'
        const folder = mcpHostListFolder()
        // A chat's tray checks only its own servers, so it starts none it doesn't list.
        const only = params.ids ? new Set(params.ids) : null
        await giveLateSignIns(folder, only)
        // One check per agent, scope and list write (epoch) at a time; falls back to safe local
        // config validation on pure Pelago Direct hosts when no external CLI probe is available.
        const problems = await joinHostListHealthCheck(
          `${params.agent ?? 'auto'}\0${remote ? 'remote' : 'all'}\0${only ? [...only].sort().join(',') : '*'}\0${botToolsEpoch(folder)}`,
          problemsClient(context, params.requestId),
          context.signal,
          (signal) =>
            resolveHostMcpServerProblems({
              runtime: context.runtime,
              requestedAgent: params.agent,
              remote,
              only,
              folder,
              signal
            })
        )
        return { problems }
      })
    }
  }),
  defineMethod({
    // The asking window let go; the check's CLI and servers close once no other client waits on it.
    name: 'mcpServers.cancelProblems',
    permission: 'workspace',
    params: McpServerProblemsCancel,
    handler: (params, context) => {
      assertHostMcpReadCaller(context)
      return onHost(context, async () => {
        cancelHostListHealthChecks(problemsClient(context, params.requestId))
        return { cancelled: true }
      })
    }
  }),
  defineMethod({
    name: 'mcpServers.setAgentEnabled',
    permission: 'workspace',
    params: McpServerSetAgentEnabled,
    handler: (params, context) => {
      assertHostMcpOwner(context)
      return onHost(
        context,
        async () =>
          changed(await setMcpServerAgentEnabled(params.id, params.agent, params.enabled)),
        'written'
      )
    }
  }),
  defineMethod({
    name: 'mcpServers.setWorkspaces',
    permission: 'workspace',
    params: McpServerSetWorkspaces,
    handler: (params, context) => {
      assertHostMcpOwner(context)
      return onHost(
        context,
        async () =>
          changed(
            await setMcpServerWorkspaces(params.id, params.workspaces, { base: params.base })
          ),
        'written'
      )
    }
  }),
  defineMethod({
    name: 'mcpServers.setSharedProcess',
    permission: 'workspace',
    params: McpServerSetSharedProcess,
    handler: (params, context) => {
      assertHostMcpOwner(context)
      return onHost(
        context,
        async () => changed(await setMcpServerSharedProcess(params.id, params.enabled)),
        'written'
      )
    }
  }),
  defineMethod({
    name: 'mcpServers.discover',
    permission: 'workspace',
    params: McpServerDiscover,
    handler: (_params, context) => {
      assertHostMcpReadCaller(context)
      return onHost(context, async () => ({
        servers: await listAgentMcpServers(agentMcpImportHost(context.runtime))
      }))
    }
  }),
  defineMethod({
    name: 'mcpServers.move',
    permission: 'workspace',
    params: McpServerMove,
    handler: (params, context) => {
      assertHostMcpOwner(context)
      return onHost(context, () => importAgentMcpServer(context, params, moveAgentMcpServer), true)
    }
  }),
  defineMethod({
    name: 'mcpServers.copy',
    permission: 'workspace',
    params: McpServerImport,
    handler: (params, context) => {
      assertHostMcpOwner(context)
      return onHost(
        context,
        () => importAgentMcpServer(context, params, copyAgentMcpServer),
        'written'
      )
    }
  }),
  defineMethod({
    name: 'mcpServers.agentFiles.allow',
    permission: 'workspace',
    params: McpServerAgentFilesAllow,
    handler: (params, context) => {
      assertHostMcpOwner(context)
      return onHost(
        context,
        async () => ({ agentFiles: await setMcpAgentFileAllowed(params.agent, params.allowed) }),
        'written'
      )
    }
  }),
  defineMethod({
    // `orca mcp connect` in Grok's, Cursor's and Droid's own MCP files. The answer carries the
    // relay token or a command's secret env, so this host's own CLI is the only caller it serves.
    name: 'mcpServers.connect',
    permission: 'workspace',
    params: McpServerConnect,
    handler: async (params, context) => {
      const botCliAuth = assertHostMcpConnectCaller(context)
      return onHost(context, () =>
        mcpServerConnection(context.runtime, {
          ...params,
          botCliAuth
        })
      )
    }
  }),
  defineMethod({
    name: 'mcpServers.sessions.stale',
    // Terminals that outlived the host's restart count only once it has taken them back.
    requires: ['unshownPlacement'],
    permission: 'workspace',
    params: McpServerSessions,
    handler: (_params, context) => {
      assertHostMcpReadCaller(context)
      return onHost(context, () => context.runtime.countMcpStaleTerminals())
    }
  }),
  defineMethod({
    name: 'mcpServers.sessions.restart',
    requires: ['unshownPlacement'],
    permission: 'workspace',
    params: McpServerSessions,
    handler: (_params, context) => {
      assertHostMcpOwner(context)
      return onHost(context, () => context.runtime.restartMcpStaleTerminals())
    }
  })
]
