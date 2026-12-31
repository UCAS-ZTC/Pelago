// The owner's one table: servers, web services and tool servers, however they came in, and those that wait for a yes.
import { botToolDetail, type BotToolServer } from '../../../shared/bot-tools'
import { MCP_SERVER_AGENTS } from '../../../shared/mcp-servers/mcp-servers'
import type { PelagoCompanyToolDraft, PelagoCompanyToolRow } from '../../../shared/ztc-bots/pelago-company-tool'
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
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import { isToolServerAllowedWithoutAsking } from '../pelago-org/pelago-standing-permissions'
import type { StoredStandingPermission } from '../pelago-org/pelago-standing-permission-queries'
import { companyToolContext, type CompanyToolContext } from './pelago-company-tool-context'
import { isSecretName } from './pelago-company-tool-secrets'
import { companyToolStates, type CompanyToolRef, type CompanyToolStates, type CompanyToolStatus } from './pelago-company-tool-state'

type ForWhom = PelagoCompanyToolRow['forWhom']
type Names = { employees: ReadonlyMap<string, string>; departments: ReadonlyMap<string, string> }
type Line = Pick<PelagoCompanyToolRow, 'name' | 'where' | 'forWhom' | 'asksFirst'> & {
  tool: CompanyToolRef
  addedAt: number | null
  /** What is known without any try; it goes before the record. */
  state?: Pick<PelagoCompanyToolRow, 'state' | 'problem'>
}

const named = (ids: readonly string[], names: ReadonlyMap<string, string>): string[] =>
  ids.map((id) => names.get(id) ?? id)

function forWhomOf(forWhom: PelagoCompanyToolDraft['forWhom'], names: Names): ForWhom {
  switch (forWhom.who) {
    case 'everyone':
      return { who: 'everyone' }
    case 'departments':
      return { who: 'departments', names: named(forWhom.departmentIds, names.departments) }
    case 'employees':
      return forWhom.employeeIds.length === 0
        ? { who: 'nobody' }
        : { who: 'employees', names: named(forWhom.employeeIds, names.employees) }
  }
}

function vaultForWhom(entry: PelagoCredentialVaultSummary, names: Names): ForWhom {
  switch (entry.visibility) {
    case 'all_bots':
      return { who: 'everyone' }
    case 'departments':
      return { who: 'departments', names: named(entry.authorizedDepartmentIds, names.departments) }
    case 'bots':
      return { who: 'employees', names: named(entry.authorizedBotIds, names.employees) }
    default:
      return { who: 'nobody' }
  }
}

const serverPlace = (server: { host: string; port: number; user: string }): string =>
  `${server.user}@${server.host}${server.port === 22 ? '' : `:${server.port}`}`

/** Null for a mere saved login, which no employee can use as a tool. */
export function lineOfEntry(entry: PelagoCredentialVaultSummary, names: Names): Line | null {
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

export const titleOfServer = ({ extras, server }: Pick<HostEntry, 'extras' | 'server'>): string =>
  typeof extras.title === 'string' && extras.title ? extras.title : server.name

function lineOfServer(
  entry: HostEntry,
  names: Names,
  standingPermissions: readonly StoredStandingPermission[],
  liveDigest: string | undefined
): Line {
  const { agentsOff } = mcpServerSettingsOf(entry.extras)
  return {
    tool: { kind: 'tool_server', id: entry.id },
    name: titleOfServer(entry),
    where: placeOfServer(entry.server),
    forWhom: forWhomOf(hostToolAudienceOf(entry.extras), names),
    asksFirst: !isToolServerAllowedWithoutAsking(standingPermissions, entry.id, liveDigest),
    addedAt: null,
    ...(MCP_SERVER_AGENTS.every((agent) => agentsOff.includes(agent)) ? { state: { state: 'off' as const, problem: null } } : {})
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

async function waitingRows(runtime: OrcaRuntimeService, names: Names): Promise<PelagoCompanyToolRow[]> {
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
            asksFirst: asksFirst(request.draft),
            lastUse: null,
            recentUses: 0,
            proposalId: proposal.proposalId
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
  ...(state && status.state !== 'trying' ? state : {}),
  proposalId: null
})

export async function listCompanyTools(
  runtime: OrcaRuntimeService,
  context: Pick<CompanyToolContext, 'store' | 'listFolder'> = companyToolContext(runtime),
  states: CompanyToolStates = companyToolStates()
): Promise<PelagoCompanyToolRow[]> {
  const [vault, servers, hostDigests, standingPermissions, departments, secrets] = await Promise.all([
    context.store.listEntries(),
    // A list that cannot be read has its own message on the page of the tool servers.
    readHostEntries(context.listFolder).then(({ entries }) => entries, () => []),
    readHostServerDigests(context.listFolder).catch(() => new Map()),
    runtime.pelagoOrg.listStandingPermissions?.().catch(() => []) ?? Promise.resolve([]),
    runtime.pelagoOrg.listDepartments().catch((): PelagoDepartmentRecord[] => []),
    context.store.listAllSecretValues()
  ])
  const names: Names = {
    employees: new Map(runtime.bots.list().map(({ id, name }) => [id, name])),
    departments: new Map(departments.map(({ deptId, name }) => [deptId, name]))
  }
  const lines = [
    ...vault.entries.flatMap((entry) => lineOfEntry(entry, names) ?? []),
    ...servers.map((entry) =>
      lineOfServer(entry, names, standingPermissions, hostDigests.get(entry.id)?.digest)
    )
  ]
  const statuses = await states.statusOf(lines.map(({ tool }) => tool))
  const rows = lines.map((line, index) => rowOf(line, statuses[index]!))
  const all = [...(await waitingRows(runtime, names)), ...rows.sort((a, b) => a.name.localeCompare(b.name))]
  return all.map((row) => ({ ...row, where: scrubDirectToolText(row.where, secrets), name: scrubDirectToolText(row.name, secrets) }))
}
