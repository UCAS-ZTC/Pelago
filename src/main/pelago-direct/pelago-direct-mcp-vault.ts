// Per-session `${vault:<alias>}` resolver strictly for owner-configured Host MCP servers (P3-2).
import type { BotToolServer } from '../../shared/bot-tools'
import {
  hasVaultRefToken,
  isValidVaultAuthHeaderName,
  matchesVaultAllowedHost,
  parseVaultRefTokens
} from '../../shared/ztc-bots/pelago-credential-vault-proxy'
import { readBotToolCredential } from '../bots/bot-tool-credentials'
import {
  getHostPelagoCredentialVaultStore,
  getPelagoVaultRevision,
  type PelagoCredentialVaultStore,
  type VaultProxyCallerScope
} from '../bots/pelago-vault/pelago-credential-vault-store'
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

const emptyBindings = (vaultRevision: number, vaultScopeKey: string): ResolvedDirectMcpVaultBindings => ({
  hasVaultRefs: false,
  vaultInjectedEnvKeys: [],
  allowPrivateNetwork: false,
  injectedSecrets: [],
  basicLogins: [],
  boundVaultBindings: [],
  vaultRevision,
  vaultScopeKey
})

type TokenResolveBag = {
  boundEntries: Map<string, string>
  boundBindings: Map<string, BoundMcpVaultEntry>
  injectedSecrets: Set<string>
  basicLogins: Set<string>
  allEntriesAllowPrivate: boolean
  resolvedAny: boolean
}

async function resolveValueTokens(input: {
  template: string
  callerScope: VaultProxyCallerScope
  vaultStore: PelagoCredentialVaultStore
  serverName: string
  targetUrl?: URL
  bag: TokenResolveBag
}): Promise<string> {
  const tokens = parseVaultRefTokens(input.template)
  if (tokens.length === 0) {
    return input.template
  }
  let result = ''
  let cursor = 0
  for (const tok of tokens) {
    const idx = input.template.indexOf(tok.raw, cursor)
    if (idx === -1) {
      continue
    }
    result += input.template.slice(cursor, idx)
    cursor = idx + tok.raw.length
    const resolved = await input.vaultStore.resolveAuthorizedSecretForProxy({
      entryRef: tok.entryRef,
      scope: input.callerScope,
      slot: tok.slot,
      requireProxyEnabled: true
    })
    if (!resolved.ok) {
      if (resolved.entryId && resolved.entryLabel) {
        await input.vaultStore
          .recordProxyAudit(
            'proxy_denied',
            resolved.entryId,
            resolved.entryLabel,
            `bot=${input.callerScope.botId ?? 'owner'} mcp=${input.serverName} reason=${resolved.code}`
          )
          .catch(() => undefined)
      }
      throw new Error(
        `MCP server "${input.serverName}" cannot inject vault credential "${tok.entryRef}": ${resolved.reason}`
      )
    }
    if (input.targetUrl) {
      const hosts = resolved.entry.proxy?.allowedHosts ?? []
      const hostOk =
        hosts.length > 0 &&
        matchesVaultAllowedHost(input.targetUrl, hosts, resolved.entry.proxy?.allowPrivateNetwork === true)
      if (!hostOk) {
        await input.vaultStore
          .recordProxyAudit(
            'proxy_denied',
            resolved.entry.id,
            resolved.entry.label,
            `bot=${input.callerScope.botId ?? 'owner'} mcp=${input.serverName} host=${input.targetUrl.host} reason=host_not_allowed`
          )
          .catch(() => undefined)
        throw new Error(
          `MCP server "${input.serverName}" URL host "${input.targetUrl.host}" is not allowed by vault credential "${resolved.entry.label}".`
        )
      }
    }
    // Logical AND across all bound vault entries so combining a private entry with a public-only entry stays public-only.
    input.bag.allEntriesAllowPrivate =
      input.bag.allEntriesAllowPrivate && resolved.entry.proxy?.allowPrivateNetwork === true
    input.bag.resolvedAny = true
    input.bag.boundEntries.set(resolved.entry.id, resolved.entry.label)
    input.bag.boundBindings.set(`${resolved.entry.id}:${tok.slot}`, {
      entryId: resolved.entry.id,
      slot: tok.slot
    })
    if (tok.slot !== 'loginIdentifier') {
      input.bag.injectedSecrets.add(resolved.secretValue)
    }
    if (resolved.loginIdentifier) {
      input.bag.basicLogins.add(resolved.loginIdentifier)
    }
    for (const sec of resolved.allEntrySecrets) {
      input.bag.injectedSecrets.add(sec)
    }
    result += resolved.secretValue
  }
  result += input.template.slice(cursor)
  return result
}

/** Resolves `${vault:<alias>}` placeholders strictly for owner-configured Host MCP servers (`scope === 'host'`). */
export async function resolveDirectMcpVaultBindings(input: {
  server: BotToolServer
  scope: 'host' | 'bot'
  hostFolder: string
  botFolder?: string
  callerScope: VaultProxyCallerScope
  vaultStore?: PelagoCredentialVaultStore
}): Promise<ResolvedDirectMcpVaultBindings> {
  const vaultRevision = getPelagoVaultRevision()
  const vaultScopeKey = serializeVaultCallerScopeKey(input.callerScope)
  const vaultStore = input.vaultStore ?? getHostPelagoCredentialVaultStore()
  const { server } = input

  if (!('url' in server)) {
    const entries = Object.entries(server.env ?? {})
    if (!entries.some(([, val]) => hasVaultRefToken(val))) {
      return emptyBindings(vaultRevision, vaultScopeKey)
    }
    if (input.scope !== 'host') {
      throw new Error(
        `MCP server "${server.name}" cannot use \${vault:...} in bot-private tools; configure it in Settings -> MCP Servers.`
      )
    }
    const bag: TokenResolveBag = {
      boundEntries: new Map(), boundBindings: new Map(), injectedSecrets: new Set(),
      basicLogins: new Set(), allEntriesAllowPrivate: true, resolvedAny: false
    }
    const vaultInjectedEnvKeys: string[] = []
    const stdioEnv: Record<string, string> = {}
    const seenUpper = new Set<string>()
    for (const [key, val] of entries) {
      if (isForbiddenVaultInjectionEnvKey(key)) {
        throw new Error(
          `MCP server "${server.name}" uses protected runtime env variable "${key}" alongside vault injection.`
        )
      }
      const upper = key.trim().toUpperCase()
      if (seenUpper.has(upper)) {
        throw new Error(`MCP server "${server.name}" defines duplicate env variable "${key}".`)
      }
      seenUpper.add(upper)
      if (!hasVaultRefToken(val)) {
        stdioEnv[key] = val
        continue
      }
      stdioEnv[key] = await resolveValueTokens({
        template: val, callerScope: input.callerScope, vaultStore, serverName: server.name, bag
      })
      vaultInjectedEnvKeys.push(key)
    }
    for (const [entryId, entryLabel] of bag.boundEntries) {
      await vaultStore
        .recordProxyAudit(
          'mcp_injected', entryId, entryLabel,
          `bot=${input.callerScope.botId ?? 'owner'} mcp=${server.name} transport=stdio`
        )
        .catch(() => undefined)
    }
    return {
      hasVaultRefs: true,
      stdioEnv,
      vaultInjectedEnvKeys,
      allowPrivateNetwork: false,
      injectedSecrets: [...bag.injectedSecrets],
      basicLogins: [...bag.basicLogins],
      boundVaultBindings: [...bag.boundBindings.values()],
      vaultRevision,
      vaultScopeKey
    }
  }

  const credFolder = input.scope === 'bot' ? input.botFolder : input.hostFolder
  const storedCred =
    server.credential && credFolder ? readBotToolCredential(credFolder, server.credential) : null
  const rawHeaders = storedCred?.headers ?? server.headers
  const headerEntries = Object.entries(rawHeaders ?? {})
  if (!headerEntries.some(([, val]) => hasVaultRefToken(val))) {
    return emptyBindings(vaultRevision, vaultScopeKey)
  }
  if (input.scope !== 'host') {
    throw new Error(
      `MCP server "${server.name}" cannot use \${vault:...} in bot-private tools; configure it in Settings -> MCP Servers.`
    )
  }
  if (storedCred && storedCred.url !== server.url) {
    throw new Error(`MCP server "${server.name}" stored credential URL no longer matches server URL.`)
  }
  const parsedUrl = new URL(server.url)
  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    throw new Error(`Unsupported MCP URL protocol "${parsedUrl.protocol}".`)
  }
  if (parsedUrl.username || parsedUrl.password) {
    throw new Error('MCP URL cannot embed credentials.')
  }
  const bag: TokenResolveBag = {
    boundEntries: new Map(), boundBindings: new Map(), injectedSecrets: new Set(),
    basicLogins: new Set(), allEntriesAllowPrivate: true, resolvedAny: false
  }
  const httpHeaders: Record<string, string> = {}
  for (const [key, val] of headerEntries) {
    if (!isValidVaultAuthHeaderName(key)) {
      throw new Error(`MCP server "${server.name}" uses forbidden HTTP header "${key}".`)
    }
    const resolvedVal = hasVaultRefToken(val)
      ? await resolveValueTokens({
          template: val, callerScope: input.callerScope, vaultStore,
          serverName: server.name, targetUrl: parsedUrl, bag
        })
      : val
    if (/[\r\n\0]/.test(resolvedVal)) {
      throw new Error(`MCP server "${server.name}" header "${key}" contains forbidden control characters.`)
    }
    httpHeaders[key] = resolvedVal
    if (!hasVaultRefToken(val) && resolvedVal.trim().length >= 6) {
      bag.injectedSecrets.add(resolvedVal.trim())
    }
  }
  for (const [entryId, entryLabel] of bag.boundEntries) {
    await vaultStore
      .recordProxyAudit(
        'mcp_injected', entryId, entryLabel,
        `bot=${input.callerScope.botId ?? 'owner'} mcp=${server.name} transport=http host=${parsedUrl.host}`
      )
      .catch(() => undefined)
  }
  return {
    hasVaultRefs: true,
    vaultInjectedEnvKeys: [],
    httpHeaders,
    httpUrl: parsedUrl.toString(),
    allowPrivateNetwork: bag.resolvedAny && bag.allEntriesAllowPrivate,
    injectedSecrets: [...bag.injectedSecrets],
    basicLogins: [...bag.basicLogins],
    boundVaultBindings: [...bag.boundBindings.values()],
    vaultRevision,
    vaultScopeKey
  }
}
