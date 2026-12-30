// Pre-execution Vault Proxy ACL, GraphQL/upload/download validation, TOCTOU pinning & loopback guard (P3-2 & R2-1).
import { createHash } from 'node:crypto'
import { basename, relative } from 'node:path'
import { isOAuth2VaultAuthScheme } from '../../shared/ztc-bots/pelago-credential-vault-proxy'
import {
  getHostPelagoCredentialVaultStore,
  getPelagoVaultRevision,
  type PelagoCredentialVaultStore,
  type VaultProxyCallerScope
} from '../bots/pelago-vault/pelago-credential-vault-store'
import { botToolRelay } from '../bots/tool-relay/bot-tool-relay'
import { resolveSandboxedWritePath } from './pelago-direct-path-sandbox'
import type { DirectToolRunContext } from './pelago-direct-tool-runner'
import {
  getRegisteredInternalLoopbackControlPorts,
  registerInternalLoopbackControlPort,
  unregisterInternalLoopbackControlPort
} from './internal-loopback-ports'
import { isBlockedVaultFileExtOrName } from './pelago-direct-vault-file-guards'
import { classifyReadOnlyGraphqlRequest } from './pelago-direct-vault-graphql'
import { normalizeVaultHttpMethod } from './pelago-direct-vault-governance'
import { assertVaultTargetUrlAllowed } from './pelago-direct-vault-http-client'
import {
  isServiceMainCall,
  vaultCallStanding,
  type VaultCallStanding
} from './pelago-direct-vault-standing'
import {
  parseVaultMultipartArgs,
  prepareVaultMultipartBody,
  type PreparedVaultMultipartPayload
} from './pelago-direct-vault-upload'

export { registerInternalLoopbackControlPort, unregisterInternalLoopbackControlPort }

export function collectInternalControlLoopbackPorts(): Set<number> {
  const ports = new Set<number>(getRegisteredInternalLoopbackControlPorts())
  if (botToolRelay.listeningPort > 0) { ports.add(botToolRelay.listeningPort) }
  for (const envKey of ['ORCA_RPC_PORT', 'PELAGO_RPC_PORT', 'PELAGO_A2A_PORT', 'ORCA_CDP_PORT']) {
    const parsed = Number.parseInt(process.env[envKey] ?? '', 10)
    if (Number.isInteger(parsed) && parsed > 0 && parsed <= 65535) { ports.add(parsed) }
  }
  return ports
}

export async function resolveVaultCallerScope(ctx: DirectToolRunContext): Promise<VaultProxyCallerScope> {
  if (ctx.resolveCallerVaultScope) {
    const resolved = await ctx.resolveCallerVaultScope()
    return ctx.sessionId && !resolved.sessionId ? { ...resolved, sessionId: ctx.sessionId } : resolved
  }
  if (ctx.actsForOwner !== true || ctx.isStructuredWorkerSession === true) {
    return { botId: null, departmentIds: [], isLocalDesktopOwner: false }
  }
  return { botId: ctx.botId ?? null, sessionId: ctx.sessionId, departmentIds: [], isLocalDesktopOwner: !ctx.botId && ctx.actsForOwner === true }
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
  configFingerprint: string
  uploadFilesDigest: string
  preparedMultipart?: PreparedVaultMultipartPayload | null
  method: NonNullable<ReturnType<typeof normalizeVaultHttpMethod>>
  host: string
  /** Null when this call always needs an answer of its own. */
  standing: VaultCallStanding | null
}

function parseHeaderMapSimple(raw: unknown): Record<string, string> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) { return undefined }
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === 'string') { out[k] = v }
  }
  return out
}

const deny = (reason: string, entryId?: string, entryLabel?: string) =>
  ({ ok: false as const, reason, ...(entryId ? { entryId } : {}), ...(entryLabel ? { entryLabel } : {}) })

/** Pre-validates live vault ACL, proxy enablement, method/GraphQL, upload/download paths & host binding BEFORE proposal/exec. */
export async function precheckVaultProxyAccess(input: {
  args: Record<string, unknown>
  ctx: DirectToolRunContext
  baseSecrets: readonly string[]
  vaultStore?: PelagoCredentialVaultStore
}): Promise<VaultProxyPrecheckSuccess | { ok: false; reason: string; entryId?: string; entryLabel?: string }> {
  const ref = typeof input.args.credential_ref === 'string' ? input.args.credential_ref.trim() : ''
  const rawUrl = typeof input.args.url === 'string' ? input.args.url.trim() : ''
  const method = normalizeVaultHttpMethod(input.args.method)
  if (!ref || !rawUrl || !method) {
    return deny('vault_http_request requires valid credential_ref, url, and method.')
  }
  const vaultRevision = getPelagoVaultRevision()
  const store = input.vaultStore ?? getHostPelagoCredentialVaultStore()
  const scope = await resolveVaultCallerScope(input.ctx)
  const resolved = await store.resolveAuthorizedSecretForProxy({ entryRef: ref, scope, requireProxyEnabled: true })
  if (!resolved.ok) { return deny(resolved.reason, resolved.entryId, resolved.entryLabel) }

  const { entry } = resolved
  const proxy = entry.proxy
  if (!proxy?.enabled) {
    return deny(`Controlled execution proxy is disabled for "${entry.label}".`, entry.id, entry.label)
  }
  if ((proxy.authScheme === 'header' || proxy.authScheme === 'query' || proxy.authScheme === 'dual_header') && !proxy.headerName?.trim()) {
    return deny(`Credential "${entry.label}" is missing a header/query parameter name for ${proxy.authScheme} injection.`, entry.id, entry.label)
  }
  if (proxy.authScheme === 'dual_header' && !proxy.secondaryHeaderName?.trim()) {
    return deny(`Credential "${entry.label}" is missing a secondary header name for dual-header injection.`, entry.id, entry.label)
  }
  if (isOAuth2VaultAuthScheme(proxy.authScheme) && !proxy.oauth2?.tokenUrl) {
    return deny(`Credential "${entry.label}" is missing an OAuth2 Token Endpoint URL.`, entry.id, entry.label)
  }

  let hasMultipart = false
  try { hasMultipart = parseVaultMultipartArgs(input.args).hasMultipart } catch (err) {
    return deny(err instanceof Error ? err.message : 'Invalid multipart upload arguments.', entry.id, entry.label)
  }
  const bodyText = typeof input.args.body === 'string' ? input.args.body : undefined
  if (hasMultipart && bodyText && bodyText.length > 0) {
    return deny('vault_http_request cannot combine "body" with "multipart_fields" or "upload_files".', entry.id, entry.label)
  }
  if (hasMultipart && (method === 'GET' || method === 'HEAD')) {
    return deny(`HTTP ${method} requests cannot include multipart form fields or file uploads.`, entry.id, entry.label)
  }

  const gql = classifyReadOnlyGraphqlRequest({
    rawUrl,
    method,
    bodyText,
    headers: parseHeaderMapSimple(input.args.headers),
    hasMultipart
  })
  const call = { method, rawUrl, bodyText, hasMultipart }
  const allowedAsReadOnlyGraphql =
    method === 'POST' && !hasMultipart && proxy.allowReadOnlyGraphql === true && gql.isReadOnlyQuery
  if (method !== 'GET' && method !== 'HEAD' && !proxy.allowWriteMethods && !allowedAsReadOnlyGraphql && !isServiceMainCall(proxy, call)) {
    const hint = gql.isReadOnlyQuery && !proxy.allowReadOnlyGraphql
      ? ' Enable "Allow read-only GraphQL queries" or "Allow write methods" on this credential.'
      : ''
    return deny(`Credential "${entry.label}" is read-only (GET/HEAD); write method ${method} is blocked by policy.${hint}`, entry.id, entry.label)
  }

  const allCheckSecrets = [
    ...input.baseSecrets, resolved.secretValue,
    ...(resolved.secondarySecret ? [resolved.secondarySecret] : []),
    ...resolved.allEntrySecrets
  ].filter(Boolean)

  let uploadFilesDigest = ''
  let preparedMultipart: PreparedVaultMultipartPayload | null = null
  if (hasMultipart) {
    try {
      preparedMultipart = await prepareVaultMultipartBody({
        args: input.args,
        ctx: input.ctx,
        allSecrets: allCheckSecrets,
        basicLogin: resolved.loginIdentifier || null
      })
      uploadFilesDigest = preparedMultipart.filesDigest.slice(0, 24)
    } catch (err) {
      return deny(err instanceof Error ? err.message : 'Blocked multipart upload payload.', entry.id, entry.label)
    }
  }

  const saveResponseTo = typeof input.args.save_response_to === 'string' ? input.args.save_response_to.trim() : ''
  if (saveResponseTo) {
    if (isBlockedVaultFileExtOrName(saveResponseTo)) {
      return deny(`Refusing to save download to blocked filename "${saveResponseTo}".`, entry.id, entry.label)
    }
    try {
      const writeResolved = await resolveSandboxedWritePath(
        input.ctx.launchDirectory, saveResponseTo,
        input.ctx.writableAllowedDirs?.length ? { writableAllowedDirs: input.ctx.writableAllowedDirs } : undefined
      )
      const relToRoot = relative(writeResolved.realRoot, writeResolved.targetPath)
      if (isBlockedVaultFileExtOrName(basename(writeResolved.targetPath), relToRoot)) {
        return deny(`Refusing to save download to protected path "${writeResolved.displayPath}".`, entry.id, entry.label)
      }
    } catch (err) {
      return deny(err instanceof Error ? err.message : 'Invalid save_response_to path.', entry.id, entry.label)
    }
  }

  try {
    const parsedUrl = assertVaultTargetUrlAllowed(rawUrl, proxy, {
      baseVaultSecrets: allCheckSecrets,
      forbiddenLoopbackPorts: collectInternalControlLoopbackPorts()
    })
    const configFingerprint = createHash('sha256')
      .update(JSON.stringify([
        proxy.authScheme, proxy.secretSlot, proxy.headerName, proxy.headerPrefix ?? null,
        proxy.secondaryHeaderName ?? null, proxy.secondaryHeaderPrefix ?? null,
        proxy.allowWriteMethods, proxy.allowReadOnlyGraphql ?? false,
        proxy.allowPrivateNetwork, proxy.allowedHosts, proxy.oauth2 ?? null, proxy.mainCall ?? null
      ]))
      .digest('hex').slice(0, 24)
    return {
      ok: true, entryId: entry.id, entryLabel: entry.label, entryUpdatedAt: entry.updatedAt,
      vaultRevision, secretSlot: proxy.secretSlot, authScheme: proxy.authScheme, headerName: proxy.headerName,
      configFingerprint, uploadFilesDigest, preparedMultipart, method, host: parsedUrl.host.toLowerCase(),
      standing: vaultCallStanding({
        entry, call, savesFile: Boolean(saveResponseTo), configFingerprint, secrets: resolved
      })
    }
  } catch (err) {
    return deny(err instanceof Error ? err.message : 'Blocked target URL for vault credential.', entry.id, entry.label)
  }
}

export type PinnedVaultApprovalState = {
  entryId: string
  entryUpdatedAt: number
  configFingerprint: string
  uploadFilesDigest: string
  preparedMultipart?: PreparedVaultMultipartPayload | null
  /** What let the call through, for the use record: `asked:P-1`, `matter:P-1`, `address_rule`, `chat`. */
  basis?: string
}

export function hasVaultPrecheckDrifted(
  pre: VaultProxyPrecheckSuccess,
  post: VaultProxyPrecheckSuccess
): boolean {
  return (
    post.entryId !== pre.entryId ||
    post.entryUpdatedAt !== pre.entryUpdatedAt ||
    post.configFingerprint !== pre.configFingerprint ||
    post.uploadFilesDigest !== pre.uploadFilesDigest ||
    (pre.standing?.isAllowedForGood === true && post.standing?.isAllowedForGood !== true)
  )
}

export function toPinnedVaultApprovalState(res: VaultProxyPrecheckSuccess): PinnedVaultApprovalState {
  return {
    entryId: res.entryId,
    entryUpdatedAt: res.entryUpdatedAt,
    configFingerprint: res.configFingerprint,
    uploadFilesDigest: res.uploadFilesDigest,
    preparedMultipart: res.preparedMultipart ?? null
  }
}

export async function runWithIdeAskVaultToctouPin(input: {
  args: Record<string, unknown>
  ctx: DirectToolRunContext
  baseSecrets: readonly string[]
  requestApproval: () => Promise<
    { kind: 'approved' } | { kind: 'denied'; message: string } | { kind: 'interrupted'; message: string }
  >
}): Promise<
  | { kind: 'approved'; pinned: PinnedVaultApprovalState }
  | { kind: 'denied'; message: string }
  | { kind: 'interrupted'; message: string }
> {
  const pre = await precheckAndAuditVaultProxy({
    args: input.args, ctx: input.ctx, baseSecrets: input.baseSecrets, auditReason: 'precheck_denied'
  })
  if (!pre.ok) { return { kind: 'denied', message: pre.reason } }
  // Where the company leaves everything to its employees, the chat asks; the owner's lasting yes answers that too.
  const isAllowedForGood =
    pre.standing?.isAllowedForGood === true && Boolean(input.ctx.botId) && input.ctx.actsForOwner === true
  const approval = isAllowedForGood ? { kind: 'approved' as const } : await input.requestApproval()
  if (approval.kind !== 'approved') { return approval }
  const post = await precheckAndAuditVaultProxy({
    args: input.args, ctx: input.ctx, baseSecrets: input.baseSecrets, auditReason: 'post_approval_revoked'
  })
  if (!post.ok) { return { kind: 'denied', message: post.reason } }
  if (hasVaultPrecheckDrifted(pre, post)) {
    return {
      kind: 'denied',
      message: 'Vault credential or upload file changed while awaiting approval; refusing stale proxy call.'
    }
  }
  const basis = isAllowedForGood ? 'address_rule' : 'chat'
  return { kind: 'approved', pinned: { ...toPinnedVaultApprovalState(post), basis } }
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
    await store.recordProxyAudit('proxy_denied', res.entryId, res.entryLabel, `bot=${input.actorBotId ?? 'owner'} reason=${input.auditReason}`).catch(() => undefined)
  }
  return res
}
