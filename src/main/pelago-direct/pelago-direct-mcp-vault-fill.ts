// Fetches the saved key behind each `${vault:<id>}` in one text, after checking who asks and where it goes.
import {
  isPrivateOrLoopbackHostname,
  matchesVaultAllowedHost,
  parseVaultRefTokens
} from '../../shared/ztc-bots/pelago-credential-vault-proxy'
import type { PelagoCredentialVaultSummary } from '../../shared/ztc-bots/pelago-credential-vault-schema'
import type {
  PelagoCredentialVaultStore,
  VaultProxyCallerScope
} from '../bots/pelago-vault/pelago-credential-vault-store'
import { SavedKeyError } from '../bots/pelago-company-tools/pelago-saved-key-error'
import type { BoundMcpVaultEntry } from './pelago-direct-mcp-vault-scope'

export type VaultRefAsker = {
  serverName: string
  serverId: string | null
  callerScope: VaultProxyCallerScope
  vaultStore: PelagoCredentialVaultStore
  /** The address the secret goes to; null for a program on this computer. */
  target: URL | null
}

export type FoundVaultRefs = {
  labels: Map<string, string>
  bindings: Map<string, BoundMcpVaultEntry>
  secrets: Set<string>
  logins: Set<string>
  allAllowPrivate: boolean
}

export const nothingFound = (): FoundVaultRefs => ({
  labels: new Map(),
  bindings: new Map(),
  secrets: new Set(),
  logins: new Set(),
  allAllowPrivate: true
})

const denied = (ask: VaultRefAsker, entry: { id: string; label: string }, reason: string): Promise<void> =>
  ask.vaultStore
    .recordProxyAudit(
      'proxy_denied',
      entry.id,
      entry.label,
      `bot=${ask.callerScope.botId ?? 'owner'} mcp=${ask.serverName} ${reason}`
    )
    .catch(() => undefined)

/** Whether the owner bound this key to the place it is about to go. */
function mayGoTo(entry: PelagoCredentialVaultSummary, target: URL | null): boolean {
  if (entry.toolServer) {
    return entry.toolServer.host === (target?.host.toLowerCase() ?? null)
  }
  return (
    target === null ||
    matchesVaultAllowedHost(target, entry.proxy?.allowedHosts ?? [], entry.proxy?.allowPrivateNetwork === true)
  )
}

async function secretFor(
  token: ReturnType<typeof parseVaultRefTokens>[number],
  ask: VaultRefAsker,
  found: FoundVaultRefs
): Promise<string> {
  const resolved = await ask.vaultStore.resolveAuthorizedSecretForProxy({
    entryRef: token.entryRef,
    scope: ask.callerScope,
    slot: token.slot,
    requireProxyEnabled: true,
    toolServerId: ask.serverId
  })
  if (!resolved.ok) {
    if (resolved.entryId && resolved.entryLabel) {
      await denied(ask, { id: resolved.entryId, label: resolved.entryLabel }, `reason=${resolved.code}`)
    }
    throw new SavedKeyError(
      `MCP server "${ask.serverName}" cannot inject vault credential "${token.entryRef}": ${resolved.reason}`,
      resolved.code
    )
  }
  const { entry } = resolved
  if (!mayGoTo(entry, ask.target)) {
    await denied(ask, entry, `host=${ask.target?.host ?? 'local'} reason=host_not_allowed`)
    throw new Error(
      ask.target
        ? `MCP server "${ask.serverName}" URL host "${ask.target.host}" is not allowed by vault credential "${entry.label}".`
        : `MCP server "${ask.serverName}" may not hand vault credential "${entry.label}" to a program.`
    )
  }
  // Combining a private entry with a public one stays public.
  found.allAllowPrivate &&= entry.toolServer
    ? ask.target !== null && isPrivateOrLoopbackHostname(ask.target.hostname)
    : entry.proxy?.allowPrivateNetwork === true
  found.labels.set(entry.id, entry.label)
  found.bindings.set(`${entry.id}:${token.slot}`, {
    entryId: entry.id,
    slot: token.slot,
    ...(entry.toolServer ? { toolServerId: ask.serverId } : {})
  })
  if (token.slot !== 'loginIdentifier') {
    found.secrets.add(resolved.secretValue)
  }
  if (resolved.loginIdentifier) {
    found.logins.add(resolved.loginIdentifier)
  }
  for (const secret of resolved.allEntrySecrets) {
    found.secrets.add(secret)
  }
  return resolved.secretValue
}

/** The text with every saved key in its place. */
export async function filled(
  template: string,
  ask: VaultRefAsker,
  found: FoundVaultRefs,
  written: (secret: string) => string = (secret) => secret
): Promise<string> {
  let result = ''
  let cursor = 0
  for (const token of parseVaultRefTokens(template)) {
    const index = template.indexOf(token.raw, cursor)
    result += template.slice(cursor, index) + written(await secretFor(token, ask, found))
    cursor = index + token.raw.length
  }
  return result + template.slice(cursor)
}

/** As it may stand in a path or a query; what a vendor's address had encoded already stays so. */
export const inAddress = (secret: string): string =>
  secret.replace(/%[0-9A-Fa-f]{2}|[^A-Za-z0-9\-._~=]/g, (part) =>
    part.length === 3 && part.startsWith('%') ? part : encodeURIComponent(part)
  )
