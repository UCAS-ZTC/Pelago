// One list of every tool: the company's own, those of another computer, online services, and logins that are only
// stored. Which rows there are, how they are found, and in which order they stand.
import { mcpServerNeedsSignIn, mcpServerTitle } from '@/components/settings/mcp-servers/mcp-server-words'
import type { McpServerView } from '@/runtime/mcp-servers/mcp-servers-client'
import type { BotToolProblem } from '../../../../shared/bot-tools'
import { MCP_SERVER_AGENTS } from '../../../../shared/mcp-servers/mcp-servers'
import type {
  PelagoCompanyToolKind,
  PelagoCompanyToolRow
} from '../../../../shared/ztc-bots/pelago-company-tool'
import type { PelagoVaultCategory } from '../../../../shared/ztc-bots/pelago-credential-vault-guard'
import type { PelagoCredentialVaultSummary } from '../../../../shared/ztc-bots/pelago-credential-vault-schema'
import type { OnlineService } from './online-service-rows'

export type CompanyToolsRow = {
  key: string
  is: 'tool'
  tool: PelagoCompanyToolRow
  /** Where a web service or a server is kept. */
  entry: PelagoCredentialVaultSummary | null
  /** Where a tool service is kept. */
  server: McpServerView | null
  /** An employee's request to change this tool, which waits for the owner. */
  request: PelagoCompanyToolRow | null
  /** From the list of another computer, which says nothing of approval, use or registration. */
  isElsewhere: boolean
}
export type OnlineToolsRow = { key: string; is: 'online'; service: OnlineService }
export type LoginToolsRow = { key: string; is: 'login'; entry: PelagoCredentialVaultSummary }
export type ToolsRow = CompanyToolsRow | OnlineToolsRow | LoginToolsRow

export const TOOLS_FILTERS = ['all', 'web_service', 'tool_server', 'computer', 'online', 'logins'] as const
export type ToolsFilter = (typeof TOOLS_FILTERS)[number]
export type ToolsSearch = { filter: ToolsFilter; category: PelagoVaultCategory | 'all'; query: string }
export const NO_SEARCH: ToolsSearch = { filter: 'all', category: 'all', query: '' }

/** A login nobody works with; a key of a tool service belongs to that service and is none. */
export const isMereLogin = ({ computer, proxy, toolServer }: PelagoCredentialVaultSummary): boolean =>
  !computer && !proxy?.enabled && !toolServer

/** A tool service as its own list tells of it, where the company's table cannot be read. */
export function toolOfServer(
  server: McpServerView,
  problem: BotToolProblem | undefined,
  names: { employees: ReadonlyMap<string, string>; departments: ReadonlyMap<string, string> }
): PelagoCompanyToolRow {
  const needsSignIn = mcpServerNeedsSignIn(server) || (!server.signIn && problem?.kind === 'sign-in')
  const isOff = MCP_SERVER_AGENTS.every((agent) => server.agentsOff.includes(agent))
  const { forWhom } = server
  const some = (who: 'departments' | 'employees', ids: string[], known: ReadonlyMap<string, string>) => ({
    who,
    ids,
    names: ids.map((id) => known.get(id) ?? id)
  })
  return {
    id: server.id,
    kind: 'tool_server',
    name: mcpServerTitle(server.name),
    where: server.detail,
    state: isOff ? 'off' : needsSignIn || problem ? 'fails' : 'not_tried',
    problem: isOff ? null : needsSignIn ? 'sign_in_needed' : problem ? ((problem.kind === 'failed' && problem.why) || 'other') : null,
    detail: problem?.kind === 'failed' ? (problem.detail ?? null) : null,
    checkedAt: null,
    forWhom:
      forWhom?.who === 'departments'
        ? some('departments', forWhom.departmentIds, names.departments)
        : forWhom?.who === 'employees'
          ? forWhom.employeeIds.length === 0
            ? { who: 'nobody' }
            : some('employees', forWhom.employeeIds, names.employees)
          : { who: 'everyone' },
    addedBy: null,
    addedAt: null,
    registered: 'unknown',
    plugin: server.plugin ? { name: server.plugin.name } : null,
    howToUse: null,
    limited: null,
    asksFirst: true,
    lastUse: null,
    recentUses: 0,
    proposalId: null,
    changesToolId: null
  }
}

export function toolsRows(
  hostId: string,
  read: {
    tools: readonly PelagoCompanyToolRow[]
    isElsewhere: boolean
    entries: readonly PelagoCredentialVaultSummary[]
    servers: readonly McpServerView[]
    online: readonly OnlineService[]
  }
): ToolsRow[] {
  const entries = new Map(read.entries.map((entry) => [entry.id, entry]))
  const servers = new Map(read.servers.map((server) => [server.id, server]))
  const saved = read.tools.filter(({ proposalId }) => !proposalId)
  const savedIds = new Set(saved.map(({ id }) => id))
  const requests = read.tools.filter(({ proposalId }) => proposalId)
  const row = (tool: PelagoCompanyToolRow, request: PelagoCompanyToolRow | null): CompanyToolsRow => ({
    key: `${hostId}:${tool.kind}:${tool.id}`,
    is: 'tool',
    tool,
    entry: tool.kind === 'tool_server' ? null : (entries.get(tool.id) ?? null),
    server: tool.kind === 'tool_server' ? (servers.get(tool.id) ?? null) : null,
    request,
    isElsewhere: read.isElsewhere
  })
  return [
    ...requests
      .filter(({ changesToolId }) => !changesToolId || !savedIds.has(changesToolId))
      .map((tool) => row(tool, null)),
    ...saved.map((tool) => row(tool, requests.find(({ changesToolId }) => changesToolId === tool.id) ?? null)),
    ...read.online.map(
      (service): OnlineToolsRow => ({
        key: `${hostId}:${service.provider}${service.accountId ? `:${service.accountId}` : ''}`,
        is: 'online',
        service
      })
    ),
    ...read.entries
      .filter(isMereLogin)
      .map((entry): LoginToolsRow => ({ key: `${hostId}:login:${entry.id}`, is: 'login', entry }))
  ]
}

export const nameOfRow = (row: ToolsRow): string =>
  row.is === 'tool' ? row.tool.name : row.is === 'online' ? row.service.name : row.entry.label

/** The host alone for an address, the whole line for a program. */
export function addressOfRow(row: ToolsRow): string | null {
  if (row.is === 'online') {
    return row.service.address
  }
  const where = row.is === 'tool' ? row.tool.where : (row.entry.url ?? '')
  try {
    return /^https?:\/\//i.test(where) ? new URL(where).host : where || null
  } catch {
    return where
  }
}

function wordsOf(row: ToolsRow): (string | null | undefined)[] {
  switch (row.is) {
    case 'tool':
      return [row.tool.name, row.tool.where, row.tool.howToUse, row.entry?.loginIdentifier, row.entry?.alias]
    case 'online':
      return [row.service.name, row.service.address, row.service.account]
    case 'login': {
      const { label, alias, serviceName, loginIdentifier, url, notesNonSecret } = row.entry
      return [label, alias, serviceName, loginIdentifier, url, notesNonSecret]
    }
  }
}

/** `category` narrows the stored logins, which are the only ones that have any. */
export function shownRows(
  rows: readonly ToolsRow[],
  { filter, category, query }: ToolsSearch
): ToolsRow[] {
  const wanted = query.trim().toLowerCase()
  const isOfKind = (row: ToolsRow): boolean => {
    switch (filter) {
      case 'logins':
        return row.is === 'login' && (category === 'all' || row.entry.category === category)
      case 'online':
        return row.is === 'online'
      case 'all':
        // A mere login is no tool.
        return row.is !== 'login'
      default:
        return row.is === 'tool' && row.tool.kind === (filter satisfies PelagoCompanyToolKind)
    }
  }
  return rows.filter(
    (row) => isOfKind(row) && (!wanted || wordsOf(row).some((word) => word?.toLowerCase().includes(wanted)))
  )
}

/** What needs the owner stands first. */
function rankOf(row: ToolsRow): number {
  if (row.is === 'tool') {
    return row.tool.proposalId || row.request ? 0 : row.tool.state === 'fails' ? 1 : 2
  }
  return row.is === 'online' && row.service.state === 'fails' ? 1 : 2
}

export type RowPlaces = Map<string, { rank: number; name: string }>

/** A row keeps the place it was first seen at, so nothing moves away under the owner's hand. */
export function inPlace(rows: readonly ToolsRow[], places: RowPlaces): ToolsRow[] {
  for (const row of rows) {
    if (!places.has(row.key)) {
      places.set(row.key, { rank: rankOf(row), name: nameOfRow(row) })
    }
  }
  return rows.toSorted((a, b) => {
    const [one, other] = [places.get(a.key)!, places.get(b.key)!]
    return one.rank - other.rank || one.name.localeCompare(other.name)
  })
}
