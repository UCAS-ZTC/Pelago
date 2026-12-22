// Built-in `vault_list_credentials` & `vault_http_request` tool executors with live ACL & zero-plaintext scrubbing (P3-2).
import { formatVaultRef } from '../../shared/ztc-bots/pelago-credential-vault-proxy'
import {
  getHostPelagoCredentialVaultStore,
  type PelagoCredentialVaultStore
} from '../bots/pelago-vault/pelago-credential-vault-store'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'
import type { DirectToolExecutionOutput, DirectToolRunContext } from './pelago-direct-tool-runner'
import { normalizeVaultHttpMethod } from './pelago-direct-vault-governance'
import {
  guardedVaultHttpRequest,
  type GuardedVaultHttpInput
} from './pelago-direct-vault-http-client'
import {
  collectInternalControlLoopbackPorts,
  resolveVaultCallerScope
} from './pelago-direct-vault-precheck'
import { scrubVaultProxyText } from './pelago-direct-vault-scrubber'

export {
  precheckAndAuditVaultProxy,
  precheckVaultProxyAccess,
  type VaultProxyPrecheckSuccess
} from './pelago-direct-vault-precheck'

function parseHeaderMapArg(raw: unknown): Record<string, string> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return undefined
  }
  const out: Record<string, string> = {}
  let count = 0
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v !== 'string') {
      continue
    }
    out[k] = v
    count += 1
    if (count >= 24) {
      break
    }
  }
  return count > 0 ? out : undefined
}

/** Lists non-secret metadata for vault credentials authorized for the live caller bot/department. */
export async function execDirectVaultListCredentials(
  ctx: DirectToolRunContext,
  secrets: readonly string[],
  vaultStore: PelagoCredentialVaultStore = getHostPelagoCredentialVaultStore()
): Promise<DirectToolExecutionOutput> {
  const scope = await resolveVaultCallerScope(ctx)
  const items = await vaultStore.listAuthorizedMetadataForScope(scope)
  if (items.length === 0) {
    return {
      text: 'No local Credential Archive entries are currently authorized for this employee/department.',
      isError: false
    }
  }
  const payload = items.map((item) => {
    const defaultSlot = item.proxy?.secretSlot === 'secondarySecret' ? 'secondary' : 'secret'
    return {
      id: item.id,
      alias: item.alias ?? null,
      mcpRef: formatVaultRef(item.alias ?? item.id, defaultSlot),
      label: item.label,
      serviceName: item.serviceName,
      loginIdentifier: item.loginIdentifier,
      url: item.url,
      proxyEnabled: item.proxy?.enabled === true,
      allowedHosts: item.proxy?.allowedHosts ?? [],
      authScheme: item.proxy?.authScheme ?? null,
      allowWriteMethods: item.proxy?.allowWriteMethods === true
    }
  })
  return {
    text: scrubDirectToolText(JSON.stringify({ credentials: payload }, null, 2), secrets),
    isError: false,
    untrustedSourceLabel: 'Authorized Credential Archive metadata'
  }
}

/** Executes a host-injected, zero-plaintext authenticated HTTP(S) call via local Credential Vault. */
export async function execDirectVaultHttpRequest(
  args: Record<string, unknown>,
  ctx: DirectToolRunContext,
  secrets: readonly string[],
  options: {
    vaultStore?: PelagoCredentialVaultStore
    transportOptions?: Pick<GuardedVaultHttpInput, 'customTransport' | 'resolveDns' | 'timeoutMs'>
  } = {}
): Promise<DirectToolExecutionOutput> {
  const store = options.vaultStore ?? getHostPelagoCredentialVaultStore()
  const ref = typeof args.credential_ref === 'string' ? args.credential_ref.trim() : ''
  const rawUrl = typeof args.url === 'string' ? args.url.trim() : ''
  const method = normalizeVaultHttpMethod(args.method)
  if (!ref || !rawUrl || !method) {
    return {
      text: 'vault_http_request requires valid "credential_ref", "url", and "method".',
      isError: true
    }
  }
  const scope = await resolveVaultCallerScope(ctx)
  const resolved = await store.resolveAuthorizedSecretForProxy({
    entryRef: ref,
    scope,
    requireProxyEnabled: true
  })
  if (!resolved.ok) {
    if (resolved.entryId && resolved.entryLabel) {
      await store
        .recordProxyAudit(
          'proxy_denied',
          resolved.entryId,
          resolved.entryLabel,
          `bot=${scope.botId ?? 'owner'} reason=${resolved.code}`
        )
        .catch(() => undefined)
    }
    return {
      text: scrubDirectToolText(resolved.reason, secrets),
      isError: true,
      vaultAuditMeta: {
        vaultEntryId: resolved.entryId ?? ref,
        vaultEntryLabel: resolved.entryLabel ?? ref,
        httpMethod: method
      }
    }
  }
  const proxy = resolved.entry.proxy!
  if (method !== 'GET' && method !== 'HEAD' && !proxy.allowWriteMethods) {
    await store
      .recordProxyAudit(
        'proxy_denied',
        resolved.entry.id,
        resolved.entry.label,
        `bot=${scope.botId ?? 'owner'} method=${method} reason=read_only`
      )
      .catch(() => undefined)
    return {
      text: `Credential "${resolved.entry.label}" only allows read-only GET/HEAD requests; ${method} is blocked.`,
      isError: true,
      vaultAuditMeta: {
        vaultEntryId: resolved.entry.id,
        vaultEntryLabel: resolved.entry.label,
        httpMethod: method
      }
    }
  }

  const maxChars =
    typeof args.max_chars === 'number' && Number.isFinite(args.max_chars)
      ? Math.max(500, Math.min(24_000, Math.floor(args.max_chars)))
      : 12_000
  const callerHeaders = parseHeaderMapArg(args.headers)
  const bodyText = typeof args.body === 'string' ? args.body : undefined

  try {
    const res = await guardedVaultHttpRequest({
      rawUrl,
      method,
      callerHeaders,
      bodyText,
      proxy,
      secretValue: resolved.secretValue,
      loginIdentifier: resolved.loginIdentifier,
      allEntrySecrets: resolved.allEntrySecrets,
      baseVaultSecrets: secrets,
      forbiddenLoopbackPorts: collectInternalControlLoopbackPorts(),
      signal: ctx.signal,
      timeoutMs: options.transportOptions?.timeoutMs,
      resolveDns: options.transportOptions?.resolveDns,
      customTransport: options.transportOptions?.customTransport
    })
    await store
      .recordProxyAudit(
        'proxy_used',
        resolved.entry.id,
        resolved.entry.label,
        `bot=${scope.botId ?? 'owner'} method=${method} host=${res.host} status=${res.status}`
      )
      .catch(() => undefined)

    const bodyOut =
      res.bodyText.length > maxChars
        ? `${res.bodyText.slice(0, maxChars).trimEnd()}\n\n[truncated]`
        : res.bodyText
    const lines = [
      `Vault Proxy (${resolved.entry.label}) ${method} ${res.finalUrl}`,
      `Status: HTTP ${res.status}${res.contentType ? ` | Content-Type: ${res.contentType}` : ''}`,
      '',
      bodyOut || '(empty response body)'
    ]
    const safeOut = scrubVaultProxyText(
      lines.join('\n'),
      [resolved.secretValue, ...resolved.allEntrySecrets],
      resolved.loginIdentifier || null,
      secrets
    )
    return {
      text: safeOut,
      isError: res.status >= 400,
      untrustedSourceLabel: `Authenticated API response from ${res.host}`,
      vaultAuditMeta: {
        vaultEntryId: resolved.entry.id,
        vaultEntryLabel: resolved.entry.label,
        httpMethod: method,
        targetHost: res.host,
        statusCode: res.status
      }
    }
  } catch (err) {
    const rawErr = err instanceof Error ? err.message : String(err)
    const safeErr = scrubVaultProxyText(
      rawErr,
      [resolved.secretValue, ...resolved.allEntrySecrets],
      resolved.loginIdentifier || null,
      secrets
    )
    await store
      .recordProxyAudit(
        'proxy_denied',
        resolved.entry.id,
        resolved.entry.label,
        `bot=${scope.botId ?? 'owner'} method=${method} reason=blocked_or_failed`
      )
      .catch(() => undefined)
    return {
      text: `vault_http_request failed: ${safeErr.slice(0, 400)}`,
      isError: true,
      vaultAuditMeta: {
        vaultEntryId: resolved.entry.id,
        vaultEntryLabel: resolved.entry.label,
        httpMethod: method
      }
    }
  }
}
