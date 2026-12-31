// The `/mcp` tray's rows for a chat whose agent can't list its servers: before its first message,
// or an agent with no `/mcp` of its own. Orca knows what its next launch gets from the host list,
// and the agent's own servers from its config files.
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  isLegacyAgentSessionAccountHome,
  type AgentSessionAccountHome
} from '../../shared/agent-session/lifecycle/accounts/agent-session-account-home'
import type {
  AgentSessionMcpResult,
  AgentSessionMcpServer,
  AgentSessionMcpServerStatus
} from '../../shared/agent-session/options/protocol/agent-session-mcp'
import { ORCA_MCP_SOURCE } from '../../shared/agent-session/view/agent-session-mcp-server-presentation'
import { acpLaunchSpecFor } from '../acp/launch/acp-launch-registry'
import {
  readZtcAtRestLaunchEntries,
  type ZtcKnownMcpBot
} from '../bots/ztc-shared/ztc-bot-tools-enrichment'
import { claudeConfigDirEnvPatch } from '../claude/structured/launch/claude-config-dir-pin'
import { readOmpMcpServers } from '../omp/omp-mcp-servers'
import { agentOwnMcpConfig } from './agent-own-mcp-server-names'
import type { AgentMcpConfigName } from './agent-configs/agent-mcp-config-read'
import { isMcpAgentBlocked } from './mcp-agent-problems'
import { mcpHostListFolder } from './mcp-host-list-folder'
import { sessionHostMcpDelivered } from './session-host-mcp-delivery'
import { orcaMetaByName, readSignInsByName } from './session-mcp-at-rest-meta'

export { readRunningOrcaMcpMeta } from './session-mcp-at-rest-meta'

export type KnownMcpLaunch = {
  sessionId: string
  agent: string
  workspaceId: string
  /** Where its next launch runs; null when unknown, so no folder's files are read. */
  cwd: () => Promise<string | null>
  /** The account its next turn launches on. */
  accountHome: AgentSessionAccountHome | null
  /** Its agent is running (not merely starting). */
  running: boolean
  /** The agent answers `/mcp` itself. */
  manages: boolean
  /** Present when the chat runs in a bot's home folder. */
  bot?: ZtcKnownMcpBot
}

type RowStatus = 'not-started' | 'unreported'

/**
 * The agent's answer with the rows Orca knows. An agent at rest answers `not-running` (Claude) or
 * lists only its own (Codex); one with no `/mcp` of its own lists nothing, so Orca lists what it
 * launched with, none reported.
 */
export async function withKnownSessionMcpServers(
  answer: AgentSessionMcpResult,
  launch: KnownMcpLaunch
): Promise<AgentSessionMcpResult> {
  try {
    if (answer.status === 'ok') {
      // An agent at rest lists its own config, never Orca's servers its launch would add.
      if (launch.running) {
        return answer
      }
      const taken = new Set(answer.servers.map(({ name }) => name))
      return { ...answer, servers: [...answer.servers, ...(await orcaRows(launch, taken))] }
    }
    const listsNothing = answer.status === 'unsupported' && !launch.manages
    if (answer.status !== 'not-running' && !listsNothing) {
      return answer
    }
    const resting = answer.status === 'not-running' || !launch.running
    const servers = await knownRows(launch, resting ? 'not-started' : 'unreported')
    return { status: resting ? 'not-running' : 'ok', servers }
  } catch (error) {
    console.warn('[mcp-servers] the chat’s servers could not be read', error)
  }
  return answer
}

function accountHomeEnv(
  agent: string,
  accountHome: AgentSessionAccountHome | null
): NodeJS.ProcessEnv {
  if (!accountHome) {
    return process.env
  }
  if (isLegacyAgentSessionAccountHome(accountHome)) {
    return agent === 'claude'
      ? { ...process.env, ...claudeConfigDirEnvPatch(accountHome.path) }
      : { ...process.env, [accountHome.variable]: accountHome.path }
  }
  const spec = acpLaunchSpecFor(agent)
  if (!spec) {
    return process.env
  }
  try {
    const base: Record<string, string> = {}
    for (const [key, value] of Object.entries(process.env)) {
      if (value !== undefined) {
        base[key] = value
      }
    }
    const env = spec.account.environment(accountHome, base)
    for (const key of spec.scrubEnvironment?.(env, process.env) ?? []) {
      delete env[key]
    }
    return env
  } catch {
    return process.env
  }
}

async function readOmpOwnMcpNames(env: NodeJS.ProcessEnv, cwd: string | null): Promise<string[]> {
  const defined: Record<string, string> = {}
  for (const [key, value] of Object.entries(env)) {
    if (value !== undefined) {
      defined[key] = value
    }
  }
  if (!defined.PI_CODING_AGENT_DIR) {
    defined.PI_CODING_AGENT_DIR = join(homedir(), '.omp', 'agent')
  }
  // A non-existent folder avoids reading relative `.omp/mcp.json` when the chat's cwd is unknown.
  const projectDir = cwd ?? join(defined.PI_CODING_AGENT_DIR, '__orca_no_project__')
  const servers = await readOmpMcpServers({ cwd: projectDir, env: defined, version: '18.12.6' })
  return servers.map((server) => server.name)
}

async function knownRows(
  launch: KnownMcpLaunch,
  status: RowStatus
): Promise<AgentSessionMcpServer[]> {
  const env = accountHomeEnv(launch.agent, launch.accountHome)
  const cwd = await launch.cwd()
  const config = await agentOwnMcpConfig(launch.agent, env, cwd)
  const ompNames = launch.agent === 'omp' ? await readOmpOwnMcpNames(env, cwd) : []
  const orca = await orcaRows(
    launch,
    new Set([...config.names, ...ompNames]),
    new Set(config.bridged),
    status
  )
  // One row per file entry, Orca's own bridges left out (they show under Orca).
  const own = new Map<string, AgentSessionMcpServer>()
  for (const entry of config.entries) {
    if (!config.orcaOwned.has(entry.name)) {
      const disabled = entry.disabled || config.folderDisabled.has(entry.name)
      own.set(
        `${entry.scope}\0${entry.projectPath ?? ''}\0${entry.name}`,
        ownRow(launch.agent, entry, disabled ? 'disabled' : status)
      )
    }
  }
  for (const name of ompNames) {
    own.set(`omp\0${name}`, row(name, null, status))
  }
  return [...orca, ...own.values()]
}

/**
 * The host list's servers the chat gets: those `taken` by the agent's own names are skipped, as
 * delivery skips them, and those `bridged` reach it through Orca's entries in its own files. A
 * running agent has what its launch delivered.
 */
async function orcaRows(
  launch: KnownMcpLaunch,
  taken: ReadonlySet<string>,
  bridged: ReadonlySet<string> = new Set(),
  status: RowStatus = 'not-started'
): Promise<AgentSessionMcpServer[]> {
  if (isMcpAgentBlocked(launch.agent) || acpLaunchSpecFor(launch.agent)?.botToolsOff) {
    return []
  }
  const delivered = launch.running ? sessionHostMcpDelivered(launch.sessionId) : undefined
  if (delivered === 'ignored') {
    return []
  }
  const folder = mcpHostListFolder()
  const skipHost = delivered?.size === 0 && bridged.size === 0
  const { botOwn, entries } = await readZtcAtRestLaunchEntries(launch, folder, status, {
    skipHost
  })
  if (botOwn?.skipHost || skipHost) {
    return botOwn?.rows ?? []
  }
  const servers = entries.map(({ server }) => server)
  const names = (
    delivered
      ? [...new Set([...delivered, ...bridged])]
      : servers.flatMap(({ name }) => (!taken.has(name) || bridged.has(name) ? [name] : []))
  ).filter((name) => !botOwn?.names.has(name))
  const shown = new Set(names)
  const signIns = readSignInsByName(
    servers.filter(({ name }) => shown.has(name)),
    folder
  )
  const orcaMeta = orcaMetaByName(entries, signIns)
  const hostRows = names.map((name) => ({
    ...row(
      name,
      ORCA_MCP_SOURCE,
      signIns.get(name)?.state && signIns.get(name)?.state !== 'signed-in' ? 'needs-auth' : status
    ),
    ...(orcaMeta.get(name) ? { orca: orcaMeta.get(name) } : {})
  }))
  return botOwn ? [...botOwn.rows, ...hostRows] : hostRows
}

function ownRow(
  agent: string,
  { name, scope, projectPath }: AgentMcpConfigName,
  status: AgentSessionMcpServerStatus
): AgentSessionMcpServer {
  // Claude keeps a folder's own servers in its user file: its `/mcp` calls them local.
  const source =
    scope === 'project' ? 'project' : agent === 'claude' && projectPath ? 'local' : 'user'
  return row(name, source, status)
}

const row = (
  name: string,
  source: string | null,
  status: AgentSessionMcpServerStatus
): AgentSessionMcpServer => ({
  name,
  status,
  source,
  toolCount: null,
  error: null,
  canSignIn: false,
  canReconnect: false,
  canToggle: false
})
