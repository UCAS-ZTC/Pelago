// A tool server (MCP) for the company: an entry in this computer's list, which every engine gets its servers from.
// Codes become `${vault:<id>}`; the values go into the vault, bound to this one server.
import { randomUUID } from 'node:crypto'
import {
  PELAGO_KEPT_SECRET_REFS_IN_TEXT,
  type PelagoCompanyToolDraft
} from '../../../shared/ztc-bots/pelago-company-tool'
import {
  BotToolServerSchema,
  botToolDetail,
  botToolNameFrom,
  freeBotToolName,
  type BotToolServer
} from '../../../shared/bot-tools'
import {
  formatVaultRef,
  isPrivateOrLoopbackHostname,
  isValidVaultAuthHeaderName,
  parseVaultRefTokens
} from '../../../shared/ztc-bots/pelago-credential-vault-proxy'
import { hasToolServerVaultRefs, toolServerTexts } from '../../../shared/ztc-bots/pelago-tool-server-refs'
import { newBotToolCredentialId, readBotToolCredential } from '../bot-tool-credentials'
import type { BotToolNewCredential } from '../bot-tools-file'
import { classifyAddedBotTool } from '../tool-oauth/bot-tool-owned-sign-in'
import { changeHostEntries, readHostEntries, type HostEntry } from '../../mcp-servers/mcp-host-list'
import { withCheckedFolder } from '../../mcp-servers/mcp-server-folder'
import { pluginMarkOf } from '../../mcp-servers/mcp-plugin-server-mark'
import { isForbiddenVaultInjectionEnvKey } from '../../pelago-direct/pelago-direct-mcp-vault-scope'
import type { CompanyToolContext } from './pelago-company-tool-context'
import { PelagoCompanyToolError } from './pelago-company-tool-error'
import { codesOf, runTexts } from './pelago-company-tool-secrets'
import { vaultVisibility } from './pelago-company-tool-visibility'

type Draft = Extract<PelagoCompanyToolDraft, { kind: 'tool_server' }>

const OTHER_HOST =
  'the saved key belongs to another address and never moves. Put the code of the key for this address where it belongs.'

async function existingServer(draft: Draft, folder: string): Promise<HostEntry | null> {
  if (!draft.id) {
    return null
  }
  const { entries } = await readHostEntries(folder)
  const found = entries.find((entry) => entry.id === draft.id || entry.server.name === draft.id)
  if (!found) {
    throw new PelagoCompanyToolError('id', `there is no tool server "${draft.id}". Leave it out for a new one.`)
  }
  return found
}

/** The server with the header values that are kept apart from the list. */
export function withStoredHeaders(server: BotToolServer, folder: string): BotToolServer {
  const stored = 'url' in server && server.credential ? readBotToolCredential(folder, server.credential) : null
  return 'url' in server && stored ? { ...server, headers: stored.headers } : server
}

/** What the draft leaves out stays as it was, unless the address leads to another host. */
function serverOf(draft: Draft, before: BotToolServer | null): BotToolServer {
  const { run } = draft
  if (run.by === 'command') {
    const same = before && 'command' in before && before.command === run.command ? before : undefined
    const env = run.env ?? same?.env
    const cwd = run.cwd ?? same?.cwd
    return { name: 'tool', command: run.command, args: run.args, ...(env ? { env } : {}), ...(cwd ? { cwd } : {}) }
  }
  const isSameHost = before && 'url' in before && new URL(bareUrl(before.url)).host === new URL(bareUrl(run.url)).host
  const headers = run.headers ?? (isSameHost ? before.headers : undefined)
  return {
    name: 'tool',
    url: run.url,
    transport: 'http',
    ...(headers ? { headers } : {}),
    ...(isPrivateOrLoopbackHostname(new URL(bareUrl(run.url)).hostname) ? { allowPrivateNetwork: true } : {})
  }
}

const bareUrl = (url: string): string =>
  parseVaultRefTokens(url).reduce((text, { raw }) => text.replace(raw, 'x'), url)

type Plan = { server: BotToolServer; entry: HostEntry | null; codes: string[]; host: string | null }

async function planned(draft: Draft, { listFolder, store }: CompanyToolContext): Promise<Plan> {
  const entry = await existingServer(draft, listFolder)
  if (entry && pluginMarkOf(entry.extras)) {
    throw new PelagoCompanyToolError('id', 'this server belongs to a plugin and is changed there.')
  }
  const before = entry && withStoredHeaders(entry.server, listFolder)
  const server = await withCheckedFolder(serverOf(draft, before)).catch((error: unknown) => {
    throw new PelagoCompanyToolError('run.cwd', error instanceof Error ? error.message : 'this folder cannot be used.')
  })
  const codes = [...codesOf(draft).keys()]
  const url = 'url' in server ? new URL(bareUrl(server.url)) : null
  const holdsKey = codes.length > 0 || hasToolServerVaultRefs(server)
  if (url) {
    if (url.username || url.password) {
      throw new PelagoCompanyToolError('run.url', 'must not hold an account or password before the host. Use "run.headers".')
    }
    if (codes.some((code) => url.host.includes(code))) {
      throw new PelagoCompanyToolError('run.url', 'must not hold the code in the name of the host.')
    }
    if (holdsKey && url.protocol === 'http:' && !isPrivateOrLoopbackHostname(url.hostname)) {
      throw new PelagoCompanyToolError('run.url', 'must start with https://: a key is not sent over an open connection.')
    }
  }
  const knownRefs = new Set((before ? toolServerTexts(before) : []).flatMap((text) => parseVaultRefTokens(text).map(({ raw }) => raw)))
  const { entries } = await store.listEntries()
  for (const { field, name, text } of runTexts(draft.run)) {
    if (name && field.startsWith('run.headers.') && !isValidVaultAuthHeaderName(name)) {
      throw new PelagoCompanyToolError(field, 'this header cannot be set.')
    }
    if (field.startsWith('run.env.') && holdsKey && name && isForbiddenVaultInjectionEnvKey(name)) {
      throw new PelagoCompanyToolError(field, 'this variable belongs to the computer and cannot be set.')
    }
    for (const { raw, entryRef } of parseVaultRefTokens(text)) {
      if (!knownRefs.has(raw)) {
        throw new PelagoCompanyToolError(field, 'a saved key of something else cannot be used here. Put the code of the key there, such as k3f9a2b7.')
      }
      const bound = entries.find(({ id }) => id === entryRef)?.toolServer
      if (bound && bound.host !== (url?.host.toLowerCase() ?? null)) {
        throw new PelagoCompanyToolError(field, OTHER_HOST)
      }
    }
  }
  const isValid = BotToolServerSchema.safeParse(server)
  if (!isValid.success) {
    const [part] = isValid.error.issues.flatMap(({ path }) => path.map(String))
    throw new PelagoCompanyToolError(`run${part ? `.${part}` : ''}`, 'cannot be used like this for a tool server.')
  }
  return { server, entry, codes, host: url?.host.toLowerCase() ?? null }
}

export async function checkToolServer(draft: Draft, context: CompanyToolContext): Promise<void> {
  await planned(draft, context)
}

const inTexts = (server: BotToolServer, change: (text: string) => string): BotToolServer => {
  const all = (texts: Record<string, string> | undefined) =>
    texts && Object.fromEntries(Object.entries(texts).map(([key, text]) => [key, change(text)]))
  return 'url' in server
    ? { ...server, url: change(server.url), ...(server.headers ? { headers: all(server.headers) } : {}) }
    : { ...server, args: server.args.map(change), ...(server.env ? { env: all(server.env) } : {}) }
}

/** The name engines show in front of the server's tools: letters, digits and hyphens. */
function serverName(draft: Draft, server: BotToolServer): string {
  const slug = draft.name
    .normalize('NFKD')
    .replace(/[^A-Za-z0-9_-]+/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '')
    .slice(0, 48)
  return slug.length > 1 ? slug.toLowerCase() : botToolNameFrom(botToolDetail(server))
}

/** Without a saved value the server may ask to sign in; one that cannot be reached now is kept as given. */
async function ready(
  server: BotToolServer,
  signal: AbortSignal | undefined
): Promise<{ server: BotToolServer; credentials: Map<string, BotToolNewCredential> }> {
  if ('url' in server && (hasToolServerVaultRefs(server) || Object.keys(server.headers ?? {}).length > 0)) {
    const id = newBotToolCredentialId()
    const { headers = {}, ...rest } = server
    // Kept apart from the list, so that every agent goes through the relay, which puts the saved key in.
    return { server: { ...rest, credential: id }, credentials: new Map([[id, { url: server.url, headers }]]) }
  }
  const found = await classifyAddedBotTool(server, signal).catch(() => ({ server, signIn: undefined }))
  return { server: found.server, credentials: new Map(found.signIn ?? []) }
}

export async function saveToolServer(
  draft: Draft,
  context: CompanyToolContext
): Promise<{ id: string; name: string }> {
  const { store, listFolder } = context
  const plan = await planned(draft, context)
  const id = plan.entry?.id ?? randomUUID()
  const refOf = new Map<string, string>()
  const added: string[] = []
  try {
    for (const [index, code] of plan.codes.entries()) {
      const saved = await store.upsertEntry(
        {
          label: index === 0 ? draft.name : `${draft.name.slice(0, 74)} (${index + 1})`,
          category: 'dev_service',
          serviceName: draft.name,
          ...(draft.howToUse ? { howToUse: draft.howToUse } : {}),
          ...vaultVisibility(draft.forWhom),
          toolServer: { serverId: id, host: plan.host }
        },
        { secretRef: code, isKeptOn: true }
      )
      added.push(saved.id)
      refOf.set(code, formatVaultRef(saved.id))
    }
    const filled = inTexts(plan.server, (text) =>
      text.replace(PELAGO_KEPT_SECRET_REFS_IN_TEXT, (code) => refOf.get(code) ?? code)
    )
    const { server, credentials } = await ready(filled, context.signal)
    const wanted = serverName(draft, plan.server)
    await changeHostEntries(
      listFolder,
      (entries) => {
        const others = entries.filter((entry) => entry.id !== id)
        const before = entries.find((entry) => entry.id === id)
        const taken = new Set(others.map((entry) => entry.server.name))
        const next: HostEntry = {
          id,
          server: { ...server, name: before?.server.name ?? freeBotToolName(wanted, taken) },
          extras: {
            ...before?.extras,
            id,
            title: draft.name,
            forWhom: draft.forWhom,
            ...(draft.howToUse === undefined ? {} : { howToUse: draft.howToUse }),
            // One process that Pelago starts: the key never reaches an agent's own configuration.
            ...('command' in server && hasToolServerVaultRefs(server) ? { sharedProcess: true } : {})
          }
        }
        return before ? entries.map((entry) => (entry.id === id ? next : entry)) : [...entries, next]
      },
      { credentials, replaceSignInWithHeaders: true }
    )
  } catch (error) {
    for (const entryId of added) {
      await store.deleteEntry(entryId).catch(() => false)
    }
    throw error
  }
  await store.dropKeptSecrets(plan.codes)
  await tidyKeysOf(id, context, draft.forWhom, added)
  const { entries } = await readHostEntries(listFolder)
  return { id, name: entries.find((entry) => entry.id === id)?.server.name ?? draft.name }
}

/** Saved keys the server no longer names go; the others follow it to whoever may use it now. */
async function tidyKeysOf(
  serverId: string,
  { store, listFolder }: CompanyToolContext,
  forWhom: Draft['forWhom'],
  added: readonly string[]
): Promise<void> {
  const { entries: servers } = await readHostEntries(listFolder)
  const server = servers.find((entry) => entry.id === serverId)?.server
  const used = new Set(
    (server ? toolServerTexts(withStoredHeaders(server, listFolder)) : []).flatMap((text) =>
      parseVaultRefTokens(text).map(({ entryRef }) => entryRef)
    )
  )
  const { entries } = await store.listEntries()
  for (const entry of entries.filter(
    ({ id, toolServer }) => toolServer?.serverId === serverId && !added.includes(id)
  )) {
    await (used.has(entry.id)
      ? store.upsertEntry({
          id: entry.id,
          label: entry.label,
          category: entry.category,
          serviceName: entry.serviceName,
          ...vaultVisibility(forWhom)
        })
      : store.deleteEntry(entry.id))
  }
}
