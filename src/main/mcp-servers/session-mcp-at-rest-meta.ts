// Cached sign-in status lookup and Orca MCP metadata projection for running and at-rest /mcp trays.
import { resolve } from 'node:path'
import type {
  AgentSessionMcpOrcaServer,
  AgentSessionMcpResult
} from '../../shared/agent-session/options/protocol/agent-session-mcp'
import { onBotToolSignInChanged } from '../bots/bot-tool-sign-in-changed'
import { botOwnTools } from '../bots/bot-tools-file'
import { botToolsEpoch } from '../bots/bot-tools-revision'
import { mcpHostListFolder } from './mcp-host-list-folder'
import {
  mcpHostListAtEpoch,
  mcpServerEntriesForLaunch,
  type McpLaunchWorkspace
} from './mcp-host-list-launch'
import { peekSessionHostMcpDelivered } from './session-host-mcp-delivery'

type SignInCache = {
  folder: string
  epoch: number
  key: string
  signIns: ReadonlyMap<string, ReturnType<typeof botOwnTools>[number]['signIn']>
}
let signInCache: SignInCache | null = null
let signInSubscribed = false

export function readSignInsByName(
  servers: Parameters<typeof botOwnTools>[0],
  folder: string
): ReadonlyMap<string, ReturnType<typeof botOwnTools>[number]['signIn']> {
  const withCreds = servers.filter((server) => 'credential' in server && server.credential)
  if (withCreds.length === 0) {
    return new Map()
  }
  if (!signInSubscribed) {
    signInSubscribed = true
    onBotToolSignInChanged((changedFolder) => {
      if (signInCache && resolve(signInCache.folder) === changedFolder) {
        signInCache = null
      }
    })
  }
  const epoch = botToolsEpoch(folder)
  const key = withCreds
    .map((server) => `${server.name}:${'credential' in server ? (server.credential ?? '') : ''}`)
    .join('\0')
  if (signInCache?.folder === folder && signInCache.epoch === epoch && signInCache.key === key) {
    return signInCache.signIns
  }
  const signIns = new Map(botOwnTools(withCreds, folder).map(({ name, signIn }) => [name, signIn]))
  signInCache = { folder, epoch, key, signIns }
  return signIns
}

export function orcaMetaByName(
  entries: Awaited<ReturnType<typeof mcpServerEntriesForLaunch>>['entries'],
  signIns: ReadonlyMap<string, ReturnType<typeof botOwnTools>[number]['signIn']>
): ReadonlyMap<string, AgentSessionMcpOrcaServer> {
  return new Map(
    entries.flatMap(({ id, server }): [string, AgentSessionMcpOrcaServer][] =>
      id
        ? [
            [
              server.name,
              {
                id,
                url: 'url' in server ? server.url : null,
                signsIn: signIns.get(server.name) !== undefined
              }
            ]
          ]
        : []
    )
  )
}

/**
 * Orca metadata (id, url, signsIn) for each host server `sessionId` got in `result`, so a running
 * chat's `/mcp` tray can offer Orca's Sign in flow directly on Orca-OAuth rows.
 */
export async function readRunningOrcaMcpMeta(
  sessionId: string,
  agent: string,
  workspaceKey: McpLaunchWorkspace | string | null,
  result: AgentSessionMcpResult
): Promise<ReadonlyMap<string, AgentSessionMcpOrcaServer> | undefined> {
  const names = peekSessionHostMcpDelivered(sessionId)
  if (result.status !== 'ok' || !names || names.size === 0) {
    return undefined
  }
  const matched = new Set(
    result.servers.filter((server) => names.has(server.name)).map((server) => server.name)
  )
  if (matched.size === 0) {
    return undefined
  }
  const folder = mcpHostListFolder()
  const epoch = botToolsEpoch(folder)
  const workspace: McpLaunchWorkspace =
    workspaceKey === 'any'
      ? 'any'
      : typeof workspaceKey === 'object' && workspaceKey !== null
        ? workspaceKey
        : { key: workspaceKey }
  const { entries } = await mcpServerEntriesForLaunch(
    agent,
    workspace,
    folder,
    (listFolder) => mcpHostListAtEpoch(listFolder, epoch)
  )
  const shown = entries.filter(({ server }) => matched.has(server.name))
  if (shown.length === 0) {
    return undefined
  }
  const signIns = readSignInsByName(
    shown.map(({ server }) => server),
    folder
  )
  return orcaMetaByName(shown, signIns)
}
