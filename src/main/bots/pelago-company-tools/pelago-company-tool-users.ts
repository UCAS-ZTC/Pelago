// Who may use a tool, with the names the owner's table shows, and what keeps it from some of them.
import type { BotToolServer } from '../../../shared/bot-tools'
import type { Bot } from '../../../shared/bot-types'
import { MCP_SERVER_AGENTS } from '../../../shared/mcp-servers/mcp-servers'
import type {
  PelagoCompanyToolDraft,
  PelagoCompanyToolLimits,
  PelagoCompanyToolRow
} from '../../../shared/ztc-bots/pelago-company-tool'
import type { PelagoCredentialVaultSummary } from '../../../shared/ztc-bots/pelago-credential-vault-schema'
import { ztcIsHostMcpDisabledForBot } from '../../../shared/ztc-bots/ztc-bot-shared-defaults'
import type { HostEntry } from '../../mcp-servers/mcp-host-list'
import { mcpServerSettingsOf } from '../../mcp-servers/mcp-host-list-launch'

type ForWhom = PelagoCompanyToolRow['forWhom']
export type ToolUserNames = {
  employees: ReadonlyMap<string, string>
  departments: ReadonlyMap<string, string>
}

const some = (
  who: 'departments' | 'employees',
  ids: readonly string[],
  names: ReadonlyMap<string, string>
): ForWhom => ({ who, ids: [...ids], names: ids.map((id) => names.get(id) ?? id) })

export function forWhomOf(forWhom: PelagoCompanyToolDraft['forWhom'], names: ToolUserNames): ForWhom {
  switch (forWhom.who) {
    case 'everyone':
      return { who: 'everyone' }
    case 'departments':
      return some('departments', forWhom.departmentIds, names.departments)
    case 'employees':
      return forWhom.employeeIds.length === 0
        ? { who: 'nobody' }
        : some('employees', forWhom.employeeIds, names.employees)
  }
}

export function vaultForWhom(entry: PelagoCredentialVaultSummary, names: ToolUserNames): ForWhom {
  switch (entry.visibility) {
    case 'all_bots':
      return { who: 'everyone' }
    case 'departments':
      return some('departments', entry.authorizedDepartmentIds, names.departments)
    case 'bots':
      return some('employees', entry.authorizedBotIds, names.employees)
    default:
      return { who: 'nobody' }
  }
}

const isMutedFor = (bot: Bot, id: string, server: BotToolServer): boolean =>
  ztcIsHostMcpDisabledForBot(id, server.name, bot.disabledHostMcpIds)

/** The switches behind "All employees"; null when none of them is off. */
export function limitsOf(entry: HostEntry, bots: readonly Bot[]): PelagoCompanyToolLimits | null {
  const { agentsOff, workspaces } = mcpServerSettingsOf(entry.extras)
  const limits = {
    programs: MCP_SERVER_AGENTS.filter((agent) => agentsOff.includes(agent)),
    isOffInProjects: !workspaces.later || workspaces.off.length > 0,
    employees: bots.filter((bot) => isMutedFor(bot, entry.id, entry.server)).map(({ name }) => name)
  }
  return limits.programs.length > 0 || limits.isOffInProjects || limits.employees.length > 0 ? limits : null
}
