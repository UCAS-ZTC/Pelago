// The owner's one table: servers, web services and tool servers, however they came in, and those that wait for a yes.
import { botToolDetail, type BotToolServer } from '../../../shared/bot-tools'
import type { Bot } from '../../../shared/bot-types'
import { MCP_SERVER_AGENTS } from '../../../shared/mcp-servers/mcp-servers'
import type {
  PelagoCompanyToolDraft,
  PelagoCompanyToolListResult,
  PelagoCompanyToolRow,
  PelagoCompanyToolSource
} from '../../../shared/ztc-bots/pelago-company-tool'
import {
  PELAGO_COMPANY_TOOL_ACTION,
  readCompanyToolRequest
} from '../../../shared/ztc-bots/pelago-company-tool-request'
import {
  hasVaultRefToken,
  isSameVaultCall
} from '../../../shared/ztc-bots/pelago-credential-vault-proxy'
import type { PelagoCredentialVaultSummary } from '../../../shared/ztc-bots/pelago-credential-vault-schema'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import { hostToolAudienceOf } from '../../mcp-servers/mcp-host-list-audience'
import { mcpServerSettingsOf, readHostServerDigests } from '../../mcp-servers/mcp-host-list-launch'
import { readHostEntries, type HostEntry } from '../../mcp-servers/mcp-host-list'
import { pluginMarkOf } from '../../mcp-servers/mcp-plugin-server-mark'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import { isToolServerAllowedWithoutAsking } from '../pelago-org/pelago-standing-permissions'
import type { StoredStandingPermission } from '../pelago-org/pelago-standing-permission-queries'
import { companyToolContext, type CompanyToolContext } from './pelago-company-tool-context'
import { isSecretName } from './pelago-company-tool-secrets'
import { titleOfToolEntry } from './pelago-company-tool-title'
import { companyToolStates, type CompanyToolRef, type CompanyToolStates, type CompanyToolStatus } from './pelago-company-tool-state'
import { forWhomOf, limitsOf, vaultForWhom, type ToolUserNames } from './pelago-company-tool-users'

type Line = Pick<
  PelagoCompanyToolRow,
  'name' | 'where' | 'forWhom' | 'asksFirst' | 'plugin' | 'howToUse' | 'limited'
> & {
  tool: CompanyToolRef
  addedAt: number | null
  /** What is known without any try; it goes before the record. */
  state?: Pick<PelagoCompanyToolRow, 'state' | 'problem'>
}

const serverPlace = (server: { host: string; port: number; user: string }): string =>
  `${server.user}@${server.host}${server.port === 22 ? '' : `:${server.port}`}`

/** Null for a mere saved login, which no employee can use as a tool. */
export function lineOfEntry(entry: PelagoCredentialVaultSummary, names: ToolUserNames): Line | null {
  const { computer, proxy } = entry
  if (entry.toolServer || (!computer && !proxy?.enabled)) {
    return null
  }
  const main = proxy?.mainCall
  const standing = entry.standingCalls ?? []
  const isAskedAbout = main
    ? main.method !== 'GET' && !standing.some((call) => isSameVaultCall(call, main))
    : proxy?.allowWriteMethods === true
  const hasKey = entry.hasSecret || (proxy?.secretSlot === 'secondarySecret' && entry.hasSecondarySecret) ||
    (proxy?.authScheme === 'oauth2_refresh_token' && entry.hasSecondarySecret)
  return {
    tool: { kind: computer ? 'computer' : 'web_service', id: entry.id },
    name: entry.label,
    where: computer ? serverPlace(computer) : (main?.address ?? entry.url ?? proxy?.allowedHosts[0] ?? ''),
    forWhom: vaultForWhom(entry, names),
    asksFirst: computer ? computer.use === 'ask' : isAskedAbout,
    addedAt: entry.createdAt,
    plugin: null,
    howToUse: entry.howToUse ?? null,
    limited: null,
    ...(hasKey ? {} : { state: { state: 'fails' as const, problem: 'secret_missing' as const } })
  }
}

const HIDDEN = '[redacted]'

/** The address or command; a key somebody once put there in clear is covered. */
export function placeOfServer(server: BotToolServer): string {
  const covered = (name: string, value: string): string =>
    isSecretName(name) && value && !hasVaultRefToken(value) ? HIDDEN : value
  if ('url' in server) {
    const [address = '', query] = server.url.split('?', 2)
    const shown = query
      ?.split('&')
      .map((pair) => {
        const [name = '', ...value] = pair.split('=')
        return value.length > 0 ? `${name}=${covered(name, value.join('='))}` : pair
      })
      .join('&')
    return shown ? `${address}?${shown}` : address
  }
  const args = server.args.map((arg, index) => {
    const [, flag, value] = /^(--?[\w-]+)=(.+)$/.exec(arg) ?? []
    if (flag && value) {
      return `${flag}=${covered(flag, value)}`
    }
    const before = server.args[index - 1] ?? ''
    // `--header 'Authorization: <key>'`: the name stays, the value does not.
    if (/^(?:--header|-H)$/.test(before) && arg.includes(':') && !hasVaultRefToken(arg)) {
      return arg.replace(/:[\s\S]*/, `: ${HIDDEN}`)
    }
    return before.startsWith('-') && !before.includes('=') && !arg.startsWith('-') ? covered(before, arg) : arg
  })
  return botToolDetail({ ...server, args })
}

export const titleOfServer = titleOfToolEntry

function lineOfServer(
  entry: HostEntry,
  names: ToolUserNames,
  bots: readonly Bot[],
  standingPermissions: readonly StoredStandingPermission[],
  liveDigest: string | undefined
): Line {
  const { agentsOff } = mcpServerSettingsOf(entry.extras)
  const plugin = pluginMarkOf(entry.extras)
  const isOff = MCP_SERVER_AGENTS.every((agent) => agentsOff.includes(agent))
  return {
    tool: { kind: 'tool_server', id: entry.id },
    name: titleOfServer(entry),
    where: placeOfServer(entry.server),
    forWhom: forWhomOf(hostToolAudienceOf(entry.extras), names),
    asksFirst: !isToolServerAllowedWithoutAsking(standingPermissions, entry.id, liveDigest),
    addedAt: null,
    plugin: plugin && { name: plugin.name },
    howToUse: typeof entry.extras.howToUse === 'string' && entry.extras.howToUse ? entry.extras.howToUse : null,
    limited: isOff ? null : limitsOf(entry, bots),
    ...(isOff ? { state: { state: 'off' as const, problem: null } } : {})
  }
}

function placeOfDraft(draft: PelagoCompanyToolDraft): string {
  switch (draft.kind) {
    case 'computer':
      return serverPlace(draft)
    case 'web_service':
      return draft.address
    case 'tool_server':
      return draft.run.by === 'url'
        ? placeOfServer({ name: 'x', url: draft.run.url })
        : placeOfServer({ name: 'x', command: draft.run.command, args: draft.run.args })
  }
}

const asksFirst = (draft: PelagoCompanyToolDraft): boolean =>
  draft.kind === 'computer'
    ? draft.use === 'ask'
    : draft.kind === 'web_service'
      ? draft.method !== 'GET' && !draft.withoutAsking
      : true

async function waitingRows(runtime: OrcaRuntimeService, names: ToolUserNames): Promise<PelagoCompanyToolRow[]> {
  const waiting = await runtime.pelagoOrg.listProposals('pending', 200)
  return waiting.flatMap((proposal): PelagoCompanyToolRow[] => {
    const request = proposal.action === PELAGO_COMPANY_TOOL_ACTION ? readCompanyToolRequest(proposal.payloadJson) : null
    return request
      ? [
          {
            id: proposal.proposalId,
            kind: request.draft.kind,
            name: request.draft.name,
            where: placeOfDraft(request.draft),
            state: 'waiting_for_owner',
            problem: null,
            detail: null,
            checkedAt: null,
            forWhom: forWhomOf(request.draft.forWhom, names),
            addedBy: { botId: proposal.actorBotId, name: proposal.actorBotName },
            addedAt: proposal.createdAt,
            registered: 'known',
            plugin: null,
            howToUse: request.draft.howToUse || null,
            limited: null,
            asksFirst: asksFirst(request.draft),
            lastUse: null,
            recentUses: 0,
            proposalId: proposal.proposalId,
            changesToolId: request.changes?.id ?? null
          }
        ]
      : []
  })
}

const rowOf = ({ tool, state, addedAt, ...line }: Line, status: CompanyToolStatus): PelagoCompanyToolRow => ({
  ...line,
  ...tool,
  ...status,
  addedAt: status.addedAt ?? addedAt,
  registered: status.addedAt === null ? 'unknown' : 'known',
  ...(state && status.state !== 'trying' ? state : {}),
  proposalId: null,
  changesToolId: null
})

/** Every store for itself: one that cannot be read is named in `unread`, and the tools of the others still come. */
export async function readCompanyTools(
  runtime: OrcaRuntimeService,
  context: Pick<CompanyToolContext, 'store' | 'listFolder'> = companyToolContext(runtime),
  states: CompanyToolStates = companyToolStates()
): Promise<PelagoCompanyToolListResult> {
  const unread: PelagoCompanyToolSource[] = []
  const orUnread = async <T>(source: PelagoCompanyToolSource, read: Promise<T>, none: T): Promise<T> =>
    read.catch((error: unknown) => {
      // The error may repeat what stands in the store.
      console.warn(`[company-tools] ${source} could not be read (${error instanceof Error ? error.name : 'error'})`)
      unread.push(source)
      return none
    })
  const bots = runtime.bots.list()
  const [entries, servers, hostDigests, standingPermissions, departments, secrets] = await Promise.all([
    orUnread('vault', context.store.listEntries().then((vault) => vault.entries), []),
    orUnread('tool_servers', readHostEntries(context.listFolder).then((list) => list.entries), []),
    readHostServerDigests(context.listFolder).catch(() => new Map()),
    runtime.pelagoOrg.listStandingPermissions?.().catch(() => []) ?? Promise.resolve([]),
    runtime.pelagoOrg.listDepartments().catch((): PelagoDepartmentRecord[] => []),
    context.store.listAllSecretValues()
  ])
  const names: ToolUserNames = {
    employees: new Map(bots.map(({ id, name }) => [id, name])),
    departments: new Map(departments.map(({ deptId, name }) => [deptId, name]))
  }
  const lines = [
    ...entries.flatMap((entry) => lineOfEntry(entry, names) ?? []),
    ...servers.map((entry) =>
      lineOfServer(entry, names, bots, standingPermissions, hostDigests.get(entry.id)?.digest)
    )
  ]
  const statuses = await states.statusOf(lines.map(({ tool }) => tool))
  const rows = lines.map((line, index) => rowOf(line, statuses[index]!))
  const waiting = await orUnread('requests', waitingRows(runtime, names), [])
  const clean = (text: string): string => scrubDirectToolText(text, secrets)
  return {
    tools: [...waiting, ...rows.sort((a, b) => a.name.localeCompare(b.name))].map((row) => ({
      ...row,
      where: clean(row.where),
      name: clean(row.name),
      howToUse: row.howToUse && clean(row.howToUse)
    })),
    unread
  }
}

/** All of them, or an error: whoever counts them must not take a missing store for an empty one. */
export async function listCompanyTools(
  ...args: Parameters<typeof readCompanyTools>
): Promise<PelagoCompanyToolRow[]> {
  const { tools, unread } = await readCompanyTools(...args)
  if (unread.length > 0) {
    throw new Error(`Some tools could not be read: ${unread.join(', ')}.`)
  }
  return tools
}
