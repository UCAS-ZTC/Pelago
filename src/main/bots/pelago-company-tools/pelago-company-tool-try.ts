// Tries a saved company tool and says in one line what came of it. Nothing that could cost money or change
// something is sent: such an address is only asked whether it is there and takes the key.
import type { PelagoCompanyToolKind, PelagoCompanyToolProblem } from '../../../shared/ztc-bots/pelago-company-tool'
import {
  PELAGO_COMPUTER_PROBLEMS,
  type PelagoComputerProblem
} from '../../../shared/ztc-bots/pelago-computer-words'
import type { PelagoVaultTestConnectivityResult } from '../../../shared/ztc-bots/pelago-credential-vault-schema'
import { readHostEntries } from '../../mcp-servers/mcp-host-list'
import {
  connectPelagoDirectMcpServer,
  DirectMcpConnectError
} from '../../pelago-direct/pelago-direct-mcp-client'
import { runVaultConnectivityTest } from '../../pelago-direct/pelago-direct-vault-connectivity'
import { readBotToolOAuth } from '../bot-tool-credentials'
import { tryComputer } from '../pelago-computers/pelago-computer-try'
import type { CompanyToolContext } from './pelago-company-tool-context'
import { companyToolStates, noteToolResult } from './pelago-company-tool-state'
import { connectionProblem } from './pelago-company-tool-use'
import { COMPANY_TOOL_WORDS } from './pelago-company-tool-words'

export type CompanyToolTried = { ok: boolean; words: string }
/** `detail`: what came back, as it came, for the table. */
type Found = CompanyToolTried & { problem?: PelagoCompanyToolProblem; detail?: string }

/** `npx` and its like fetch a package at the first start. */
const START_TIMEOUT_MS = 90_000
const MAX_NAMES = 12
const MAX_WHY = 200

export type CompanyToolTryPorts = {
  tryComputer: typeof tryComputer
  callService: typeof runVaultConnectivityTest
  connect: typeof connectPelagoDirectMcpServer
}
const PORTS: CompanyToolTryPorts = {
  tryComputer,
  callService: runVaultConnectivityTest,
  connect: connectPelagoDirectMcpServer
}

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim().slice(0, MAX_WHY)

function serviceWords(
  result: PelagoVaultTestConnectivityResult,
  call: { method: string; address: string },
  { locale }: CompanyToolContext
): Found {
  const words = COMPANY_TOOL_WORDS[locale]
  const { status } = result
  if (status === null) {
    const detail = oneLine(result.error ?? '')
    return { ok: false, words: words.noConnection(detail), problem: connectionProblem(new Error(detail)) ?? 'unreachable', detail }
  }
  const detail = `HTTP ${status}`
  if (status === 401 || status === 403) {
    return { ok: false, words: words.refused(status), problem: 'secret_refused', detail }
  }
  if (status >= 500) {
    return { ok: false, words: words.serviceDown(status), problem: 'other', detail }
  }
  if (call.method !== 'GET') {
    return { ok: true, words: words.reached(call.address, status), detail }
  }
  return status === 404
    ? { ok: false, words: words.notFound, problem: 'other', detail }
    : { ok: true, words: status < 300 ? words.works(status) : words.answered(status), detail }
}

async function tryService(
  id: string,
  context: CompanyToolContext,
  { callService }: CompanyToolTryPorts
): Promise<Found> {
  const { store, locale } = context
  const proxy = (await store.listEntries()).entries.find((entry) => entry.id === id)?.proxy
  const call = proxy?.mainCall
  if (!proxy || !call) {
    return { ok: false, words: COMPANY_TOOL_WORDS[locale].gone }
  }
  // Always a GET: at an address that takes POST it is answered with "wrong method" at most.
  const result = await callService(
    { entryId: id, testUrl: call.address, method: 'GET', proxy },
    { vaultStore: store }
  )
  return serviceWords(result, call, context)
}

async function tryToolServer(
  id: string,
  { store, listFolder, locale, signal }: CompanyToolContext,
  { connect }: CompanyToolTryPorts
): Promise<Found> {
  const words = COMPANY_TOOL_WORDS[locale]
  const entry = (await readHostEntries(listFolder)).entries.find((candidate) => candidate.id === id)
  if (!entry) {
    return { ok: false, words: words.gone }
  }
  const { server } = entry
  const signIn = 'url' in server && server.credential ? readBotToolOAuth(listFolder, server.credential) : null
  if (signIn && !signIn.record.tokens) {
    return { ok: false, words: words.signIn, problem: 'secret_missing' }
  }
  try {
    const handle = await connect({
      server,
      serverId: id,
      source: 'host',
      digest: '',
      hostFolder: listFolder,
      callerVaultScope: { botId: null, departmentIds: [], isLocalDesktopOwner: true },
      vaultStore: store,
      vaultSecrets: await store.listAllSecretValues(),
      connectTimeoutMs: START_TIMEOUT_MS,
      ...(signal ? { signal } : {})
    })
    const names = handle.tools.map(({ name }) => name)
    await handle.close()
    const more = names.length > MAX_NAMES ? ', \u2026' : ''
    const shown = `${names.slice(0, MAX_NAMES).join(', ')}${more}`
    return names.length === 0
      ? { ok: false, words: words.noTools, problem: 'other' }
      : { ok: true, words: words.tools(names.length, shown), detail: shown }
  } catch (error) {
    const detail = oneLine(error instanceof Error ? error.message : '')
    const problem = error instanceof DirectMcpConnectError ? error.problem : null
    return { ok: false, words: words.serverFailed(detail), problem: problem ?? 'other', detail }
  }
}

const COMPUTER_PROBLEMS: Readonly<Record<PelagoComputerProblem, PelagoCompanyToolProblem>> = {
  unreachable: 'unreachable',
  refused: 'secret_refused',
  key_unreadable: 'secret_refused',
  one_time_code: 'other',
  host_key_changed: 'identity_changed',
  timed_out: 'timed_out',
  changed: 'other',
  missing_secret: 'secret_missing',
  lost: 'unreachable'
}

async function tryServer(
  id: string,
  { store }: CompanyToolContext,
  ports: CompanyToolTryPorts
): Promise<Found> {
  const { ok, words } = await ports.tryComputer(id, store)
  const problems = Object.entries(PELAGO_COMPUTER_PROBLEMS) as [PelagoComputerProblem, string][]
  const known = problems.find(([, text]) => text === words)?.[0]
  return { ok, words, detail: words, ...(ok ? {} : { problem: known ? COMPUTER_PROBLEMS[known] : 'other' }) }
}

export async function tryCompanyTool(
  tool: { id: string; kind: PelagoCompanyToolKind },
  context: CompanyToolContext,
  ports: Partial<CompanyToolTryPorts> = {}
): Promise<CompanyToolTried> {
  const { id, kind } = tool
  const all = { ...PORTS, ...ports }
  const states = companyToolStates()
  states.setTrying({ id, kind }, true)
  try {
    const { ok, words, problem, detail } = await (kind === 'computer'
      ? tryServer(id, context, all)
      : kind === 'web_service'
        ? tryService(id, context, all)
        : tryToolServer(id, context, all))
    noteToolResult({ id, kind }, { ok, ...(problem ? { problem } : {}), ...(detail ? { detail } : {}) })
    return { ok, words }
  } finally {
    states.setTrying({ id, kind }, false)
  }
}
