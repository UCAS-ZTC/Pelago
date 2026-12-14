// Host-list MCP problem resolution with safe local validation fallback for pure Pelago Direct hosts.
import { join } from 'node:path'
import type { BotToolProblem } from '../../../../shared/bot-tools'
import {
  botToolProblems,
  hasBotToolsCli,
  type BotToolsFolder,
  type BotToolsHome
} from '../../../bots/bot-tools-host'
import { isLocalMcpCommandRunnable } from '../../../bots/bot-tools-local-validation'
import { MCP_HOST_LIST_RELAY_OWNER } from '../../../bots/tool-relay/bot-tool-relay'
import { mcpServerProblemTargets } from '../../../mcp-servers/mcp-host-list-launch'
import type { OrcaRuntimeService } from '../../orca-runtime'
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
}): Promise<Record<string, BotToolProblem>> {
  const resolveHome = deps?.toolsHomeFor ?? toolsHomeFor
  const checkProblems = deps?.botToolProblems ?? botToolProblems
  const checkRunnable = deps?.isCommandRunnable ?? isLocalMcpCommandRunnable
  const folderSpec: BotToolsFolder = {
    botId: MCP_HOST_LIST_RELAY_OWNER,
    folder,
    signInFolder: join(folder, '.orca', 'sign-in'),
    otherBotFolders: []
  }
  const primaryAgent = requestedAgent ?? 'claude'
  const runLocalFallback = async (
    targetAgent: 'claude' | 'codex' | 'pelago-direct',
    excludeIds?: ReadonlySet<string>
  ): Promise<Record<string, BotToolProblem>> => {
    const { ids, names } = await mcpServerProblemTargets(targetAgent, only, folder)
    const scopedNames = excludeIds
      ? new Set([...names].filter((name) => !excludeIds.has(ids.get(name) ?? '')))
      : names
    if (scopedNames.size === 0) {
      return {}
    }
    const localHome: BotToolsHome = { ...folderSpec, agent: 'pelago-direct' }
    const byName = await checkProblems(localHome, { remote, signal, only: scopedNames })
    return mapProblemsById(byName, ids)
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

  if (requestedAgent !== undefined) {
    return cliProblems
  }
  // Also validate servers enabled only for pelago-direct (disabled for claude) via local checks.
  const checkedIds = new Set(ids.values())
  const directOnlyProblems = await runLocalFallback('pelago-direct', checkedIds)
  return { ...directOnlyProblems, ...cliProblems }
}
