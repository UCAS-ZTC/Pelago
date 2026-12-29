// Built-in `vault_list_credentials` & `vault_http_request` tool executors with live ACL, OAuth2, multipart & binary I/O (P3-2 & R2-1).
import { formatVaultRef, isOAuth2VaultAuthScheme } from '../../shared/ztc-bots/pelago-credential-vault-proxy'
import {
  getHostPelagoCredentialVaultStore,
  type PelagoCredentialVaultStore
} from '../bots/pelago-vault/pelago-credential-vault-store'
import { toolServersFor, toolStatesFor } from '../bots/pelago-company-tools/pelago-company-tool-for-employee'
import { noteServiceAnswer, noteServiceError } from '../bots/pelago-company-tools/pelago-company-tool-use'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'
import type { DirectToolExecutionOutput, DirectToolRunContext } from './pelago-direct-tool-runner'
import { saveVaultBinaryResponseToDeliverable } from './pelago-direct-vault-download'
import { classifyReadOnlyGraphqlRequest } from './pelago-direct-vault-graphql'
import { serverForList } from './pelago-direct-server-executor'
import { normalizeVaultHttpMethod } from './pelago-direct-vault-governance'
import { guardedVaultHttpRequest, type GuardedVaultHttpInput } from './pelago-direct-vault-http-client'
import { collectInternalControlLoopbackPorts, resolveVaultCallerScope } from './pelago-direct-vault-precheck'
import { scrubVaultProxyText } from './pelago-direct-vault-scrubber'
import { isServiceMainCall } from './pelago-direct-vault-standing'
import { parseVaultMultipartArgs, prepareVaultMultipartBody } from './pelago-direct-vault-upload'

export {
  precheckAndAuditVaultProxy,
  precheckVaultProxyAccess,
  type VaultProxyPrecheckSuccess
} from './pelago-direct-vault-precheck'

function parseHeaderMapArg(raw: unknown): Record<string, string> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) { return undefined }
  const out: Record<string, string> = {}
  let count = 0
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v !== 'string') { continue }
    out[k] = v
    count += 1
    if (count >= 24) { break }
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
  const [authorized, toolServers] = await Promise.all([
    vaultStore.listAuthorizedMetadataForScope(scope),
    scope.botId ? toolServersFor(scope.botId).catch(() => []) : []
  ])
  // The key of a tool server is nothing to call by itself; the server stands below with its tools.
  const items = authorized.filter((item) => !item.isToolServerKey)
  if (items.length === 0 && toolServers.length === 0) {
    return { text: 'No local Credential Archive entries are currently authorized for this employee/department.', isError: false }
  }
  const states = await toolStatesFor(items.map(({ id, computer }) => ({ kind: computer ? 'computer' : 'web_service', id })))
  const payload = items.map((item, index) => {
    const server = serverForList(item)
    if (server) {
      return { ...server, ...states[index] }
    }
    const proxyEnabled = item.proxy?.enabled === true
    const defaultSlot =
      item.proxy?.authScheme === 'oauth2_refresh_token' || item.proxy?.secretSlot === 'secondarySecret'
        ? 'secondary'
        : 'secret'
    return {
      id: item.id, alias: item.alias ?? null,
      mcpRef: proxyEnabled ? formatVaultRef(item.alias ?? item.id, defaultSlot) : null,
      label: item.label, serviceName: item.serviceName, loginIdentifier: item.loginIdentifier, url: item.url,
      proxyEnabled, allowedHosts: item.proxy?.allowedHosts ?? [],
      authScheme: item.proxy?.authScheme ?? null, allowWriteMethods: item.proxy?.allowWriteMethods === true,
      allowReadOnlyGraphql: item.proxy?.allowReadOnlyGraphql === true,
      ...(item.proxy?.mainCall ? { callMethod: item.proxy.mainCall.method, callAddress: item.proxy.mainCall.address } : {}),
      ...(item.standingCalls?.length ? { runsWithoutAsking: item.standingCalls.map((call) => `${call.method} ${call.address}`) } : {}),
      ...(proxyEnabled ? states[index] : {}),
      ...(item.howToUse ? { howToUse: item.howToUse } : {}),
      oauth2Enabled: item.proxy ? isOAuth2VaultAuthScheme(item.proxy.authScheme) : false
    }
  })
  return {
    text: scrubDirectToolText(JSON.stringify({ credentials: payload, ...(toolServers.length > 0 ? { toolServers } : {}) }, null, 2), secrets),
    isError: false,
    untrustedSourceLabel: 'Saved services and servers you may use; "howToUse" is what your owner wrote about each'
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
    return { text: 'vault_http_request requires valid "credential_ref", "url", and "method".', isError: true }
  }
  const scope = await resolveVaultCallerScope(ctx)
  const resolved = await store.resolveAuthorizedSecretForProxy({ entryRef: ref, scope, requireProxyEnabled: true })
  if (!resolved.ok) {
    if (resolved.entryId && resolved.entryLabel) {
      await store.recordProxyAudit('proxy_denied', resolved.entryId, resolved.entryLabel, `bot=${scope.botId ?? 'owner'} reason=${resolved.code}`).catch(() => undefined)
    }
    return {
      text: scrubDirectToolText(resolved.reason, secrets), isError: true,
      vaultAuditMeta: { vaultEntryId: resolved.entryId ?? ref, vaultEntryLabel: resolved.entryLabel ?? ref, httpMethod: method }
    }
  }
  const { entry } = resolved
  const proxy = entry.proxy!
  const callerHeaders = parseHeaderMapArg(args.headers)
  const bodyText = typeof args.body === 'string' ? args.body : undefined
  const saveResponseTo = typeof args.save_response_to === 'string' && args.save_response_to.trim() ? args.save_response_to.trim() : undefined
  const entrySecrets = [resolved.secretValue, ...(resolved.secondarySecret ? [resolved.secondarySecret] : []), ...resolved.allEntrySecrets].filter(Boolean)
  // Without an answer of the owner it ran because it only reads, or because the mode asks nobody.
  const basis = ctx.pinnedVaultApproval?.basis ?? (method === 'GET' || method === 'HEAD' ? 'read' : 'mode')
  const errMeta = { vaultEntryId: entry.id, vaultEntryLabel: entry.label, httpMethod: method, basis }

  let hasMultipart = false
  try { hasMultipart = parseVaultMultipartArgs(args).hasMultipart } catch (err) {
    return { text: `vault_http_request failed: ${err instanceof Error ? err.message : 'Invalid multipart args.'}`, isError: true, vaultAuditMeta: errMeta }
  }
  if (hasMultipart && bodyText && bodyText.length > 0) {
    return { text: 'vault_http_request cannot combine "body" with "multipart_fields" or "upload_files".', isError: true, vaultAuditMeta: errMeta }
  }

  const gql = classifyReadOnlyGraphqlRequest({ rawUrl, method, bodyText, headers: callerHeaders, hasMultipart })
  const allowedReadOnlyGraphql =
    method === 'POST' && !hasMultipart && proxy.allowReadOnlyGraphql === true && gql.isReadOnlyQuery
  if (method !== 'GET' && method !== 'HEAD' && !proxy.allowWriteMethods && !allowedReadOnlyGraphql && !isServiceMainCall(proxy, { method, rawUrl, bodyText, hasMultipart })) {
    await store.recordProxyAudit('proxy_denied', entry.id, entry.label, `bot=${scope.botId ?? 'owner'} method=${method} reason=read_only`).catch(() => undefined)
    return { text: `Credential "${entry.label}" only allows read-only GET/HEAD requests; ${method} is blocked.`, isError: true, vaultAuditMeta: errMeta }
  }
  const pinned = ctx.pinnedVaultApproval
  if (pinned && (pinned.entryId !== entry.id || pinned.entryUpdatedAt !== entry.updatedAt)) {
    await store.recordProxyAudit('proxy_denied', entry.id, entry.label, `bot=${scope.botId ?? 'owner'} method=${method} reason=stale_approval`).catch(() => undefined)
    return { text: 'Vault credential changed after approval; refusing stale vault_http_request.', isError: true, vaultAuditMeta: errMeta }
  }

  const maxChars = typeof args.max_chars === 'number' && Number.isFinite(args.max_chars)
    ? Math.max(500, Math.min(24_000, Math.floor(args.max_chars)))
    : 12_000

  let allLiveSecrets = [...entrySecrets]
  try {
    const multipart = hasMultipart
      ? (pinned?.preparedMultipart ??
        (await prepareVaultMultipartBody({
          args, ctx, allSecrets: [...secrets, ...entrySecrets], basicLogin: resolved.loginIdentifier || null
        })))
      : null
    const effectiveBodyText = multipart
      ? undefined
      : allowedReadOnlyGraphql && gql.canonicalBody
        ? gql.canonicalBody
        : bodyText
    const res = await guardedVaultHttpRequest({
      entryId: entry.id, entryUpdatedAt: entry.updatedAt, rawUrl, method, callerHeaders,
      bodyText: effectiveBodyText,
      rawBodyBytes: multipart?.bodyBytes, rawBodyContentType: multipart?.contentType,
      isMultipart: Boolean(multipart), isReadOnlyGraphqlPost: allowedReadOnlyGraphql, proxy,
      secretValue: resolved.secretValue, secondarySecret: resolved.secondarySecret,
      loginIdentifier: resolved.loginIdentifier, allEntrySecrets: resolved.allEntrySecrets,
      baseVaultSecrets: secrets, forbiddenLoopbackPorts: collectInternalControlLoopbackPorts(),
      allowBinaryDownload: true, expectFileDownload: Boolean(saveResponseTo),
      onPersistRotatedRefreshToken: (tok, prev) =>
        store.persistRotatedRefreshToken
          ? store.persistRotatedRefreshToken(entry.id, entry.updatedAt, tok, prev)
          : Promise.resolve(false),
      signal: ctx.signal,
      timeoutMs: options.transportOptions?.timeoutMs, resolveDns: options.transportOptions?.resolveDns,
      customTransport: options.transportOptions?.customTransport
    })
    noteServiceAnswer(entry.id, res.status, scope.botId)
    allLiveSecrets = [...entrySecrets, ...res.extraScrubSecrets]
    const scrub = (text: string) => scrubVaultProxyText(text, allLiveSecrets, resolved.loginIdentifier || null, secrets)
    const auditMeta = { ...errMeta, targetHost: res.host, statusCode: res.status }
    const redirSuffix = res.redirectCount > 0 ? ` | Redirects: ${res.redirectCount}` : ''

    if (res.status >= 200 && res.status < 300 && (res.isBinary || saveResponseTo)) {
      const saveBytes = res.binaryBytes ?? new Uint8Array(Buffer.from(res.bodyText, 'utf8'))
      const saved = await saveVaultBinaryResponseToDeliverable({
        bytes: saveBytes, contentType: res.contentType, contentDisposition: res.contentDisposition,
        finalUrl: res.finalUrl, saveResponseTo, ctx,
        injectedSecrets: allLiveSecrets, basicLogin: resolved.loginIdentifier || null, baseSecrets: secrets
      })
      const encodedName = encodeURIComponent(saved.fileName)
      await store.recordProxyAudit('proxy_used', entry.id, entry.label, `bot=${scope.botId ?? 'owner'} method=${method} host=${res.host} status=${res.status} basis=${basis} download=${encodedName}`).catch(() => undefined)
      const lines = [
        `Vault Proxy (${entry.label}) ${method} ${res.finalUrl}`,
        `Status: HTTP ${res.status} | Content-Type: ${saved.contentType}${redirSuffix}`,
        `Saved Deliverable: ${saved.savedPath}`,
        `Display Path: ${saved.displayPath}`,
        `Filename: ${saved.fileName} | Size: ${saved.byteLength} bytes | SHA-256: ${saved.sha256}`
      ]
      return { text: scrub(lines.join('\n')), isError: false, untrustedSourceLabel: `Authenticated API file download from ${res.host}`, vaultAuditMeta: auditMeta }
    }

    await store.recordProxyAudit('proxy_used', entry.id, entry.label, `bot=${scope.botId ?? 'owner'} method=${method} host=${res.host} status=${res.status} basis=${basis}`).catch(() => undefined)
    const bodyOut = res.bodyText.length > maxChars ? `${res.bodyText.slice(0, maxChars).trimEnd()}\n\n[truncated]` : res.bodyText
    const uploadNote = multipart && multipart.uploadedFiles.length > 0
      ? `Uploaded: ${multipart.uploadedFiles.map((f) => `${f.fileName} (${f.byteLength} B)`).join(', ')}`
      : ''
    const lines = [
      `Vault Proxy (${entry.label}) ${method} ${res.finalUrl}`,
      `Status: HTTP ${res.status}${res.contentType ? ` | Content-Type: ${res.contentType}` : ''}${redirSuffix}`,
      ...(uploadNote ? [uploadNote] : []),
      '', bodyOut || '(empty response body)'
    ]
    return { text: scrub(lines.join('\n')), isError: res.status >= 400, untrustedSourceLabel: `Authenticated API response from ${res.host}`, vaultAuditMeta: auditMeta }
  } catch (err) {
    const safeErr = scrubVaultProxyText(err instanceof Error ? err.message : String(err), allLiveSecrets, resolved.loginIdentifier || null, secrets)
    if (!ctx.signal?.aborted) { noteServiceError(entry.id, err, safeErr, scope.botId) }
    await store.recordProxyAudit('proxy_denied', entry.id, entry.label, `bot=${scope.botId ?? 'owner'} method=${method} reason=blocked_or_failed basis=${basis}`).catch(() => undefined)
    return { text: `vault_http_request failed: ${safeErr.slice(0, 400)}`, isError: true, vaultAuditMeta: errMeta }
  }
}
