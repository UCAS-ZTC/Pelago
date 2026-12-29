// Tries a saved company tool and says in one line what came of it. Nothing that could cost money or change
// something is sent: such an address is only asked whether it is there and takes the key.
import type { PelagoCompanyToolKind } from '../../../shared/ztc-bots/pelago-company-tool'
import type { PelagoVaultTestConnectivityResult } from '../../../shared/ztc-bots/pelago-credential-vault-schema'
import { readHostEntries } from '../../mcp-servers/mcp-host-list'
import { connectPelagoDirectMcpServer } from '../../pelago-direct/pelago-direct-mcp-client'
import { runVaultConnectivityTest } from '../../pelago-direct/pelago-direct-vault-connectivity'
import { readBotToolOAuth } from '../bot-tool-credentials'
import { tryComputer } from '../pelago-computers/pelago-computer-try'
import type { CompanyToolContext } from './pelago-company-tool-context'
import { COMPANY_TOOL_WORDS } from './pelago-company-tool-words'

export type CompanyToolTried = { ok: boolean; words: string }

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
): CompanyToolTried {
  const words = COMPANY_TOOL_WORDS[locale]
  const { status } = result
  if (status === null) {
    return { ok: false, words: words.noConnection(oneLine(result.error ?? '')) }
  }
  if (status === 401 || status === 403) {
    return { ok: false, words: words.refused(status) }
  }
  if (status >= 500) {
    return { ok: false, words: words.serviceDown(status) }
  }
  if (call.method !== 'GET') {
    return { ok: true, words: words.reached(call.address, status) }
  }
  return status === 404
    ? { ok: false, words: words.notFound }
    : { ok: true, words: status < 300 ? words.works(status) : words.answered(status) }
}

async function tryService(
  id: string,
  context: CompanyToolContext,
  { callService }: CompanyToolTryPorts
): Promise<CompanyToolTried> {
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
): Promise<CompanyToolTried> {
  const words = COMPANY_TOOL_WORDS[locale]
  const entry = (await readHostEntries(listFolder)).entries.find((candidate) => candidate.id === id)
  if (!entry) {
    return { ok: false, words: words.gone }
  }
  const { server } = entry
  const signIn = 'url' in server && server.credential ? readBotToolOAuth(listFolder, server.credential) : null
  if (signIn && !signIn.record.tokens) {
    return { ok: false, words: words.signIn }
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
    return names.length === 0
      ? { ok: false, words: words.noTools }
      : { ok: true, words: words.tools(names.length, `${names.slice(0, MAX_NAMES).join(', ')}${more}`) }
  } catch (error) {
    return { ok: false, words: words.serverFailed(oneLine(error instanceof Error ? error.message : '')) }
  }
}

export async function tryCompanyTool(
  { id, kind }: { id: string; kind: PelagoCompanyToolKind },
  context: CompanyToolContext,
  ports: Partial<CompanyToolTryPorts> = {}
): Promise<CompanyToolTried> {
  const all = { ...PORTS, ...ports }
  switch (kind) {
    case 'computer':
      return all.tryComputer(id, context.store)
    case 'web_service':
      return tryService(id, context, all)
    case 'tool_server':
      return tryToolServer(id, context, all)
  }
}
