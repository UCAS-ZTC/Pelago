// What a server's row and page say: its title, its line, its status, and who it's on for.
import type { Translate } from '@/i18n/use-translate'
import type { BotToolProblem } from '../../../../../shared/bot-tools'
import { botToolSignInUnreadable } from '../../../../../shared/bot-tool-sign-in'
import type { McpAgentProblem, McpServer } from '../../../../../shared/mcp-servers/mcp-servers'
import { getAgentLabel } from '@/lib/agent-catalog/agent-catalog'
import { isTuiAgent } from '../../../../../shared/agent-launch/catalog/tui-agent-config'
import type { PelagoCompanyToolProblem } from '../../../../../shared/ztc-bots/pelago-company-tool'
import { toolProblemWords } from '@/lib/company-tool/company-tool-state-words'
import type { McpWorkspacesSummary } from './mcp-server-workspace-choice'

export { mcpServerTitle } from '@/lib/mcp-server-title'

/** The address without its scheme, or the command line. */
export function mcpServerLine(server: Pick<McpServer, 'detail' | 'transport'>): string {
  return server.transport === 'http' ? server.detail.replace(/^https?:\/\//i, '') : server.detail
}

/** A server address's host, for "Can’t reach …". */
export function urlHost(detail: string): string {
  try {
    return new URL(detail).host
  } catch {
    return detail
  }
}

const COMMAND_NOT_FOUND_PATTERN =
  /\b(?:ENOENT|not found|command not found|no such file|is not recognized)\b/i

/** Cleans a health-check failure detail into one concise line for rows and tooltips. */
function formatProblemDetail(detail: string | undefined): string | null {
  if (!detail) {
    return null
  }
  const firstLine = detail
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0)
  if (!firstLine) {
    return null
  }
  const cleaned = firstLine
    .replace(/^Error:\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim()
  return cleaned || null
}

const LOST_LOGIN_DETAIL_RE =
  /^(?:Orca|Pelago)\s+can['’]t find this tool['’]s saved sign-in or key on this computer\./i
const UNREADABLE_LOGIN_DETAIL_RE =
  /^(?:Orca|Pelago)\s+can['’]t open this server['’]s saved sign-in or key on this computer\./i

/** Localizes known host lost-login / unreadable-credential problem strings across UI locales. */
export function localizeMcpProblemDetail(
  detail: string | undefined,
  t: Translate
): string | null {
  const formatted = formatProblemDetail(detail)
  if (!formatted) {
    return null
  }
  if (LOST_LOGIN_DETAIL_RE.test(formatted)) {
    return t(
      'pelago.mcp.lostLoginDetail',
      'Pelago can’t find this tool’s saved sign-in or key on this computer. Sign in again, or enter its key again, in Pelago.'
    )
  }
  if (UNREADABLE_LOGIN_DETAIL_RE.test(formatted)) {
    return t(
      'pelago.mcp.unreadableLoginDetail',
      'Pelago can’t open this tool’s saved sign-in or key on this computer. Sign in again, or enter its key again, in Models & Tools → Tools.'
    )
  }
  return formatted
}

/** As the table of company tools says it. What the tool itself said goes before what helps in general. */
function reasonWords(why: PelagoCompanyToolProblem, detail: string | undefined, t: Translate): string {
  const { what, todo } = toolProblemWords(why, 'tool_server', t)
  return why === 'does_not_start' || why === 'other' || why === 'program_missing'
    ? [what, formatProblemDetail(detail)].filter(Boolean).join(' ')
    : `${what} ${todo}`
}

export type McpRowStatus = {
  label: string
  /** success: no dot; attention: amber; failed: red. */
  tone: 'success' | 'attention' | 'failed'
  /** A failure says it all: the row shows it in place of the server's line. */
  replacesLine: boolean
}

/** Orca's own sign-in that the user must (re)do: the row offers Sign in. */
export function mcpServerNeedsSignIn(server: McpServer): boolean {
  return server.signIn !== undefined && server.signIn.state !== 'signed-in'
}

/** As above, and one saved before its address was asked what it needs: the first press gives it Orca's sign-in. */
export function mcpServerOffersSignIn(server: McpServer, problem: BotToolProblem | undefined): boolean {
  return mcpServerNeedsSignIn(server) || (!server.signIn && problem?.kind === 'sign-in')
}

export function mcpServerUnreadable(server: McpServer): boolean {
  return botToolSignInUnreadable(server.signIn)
}

export function mcpServerStatus(
  server: McpServer,
  problem: BotToolProblem | undefined,
  hostName: string,
  t: Translate
): McpRowStatus | null {
  if (mcpServerUnreadable(server)) {
    return {
      label: t('settings.mcpServers.signInAgain', 'Sign in again'),
      tone: 'attention',
      replacesLine: false
    }
  }
  if (mcpServerNeedsSignIn(server) || (!server.signIn && problem?.kind === 'sign-in')) {
    return {
      label: t('settings.mcpServers.status.needsSignIn', 'Needs sign-in'),
      tone: 'attention',
      replacesLine: false
    }
  }
  if (problem?.kind === 'failed' && problem.why) {
    return { label: reasonWords(problem.why, problem.detail, t), tone: 'failed', replacesLine: true }
  }
  if (problem?.kind === 'failed') {
    const detail = localizeMcpProblemDetail(problem.detail, t)
    const label =
      server.transport === 'command'
        ? detail && COMMAND_NOT_FOUND_PATTERN.test(detail)
          ? t('settings.mcpServers.status.commandFailed', 'Command not found on {{host}}', {
              host: hostName
            })
          : (detail ??
            t('settings.mcpServers.status.startFailed', 'Couldn’t start on {{host}}', {
              host: hostName
            }))
        : (detail ??
          t('settings.mcpServers.status.unreachable', 'Can’t reach {{host}}', {
            host: urlHost(server.detail)
          }))
    return {
      label,
      tone: 'failed',
      replacesLine: true
    }
  }
  if (server.signIn?.state === 'signed-in') {
    return {
      label: t('settings.mcpServers.status.signedIn', 'Signed in'),
      tone: 'success',
      replacesLine: false
    }
  }
  return null
}

/** "All agents", "6 of 9 agents", "No agents"; just the off ones counted while the host lists its agents. */
export function mcpAgentsSummary(
  server: McpServer,
  agents: readonly string[] | null,
  t: Translate
): string {
  const total = agents?.length ?? null
  const on =
    agents === null ? null : agents.filter((agent) => !server.agentsOff.includes(agent)).length
  if (on === null || total === null) {
    // Until the host lists its agents, only the ones turned off are known.
    return server.agentsOff.length === 0
      ? t('settings.mcpServers.agents.all', 'All')
      : t('settings.mcpServers.agents.someOff', '{{count}} agents off', {
          count: server.agentsOff.length,
          defaultValue_one: '{{count}} agent off'
        })
  }
  if (on === total) {
    return t('settings.mcpServers.agents.all', 'All')
  }
  return on === 0
    ? t('settings.mcpServers.agents.none', 'None')
    : t('settings.mcpServers.agents.some', '{{on}} of {{total}} agents', { on, total })
}

export function mcpWorkspacesSummaryText(summary: McpWorkspacesSummary, t: Translate): string {
  switch (summary.kind) {
    case 'all':
      return t('settings.mcpServers.workspaces.all', 'All projects')
    case 'none':
      return t('settings.mcpServers.workspaces.none', 'No projects')
    case 'all-but':
      return t('settings.mcpServers.workspaces.allBut', 'All but {{names}}', {
        names: summary.names.join(', ')
      })
    case 'only':
      return t('settings.mcpServers.workspaces.only', 'Only {{names}}', {
        names: summary.names.join(', ')
      })
  }
}

/** An agent row's problem line: a blocked Claude line in the UI language; anything else in the host's words. */
export function mcpAgentProblemText(agent: string, problem: McpAgentProblem, t: Translate): string {
  return problem.kind === 'blocked' && agent === 'claude'
    ? t('settings.mcpServers.agents.blocked', 'Blocked by your organization’s Claude settings')
    : problem.detail
}

/** An agent as the host names it: Orca's label for one it knows, else the host's id. */
export function mcpAgentLabel(agent: string): string {
  return isTuiAgent(agent) ? getAgentLabel(agent) : agent
}

/** "Claude Code, Codex and Gemini CLI". */
export function mcpAgentNames(agents: readonly string[], locale: string): string {
  return new Intl.ListFormat(locale, { type: 'conjunction' }).format(agents.map(mcpAgentLabel))
}
