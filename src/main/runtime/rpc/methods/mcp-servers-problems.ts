// Host-list MCP problem resolution with safe local validation fallback for pure Pelago Direct hosts.
import { join } from 'node:path'
import { employeeDataDir } from '../../../data-places/inner-data-dirs'
import type { BotToolProblem } from '../../../../shared/bot-tools'
import {
  botToolProblems,
  hasBotToolsCli,
  type BotToolsFolder,
  type BotToolsHome
} from '../../../bots/bot-tools-host'
import { botToolsEpoch } from '../../../bots/bot-tools-revision'
import { giveLateSignIns } from '../../../bots/tool-oauth/bot-tool-late-sign-in'
import { isLocalMcpCommandRunnable } from '../../../bots/bot-tools-local-validation'
import { MCP_HOST_LIST_RELAY_OWNER } from '../../../bots/tool-relay/bot-tool-relay'
import { readHostEntries } from '../../../mcp-servers/mcp-host-list'
import { askToolServers, lookAtListedServers, type HostListCheck } from '../../../mcp-servers/mcp-host-list-ask'
import { mcpHostListFolder } from '../../../mcp-servers/mcp-host-list-folder'
import { joinHostListHealthCheck } from '../../../mcp-servers/mcp-host-list-health-checks'
import { mcpServerProblemTargets } from '../../../mcp-servers/mcp-host-list-launch'
import type { OrcaRuntimeService } from '../../orca-runtime'
import type { z } from 'zod'
import type { McpServerProblems } from '../../../../shared/rpc-contract/mcp-servers-params'
import type { RpcContext } from '../core'
import { problemsClient } from './mcp-servers-auth'
import { toolsHomeFor } from './bots-tools'

function mapProblemsById(
  byName: Readonly<Record<string, BotToolProblem>>,
  ids: ReadonlyMap<string, string>
): Record<string, BotToolProblem> {
  return Object.fromEntries(
    Object.entries(byName).flatMap(([name, problem]) => {
      const id = ids.get(name)
      return id ? [[id, problem] as const] : []
    })
  )
}

function isMissingCliBinaryError(error: unknown): boolean {
  let current: unknown = error
  for (let depth = 0; depth < 4 && current && typeof current === 'object'; depth += 1) {
    if ('code' in current && current.code === 'ENOENT') {
      return true
    }
    current = 'cause' in current ? current.cause : null
  }
  return false
}

export type ResolveHostMcpServerProblemsDeps = {
  toolsHomeFor?: typeof toolsHomeFor
  botToolProblems?: typeof botToolProblems
  isCommandRunnable?: typeof isLocalMcpCommandRunnable
  look?: typeof lookAtListedServers
}

export async function resolveHostMcpServerProblems({
  runtime,
  requestedAgent,
  remote,
  only,
  folder,
  signal,
  deps
}: {
  runtime: OrcaRuntimeService
  requestedAgent: 'claude' | 'codex' | undefined
  remote: boolean
  only: ReadonlySet<string> | null
  folder: string
  signal: AbortSignal
  deps?: ResolveHostMcpServerProblemsDeps
}): Promise<HostListCheck> {
  const resolveHome = deps?.toolsHomeFor ?? toolsHomeFor
  const checkProblems = deps?.botToolProblems ?? botToolProblems
  const checkRunnable = deps?.isCommandRunnable ?? isLocalMcpCommandRunnable
  const look = deps?.look ?? lookAtListedServers
  const folderSpec: BotToolsFolder = {
    botId: MCP_HOST_LIST_RELAY_OWNER,
    folder,
    signInFolder: join(employeeDataDir(folder), 'sign-in'),
    otherBotFolders: []
  }
  const primaryAgent = requestedAgent ?? 'claude'
  const runLocalFallback = async (
    targetAgent: 'claude' | 'codex' | 'pelago-direct',
    excludeIds?: ReadonlySet<string>
  ): Promise<HostListCheck> => {
    const { ids, names } = await mcpServerProblemTargets(targetAgent, only, folder)
    const scopedNames = excludeIds
      ? new Set([...names].filter((name) => !excludeIds.has(ids.get(name) ?? '')))
      : names
    if (scopedNames.size === 0) {
      return { problems: {}, answered: [] }
    }
    const localHome: BotToolsHome = { ...folderSpec, agent: 'pelago-direct' }
    const byName = await checkProblems(localHome, { remote, signal, only: scopedNames })
    // That read the settings only. What the server itself says comes from asking it.
    const listed = (await readHostEntries(folder)).entries.filter(
      ({ server }) => scopedNames.has(server.name) && !Object.hasOwn(byName, server.name) && (!remote || 'url' in server)
    )
    const { problems, answered } = await look(listed, { listFolder: folder, signal })
    return { problems: { ...problems, ...mapProblemsById(byName, ids) }, answered }
  }

  let home: BotToolsHome | null = null
  try {
    home = await resolveHome(runtime, primaryAgent, folderSpec)
  } catch (error) {
    if (signal.aborted) {
      throw error
    }
    return runLocalFallback(requestedAgent ?? 'pelago-direct')
  }

  const cliAvailable =
    hasBotToolsCli(home) && (await checkRunnable(home.command, { env: home.env, signal }))
  if (!cliAvailable) {
    return runLocalFallback(requestedAgent ?? 'pelago-direct')
  }

  const { ids, names } = await mcpServerProblemTargets(primaryAgent, only, folder)
  let cliProblems: Record<string, BotToolProblem>
  try {
    const byName = await checkProblems(home, { remote, signal, only: names })
    cliProblems = mapProblemsById(byName, ids)
  } catch (error) {
    if (signal.aborted) {
      throw error
    }
    // Only fall back when no explicit CLI was requested and the binary itself disappeared (ENOENT).
    if (requestedAgent === undefined && isMissingCliBinaryError(error)) {
      return runLocalFallback('pelago-direct')
    }
    throw error
  }

  // The program of that agent says what fails, not which of the others answered.
  if (requestedAgent !== undefined) {
    return { problems: cliProblems, answered: [] }
  }
  // Also validate servers enabled only for pelago-direct (disabled for claude) via local checks.
  const checkedIds = new Set(ids.values())
  const directOnly = await runLocalFallback('pelago-direct', checkedIds)
  return { problems: { ...directOnly.problems, ...cliProblems }, answered: directOnly.answered }
}

/** What the owner's window or phone gets for `mcpServers.problems`. One check per question and list write (epoch) at a
 *  time, shared by all who ask meanwhile. */
export async function checkHostMcpServers(
  params: z.infer<typeof McpServerProblems>,
  context: RpcContext
): Promise<HostListCheck> {
  const remote = params.scope === 'remote'
  const folder = mcpHostListFolder()
  // A chat's tray checks only its own servers, so it starts none it doesn't list.
  const only = params.ids ? new Set(params.ids) : null
  await giveLateSignIns(folder, only)
  const ids = only ? [...only].sort() : null
  const client = problemsClient(context, params.requestId)
  const key = (kind: string): string => `${kind}\0${ids ? ids.join(',') : '*'}\0${botToolsEpoch(folder)}`
  if (params.ask && ids) {
    return joinHostListHealthCheck(key('ask'), client, context.signal, (signal) =>
      askToolServers(ids, { listFolder: folder, signal })
    )
  }
  // The check-up after a start shares this key when it asks for the same.
  const kind = `${params.agent ?? 'auto'}\0${remote ? 'remote' : 'all'}`
  return joinHostListHealthCheck(key(kind), client, context.signal, (signal) =>
    resolveHostMcpServerProblems({
      runtime: context.runtime,
      requestedAgent: params.agent,
      remote,
      only,
      folder,
      signal
    })
  )
}
