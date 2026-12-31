// What `vault_list_credentials` adds for an employee: how each saved service is doing, and the tool servers they have.
import { ztcBotHostMcpEnabled } from '../../../shared/ztc-bot-host-mcp-default'
import { mcpServerEntriesForLaunch } from '../../mcp-servers/mcp-host-list-launch'
import { mcpHostListFolder } from '../../mcp-servers/mcp-host-list-folder'
import { toolCaller } from '../../mcp-servers/tool-caller-scope'
import { companyToolStates, type CompanyToolRef, type CompanyToolStatus } from './pelago-company-tool-state'
import { listedToolServers } from './pelago-company-tool-use'

export type EmployeeToolState = {
  state: 'works' | 'starting' | 'fails' | 'not_tried'
  /** Why it fails, with what the last try said. */
  problem?: string
  since?: string
  /** Who used it last, for an owner who asks. */
  lastUsed?: { by: string; at: string; worked: boolean }
  usesInSevenDays?: number
}

const shown = ({ state, problem, detail, checkedAt, lastUse, recentUses }: CompanyToolStatus): EmployeeToolState => ({
  state: state === 'works' || state === 'fails' || state === 'starting' ? state : 'not_tried',
  ...(state === 'fails' ? { problem: [problem, detail].filter(Boolean).join(': ') } : {}),
  ...(checkedAt === null ? {} : { since: new Date(checkedAt).toISOString() }),
  ...(lastUse
    ? {
        lastUsed: { by: lastUse.employee, at: new Date(lastUse.at).toISOString(), worked: lastUse.ok },
        usesInSevenDays: recentUses
      }
    : {})
})

export async function toolStatesFor(tools: readonly CompanyToolRef[]): Promise<EmployeeToolState[]> {
  return (await companyToolStates().statusOf(tools)).map(shown)
}

export type EmployeeToolServer = { name: string; tools: string; howToUse?: string } & EmployeeToolState

/** The tool servers this employee has right now, by the names their tools carry. */
export async function toolServersFor(botId: string): Promise<EmployeeToolServer[]> {
  const bot = toolCaller(botId)
  if (!bot || !ztcBotHostMcpEnabled(bot.hostMcpServers)) {
    return []
  }
  const folder = mcpHostListFolder()
  const [{ entries }, all] = await Promise.all([
    mcpServerEntriesForLaunch(bot.agent, { botId }, folder, undefined, bot.disabledHostMcpIds),
    listedToolServers(folder)
  ])
  const states = await toolStatesFor(entries.map(({ id }) => ({ kind: 'tool_server', id: id ?? '' })))
  return entries.map(({ server }, index) => {
    const howToUse = all.find((entry) => entry.server.name === server.name)?.extras.howToUse
    return {
      name: server.name,
      tools: `mcp__${server.name}__<tool>`,
      ...(typeof howToUse === 'string' && howToUse ? { howToUse } : {}),
      ...states[index]!
    }
  })
}
