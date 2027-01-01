// Puts saved passwords and keys where a tool server (MCP) of the owner's list names them with `${vault:<id>}`: in its
// headers, its address (path and query), its arguments and its environment. Only the owner's own list may do so.
import type { BotToolServer } from '../../shared/bot-tools'
import {
  hasVaultRefToken,
  isValidVaultAuthHeaderName,
  parseVaultRefTokens
} from '../../shared/ztc-bots/pelago-credential-vault-proxy'
import { hasToolServerVaultRefs } from '../../shared/ztc-bots/pelago-tool-server-refs'
import { readBotToolCredential } from '../bots/bot-tool-credentials'
import {
  getHostPelagoCredentialVaultStore,
  getPelagoVaultRevision,
  type PelagoCredentialVaultStore,
  type VaultProxyCallerScope
} from '../bots/pelago-vault/pelago-credential-vault-store'
import {
  filled,
  inAddress,
  nothingFound,
  type FoundVaultRefs,
  type VaultRefAsker
} from './pelago-direct-mcp-vault-fill'
import {
  isForbiddenVaultInjectionEnvKey,
  serializeVaultCallerScopeKey,
  type BoundMcpVaultEntry
} from './pelago-direct-mcp-vault-scope'

export {
  computeLiveBotVaultScope,
  createDirectTurnVaultScopeResolver,
  isForbiddenVaultInjectionEnvKey,
  serializeVaultCallerScopeKey,
  verifyLiveMcpVaultBindings,
  type BoundMcpVaultEntry
} from './pelago-direct-mcp-vault-scope'

export type ResolvedDirectMcpVaultBindings = {
  hasVaultRefs: boolean
  stdioEnv?: Record<string, string>
  stdioArgs?: string[]
  vaultInjectedEnvKeys: string[]
  httpHeaders?: Record<string, string>
  httpUrl?: string
  allowPrivateNetwork: boolean
  injectedSecrets: string[]
  basicLogins: string[]
  boundVaultBindings: BoundMcpVaultEntry[]
  vaultRevision: number
  vaultScopeKey: string
}

/** The address without its secrets, to check where it leads. */
function addressOf(server: BotToolServer & { url: string }): URL {
  let bare = server.url
  for (const { raw } of parseVaultRefTokens(server.url)) {
    bare = bare.replace(raw, () => 'x')
  }
  const authority = /^[a-z]+:\/\/[^/?#]*/i.exec(server.url)?.[0] ?? ''
  if (hasVaultRefToken(authority)) {
    throw new Error(`MCP server "${server.name}" may not have a saved key in the host of its address.`)
  }
  const url = new URL(bare)
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`Unsupported MCP URL protocol "${url.protocol}".`)
  }
  if (url.username || url.password) {
    throw new Error('MCP URL cannot embed credentials.')
  }
  return url
}

function assertEnvNames(server: BotToolServer & { env?: Record<string, string> }): void {
  const seen = new Set<string>()
  for (const key of Object.keys(server.env ?? {})) {
    if (isForbiddenVaultInjectionEnvKey(key)) {
      throw new Error(
        `MCP server "${server.name}" uses protected runtime env variable "${key}" alongside vault injection.`
      )
    }
    const upper = key.trim().toUpperCase()
    if (seen.has(upper)) {
      throw new Error(`MCP server "${server.name}" defines duplicate env variable "${key}".`)
    }
    seen.add(upper)
  }
}

/** Resolves `${vault:<alias>}` placeholders strictly for owner-configured Host MCP servers (`scope === 'host'`). */
export async function resolveDirectMcpVaultBindings(input: {
  server: BotToolServer
  /** Its id in the owner's list; a key saved for one server goes to that server only. */
  serverId?: string | null
  scope: 'host' | 'bot'
  hostFolder: string
  botFolder?: string
  callerScope: VaultProxyCallerScope
  vaultStore?: PelagoCredentialVaultStore
}): Promise<ResolvedDirectMcpVaultBindings> {
  const common = {
    vaultRevision: getPelagoVaultRevision(),
    vaultScopeKey: serializeVaultCallerScopeKey(input.callerScope)
  }
  const credFolder = input.scope === 'bot' ? input.botFolder : input.hostFolder
  const given = input.server
  const stored =
    'url' in given && given.credential && credFolder ? readBotToolCredential(credFolder, given.credential) : null
  const server = 'url' in given ? { ...given, headers: stored?.headers ?? given.headers } : given
  if (!hasToolServerVaultRefs(server)) {
    return {
      ...common,
      hasVaultRefs: false,
      vaultInjectedEnvKeys: [],
      allowPrivateNetwork: false,
      injectedSecrets: [],
      basicLogins: [],
      boundVaultBindings: []
    }
  }
  if (input.scope !== 'host') {
    throw new Error(
      `MCP server "${server.name}" cannot use \${vault:...} in bot-private tools; configure it in Automations -> Integrations -> Connected Tools.`
    )
  }
  if ('url' in server && stored && stored.url !== server.url) {
    throw new Error(`MCP server "${server.name}" stored credential URL no longer matches server URL.`)
  }
  const found = nothingFound()
  const target = 'url' in server ? addressOf(server) : null
  const ask: VaultRefAsker = {
    serverName: server.name,
    serverId: input.serverId ?? null,
    callerScope: input.callerScope,
    vaultStore: input.vaultStore ?? getHostPelagoCredentialVaultStore(),
    target
  }
  const parts =
    'url' in server ? await httpParts(server, ask, found) : await stdioParts(server, ask, found)
  for (const [entryId, label] of found.labels) {
    await ask.vaultStore
      .recordProxyAudit(
        'mcp_injected',
        entryId,
        label,
        `bot=${input.callerScope.botId ?? 'owner'} mcp=${server.name} transport=${target ? `http host=${target.host}` : 'stdio'}`
      )
      .catch(() => undefined)
  }
  return {
    ...common,
    ...parts,
    hasVaultRefs: true,
    allowPrivateNetwork: target !== null && found.allAllowPrivate,
    injectedSecrets: [...found.secrets],
    basicLogins: [...found.logins],
    boundVaultBindings: [...found.bindings.values()]
  }
}

async function stdioParts(
  server: Extract<BotToolServer, { command: string }>,
  ask: VaultRefAsker,
  found: FoundVaultRefs
): Promise<Pick<ResolvedDirectMcpVaultBindings, 'stdioEnv' | 'stdioArgs' | 'vaultInjectedEnvKeys'>> {
  assertEnvNames(server)
  const stdioEnv: Record<string, string> = {}
  for (const [key, text] of Object.entries(server.env ?? {})) {
    stdioEnv[key] = await filled(text, ask, found)
  }
  const stdioArgs: string[] = []
  for (const text of server.args) {
    stdioArgs.push(await filled(text, ask, found))
  }
  const vaultInjectedEnvKeys = Object.entries(server.env ?? {}).flatMap(([key, text]) =>
    hasVaultRefToken(text) ? [key] : []
  )
  return { stdioEnv, stdioArgs, vaultInjectedEnvKeys }
}

async function httpParts(
  server: Extract<BotToolServer, { url: string }>,
  ask: VaultRefAsker,
  found: FoundVaultRefs
): Promise<Pick<ResolvedDirectMcpVaultBindings, 'httpHeaders' | 'httpUrl' | 'vaultInjectedEnvKeys'>> {
  const httpHeaders: Record<string, string> = {}
  for (const [key, text] of Object.entries(server.headers ?? {})) {
    if (!isValidVaultAuthHeaderName(key)) {
      throw new Error(`MCP server "${server.name}" uses forbidden HTTP header "${key}".`)
    }
    const value = await filled(text, ask, found)
    if (/[\r\n\0]/.test(value)) {
      throw new Error(`MCP server "${server.name}" header "${key}" contains forbidden control characters.`)
    }
    httpHeaders[key] = value
    if (!hasVaultRefToken(text) && value.trim().length >= 6) {
      found.secrets.add(value.trim())
    }
  }
  const httpUrl = await filled(server.url, ask, found, (secret) => {
    const written = inAddress(secret)
    found.secrets.add(written)
    return written
  })
  return { httpHeaders, httpUrl: new URL(httpUrl).toString(), vaultInjectedEnvKeys: [] }
}
