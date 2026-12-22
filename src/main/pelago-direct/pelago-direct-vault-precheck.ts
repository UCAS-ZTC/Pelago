// Pre-execution Vault Proxy ACL, read/write policy, TOCTOU pinning & internal loopback guard (P3-2).
import {
  getRegisteredInternalLoopbackControlPorts,
  registerInternalLoopbackControlPort,
  unregisterInternalLoopbackControlPort
} from './internal-loopback-ports'
import {
  getHostPelagoCredentialVaultStore,
  getPelagoVaultRevision,
  type PelagoCredentialVaultStore,
  type VaultProxyCallerScope
} from '../bots/pelago-vault/pelago-credential-vault-store'
import { botToolRelay } from '../bots/tool-relay/bot-tool-relay'
import type { DirectToolRunContext } from './pelago-direct-tool-runner'
import { normalizeVaultHttpMethod } from './pelago-direct-vault-governance'
import { assertVaultTargetUrlAllowed } from './pelago-direct-vault-http-client'

export { registerInternalLoopbackControlPort, unregisterInternalLoopbackControlPort }

export function collectInternalControlLoopbackPorts(): Set<number> {
  const ports = new Set<number>(getRegisteredInternalLoopbackControlPorts())
  if (botToolRelay.listeningPort > 0) {
    ports.add(botToolRelay.listeningPort)
  }
  for (const envKey of ['ORCA_RPC_PORT', 'PELAGO_RPC_PORT', 'PELAGO_A2A_PORT', 'ORCA_CDP_PORT']) {
    const parsed = Number.parseInt(process.env[envKey] ?? '', 10)
    if (Number.isInteger(parsed) && parsed > 0 && parsed <= 65535) {
      ports.add(parsed)
    }
  }
  return ports
}

export async function resolveVaultCallerScope(
  ctx: DirectToolRunContext
): Promise<VaultProxyCallerScope> {
  if (ctx.resolveCallerVaultScope) {
    return ctx.resolveCallerVaultScope()
  }
  if (ctx.actsForOwner !== true || ctx.isStructuredWorkerSession === true) {
    return { botId: null, departmentIds: [], isLocalDesktopOwner: false }
  }
  return {
    botId: ctx.botId ?? null,
    departmentIds: [],
    isLocalDesktopOwner: !ctx.botId && ctx.actsForOwner === true
  }
}

export type VaultProxyPrecheckSuccess = {
  ok: true
  entryId: string
  entryLabel: string
  entryUpdatedAt: number
  vaultRevision: number
  secretSlot: string
  authScheme: string
  headerName: string | null
  method: NonNullable<ReturnType<typeof normalizeVaultHttpMethod>>
  host: string
}

/** Pre-validates live vault ACL, proxy enablement, method, headerName & host binding BEFORE proposal or execution. */
export async function precheckVaultProxyAccess(input: {
  args: Record<string, unknown>
  ctx: DirectToolRunContext
  baseSecrets: readonly string[]
  vaultStore?: PelagoCredentialVaultStore
}): Promise<
  VaultProxyPrecheckSuccess | { ok: false; reason: string; entryId?: string; entryLabel?: string }
> {
  const ref = typeof input.args.credential_ref === 'string' ? input.args.credential_ref.trim() : ''
  const rawUrl = typeof input.args.url === 'string' ? input.args.url.trim() : ''
  const method = normalizeVaultHttpMethod(input.args.method)
  if (!ref || !rawUrl || !method) {
    return {
      ok: false,
      reason: 'vault_http_request requires valid credential_ref, url, and method.'
    }
  }
  const vaultRevision = getPelagoVaultRevision()
  const store = input.vaultStore ?? getHostPelagoCredentialVaultStore()
  const scope = await resolveVaultCallerScope(input.ctx)
  const resolved = await store.resolveAuthorizedSecretForProxy({
    entryRef: ref,
    scope,
    requireProxyEnabled: true
  })
  if (!resolved.ok) {
    return {
      ok: false,
      reason: resolved.reason,
      entryId: resolved.entryId,
      entryLabel: resolved.entryLabel
    }
  }
  const proxy = resolved.entry.proxy
  if (!proxy?.enabled) {
    return {
      ok: false,
      reason: `Controlled execution proxy is disabled for "${resolved.entry.label}".`,
      entryId: resolved.entry.id,
      entryLabel: resolved.entry.label
    }
  }
  if ((proxy.authScheme === 'header' || proxy.authScheme === 'query') && !proxy.headerName?.trim()) {
    return {
      ok: false,
      reason: `Credential "${resolved.entry.label}" is missing a header/query parameter name for ${proxy.authScheme} injection.`,
      entryId: resolved.entry.id,
      entryLabel: resolved.entry.label
    }
  }
  if (method !== 'GET' && method !== 'HEAD' && !proxy.allowWriteMethods) {
    return {
      ok: false,
      reason: `Credential "${resolved.entry.label}" is read-only (GET/HEAD); write method ${method} is blocked by policy.`,
      entryId: resolved.entry.id,
      entryLabel: resolved.entry.label
    }
  }
  try {
    const parsedUrl = assertVaultTargetUrlAllowed(rawUrl, proxy, {
      baseVaultSecrets: [...input.baseSecrets, resolved.secretValue, ...resolved.allEntrySecrets],
      forbiddenLoopbackPorts: collectInternalControlLoopbackPorts()
    })
    return {
      ok: true,
      entryId: resolved.entry.id,
      entryLabel: resolved.entry.label,
      entryUpdatedAt: resolved.entry.updatedAt,
      vaultRevision,
      secretSlot: proxy.secretSlot,
      authScheme: proxy.authScheme,
      headerName: proxy.headerName,
      method,
      host: parsedUrl.host.toLowerCase()
    }
  } catch (err) {
    return {
      ok: false,
      reason: err instanceof Error ? err.message : 'Blocked target URL for vault credential.',
      entryId: resolved.entry.id,
      entryLabel: resolved.entry.label
    }
  }
}

export async function precheckAndAuditVaultProxy(input: {
  args: Record<string, unknown>
  ctx: DirectToolRunContext
  baseSecrets: readonly string[]
  auditReason: string
  actorBotId?: string
  vaultStore?: PelagoCredentialVaultStore
}): Promise<Awaited<ReturnType<typeof precheckVaultProxyAccess>>> {
  const res = await precheckVaultProxyAccess(input)
  if (!res.ok && res.entryId && res.entryLabel) {
    const store = input.vaultStore ?? getHostPelagoCredentialVaultStore()
    await store
      .recordProxyAudit(
        'proxy_denied',
        res.entryId,
        res.entryLabel,
        `bot=${input.actorBotId ?? 'owner'} reason=${input.auditReason}`
      )
      .catch(() => undefined)
  }
  return res
}
