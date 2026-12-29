// Governance Mode (A/B/C) classification, pre-proposal validation, and audit logging for Vault Proxy (P3-2 & R2-1).
import {
  PELAGO_VAULT_HTTP_METHODS,
  type PelagoVaultHttpMethod
} from '../../shared/ztc-bots/pelago-credential-vault-proxy'
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import type { PelagoDirectExecutionGovernanceBridge } from './pelago-direct-exec-governance-helpers'
import type { ExecutionGovernanceDecision } from './pelago-direct-governance-policy'
import {
  classifyReadOnlyGraphqlRequest,
  isGraphqlEndpointPath
} from './pelago-direct-vault-graphql'
import { isPelagoDirectVaultProxyToolName } from './pelago-direct-vault-tool-defs'
import { containsOutboundSecret } from './pelago-direct-web-url-guard'

export { classifyWebAndVaultDirectToolPolicy } from './pelago-direct-vault-policy'

export type PelagoVaultProxyAuditMeta = {
  vaultEntryId?: string
  vaultEntryLabel?: string
  httpMethod?: string
  targetHost?: string
  statusCode?: number
  /** What let the call through: an answer, a whole matter, an address allowed for good, or no question at all. */
  basis?: string
  /** Set for a change on a server: what was done, in words. The status is then the exit code. */
  serverWork?: string
  command?: string
}

function readStr(args: Record<string, unknown>, key: string): string {
  const v = args[key]
  return typeof v === 'string' ? v.trim() : ''
}

export function normalizeVaultHttpMethod(raw: unknown): PelagoVaultHttpMethod | null {
  const upper = (typeof raw === 'string' ? raw.trim() : 'GET').toUpperCase() || 'GET'
  return (PELAGO_VAULT_HTTP_METHODS as readonly string[]).includes(upper)
    ? (upper as PelagoVaultHttpMethod)
    : null
}

function safeDomainOf(rawUrl: string): string {
  try {
    return new URL(rawUrl).host.toLowerCase()
  } catch {
    return ''
  }
}

/** Classifies `vault_http_request` against Company Governance Mode A/B/C & zero-trust Gate 0. */
export function classifyVaultProxyGovernanceGate(input: {
  toolName: string
  args: Record<string, unknown>
  governancePolicy: PelagoGovernancePolicy
  actsForOwner: boolean
  vaultSecrets?: readonly string[]
}): ExecutionGovernanceDecision | null {
  if (!isPelagoDirectVaultProxyToolName(input.toolName)) {
    return null
  }
  if (!input.actsForOwner) {
    return {
      mode: 'deny',
      reason: 'vault_http_request is blocked on external/untrusted triggers (requires verified owner provenance).'
    }
  }
  const ref = readStr(input.args, 'credential_ref')
  if (!ref) {
    return { mode: 'deny', reason: 'vault_http_request requires a non-empty "credential_ref".' }
  }
  const rawUrl = readStr(input.args, 'url')
  if (!rawUrl) {
    return { mode: 'deny', reason: 'vault_http_request requires a non-empty "url".' }
  }
  const method = normalizeVaultHttpMethod(input.args.method)
  if (!method) {
    return {
      mode: 'deny',
      reason: `Unsupported HTTP method "${String(input.args.method ?? '')}" (allowed: GET, HEAD, POST, PUT, PATCH, DELETE).`
    }
  }
  if (containsOutboundSecret(rawUrl, input.vaultSecrets)) {
    return { mode: 'deny', reason: 'Refusing vault_http_request because the URL appears to contain secret material.' }
  }
  const body = readStr(input.args, 'body')
  if (body && containsOutboundSecret(body, input.vaultSecrets)) {
    return { mode: 'deny', reason: 'Refusing vault_http_request because the request body appears to contain secret material.' }
  }
  const rawHeaders =
    input.args.headers && typeof input.args.headers === 'object' && !Array.isArray(input.args.headers)
      ? (input.args.headers as Record<string, unknown>)
      : null
  const headerLines: string[] = []
  const stringHeaders: Record<string, string> = {}
  if (rawHeaders) {
    for (const [k, v] of Object.entries(rawHeaders)) {
      if (typeof v !== 'string') { continue }
      if (containsOutboundSecret(v, input.vaultSecrets)) {
        return { mode: 'deny', reason: `Refusing vault_http_request because header "${k}" appears to contain secret material.` }
      }
      stringHeaders[k] = v
      headerLines.push(`${k}: ${v.slice(0, 120)}`)
    }
  }
  const rawMpFields =
    input.args.multipart_fields && typeof input.args.multipart_fields === 'object' && !Array.isArray(input.args.multipart_fields)
      ? (input.args.multipart_fields as Record<string, unknown>)
      : null
  const mpFieldPreviews: string[] = []
  if (rawMpFields) {
    for (const [k, v] of Object.entries(rawMpFields)) {
      if (containsOutboundSecret(k, input.vaultSecrets) || (typeof v === 'string' && containsOutboundSecret(v, input.vaultSecrets))) {
        return { mode: 'deny', reason: `Refusing vault_http_request because multipart field "${k}" appears to contain secret material.` }
      }
      const valPreview = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, 80) : ''
      mpFieldPreviews.push(valPreview ? `${k}=${valPreview}` : k)
    }
  }
  const uploadPaths: string[] = []
  if (Array.isArray(input.args.upload_files)) {
    for (const item of input.args.upload_files) {
      if (!item || typeof item !== 'object') { continue }
      const rec = item as Record<string, unknown>
      for (const field of ['path', 'filename', 'field_name', 'content_type']) {
        const val = typeof rec[field] === 'string' ? rec[field].trim() : ''
        if (val && containsOutboundSecret(val, input.vaultSecrets)) {
          return { mode: 'deny', reason: 'Refusing vault_http_request because upload_files metadata appears to contain secret material.' }
        }
      }
      const p = typeof rec.path === 'string' ? rec.path.trim() : ''
      if (p) { uploadPaths.push(p) }
    }
  }
  const saveResponseTo = readStr(input.args, 'save_response_to')
  if (saveResponseTo && containsOutboundSecret(saveResponseTo, input.vaultSecrets)) {
    return { mode: 'deny', reason: 'Refusing vault_http_request because save_response_to appears to contain secret material.' }
  }
  const hasMultipart = mpFieldPreviews.length > 0 || uploadPaths.length > 0
  const gql = classifyReadOnlyGraphqlRequest({
    rawUrl,
    method,
    bodyText: body || undefined,
    headers: stringHeaders,
    hasMultipart
  })
  const isReadOnlyGraphql =
    method === 'POST' && !hasMultipart && gql.isReadOnlyQuery && isGraphqlEndpointPath(rawUrl)
  const isMutating =
    (method !== 'GET' && method !== 'HEAD' && !isReadOnlyGraphql) || hasMultipart || Boolean(saveResponseTo)
  const needsApproval =
    input.governancePolicy === 'approval' || (input.governancePolicy === 'balanced' && isMutating)
  if (!needsApproval) {
    return { mode: 'pass' }
  }

  const host = safeDomainOf(rawUrl)
  const modeTag = isReadOnlyGraphql
    ? ' [GraphQL query]'
    : gql.isGraphql
      ? ` [GraphQL ${gql.operationType ?? 'op'}]`
      : ''
  const previewParts = [`${method} ${rawUrl.slice(0, 480)} [vault:${ref}]${modeTag}`]
  if (headerLines.length > 0) { previewParts.push(`Headers: ${headerLines.slice(0, 6).join('; ')}`) }
  if (mpFieldPreviews.length > 0) { previewParts.push(`Multipart fields: ${mpFieldPreviews.slice(0, 8).join(', ').slice(0, 360)}`) }
  if (uploadPaths.length > 0) { previewParts.push(`Upload files: ${uploadPaths.slice(0, 4).join(', ').slice(0, 300)}`) }
  if (saveResponseTo) { previewParts.push(`Save response to: ${saveResponseTo.slice(0, 200)}`) }
  if (body) { previewParts.push(`Body: ${body.slice(0, 600)}`) }
  return {
    mode: 'governance_proposal',
    action: 'exec.vault_proxy',
    targetId: `${ref}@${host || rawUrl.slice(0, 80)}`.slice(0, 140),
    summary: `Proxy ${method} ${host || rawUrl.slice(0, 80)} via ${ref}`,
    irreversible: true,
    impactSummary:
      'Authenticated credential proxy requests call external APIs on your behalf and cannot be rolled back once sent; plaintext tokens are never disclosed to the model.',
    preview: previewParts.join('\n')
  }
}

export function extractVaultProxyProposalFields(
  toolName: string,
  args: Record<string, unknown>
): { vaultEntryId?: string; vaultEntryLabel?: string; httpMethod?: string; url?: string; domain?: string } {
  if (!isPelagoDirectVaultProxyToolName(toolName)) {
    return {}
  }
  const ref = readStr(args, 'credential_ref')
  const url = readStr(args, 'url')
  const domain = url ? safeDomainOf(url) : ''
  const httpMethod = normalizeVaultHttpMethod(args.method) ?? 'GET'
  return {
    ...(ref ? { vaultEntryId: ref, vaultEntryLabel: ref } : {}),
    httpMethod,
    ...(url ? { url } : {}),
    ...(domain ? { domain } : {})
  }
}

export async function recordVaultProxyPostAudit(input: {
  bridge: PelagoDirectExecutionGovernanceBridge
  sessionId: string
  botId?: string
  toolName: string
  args: Record<string, unknown>
  approvedProposalId?: string
  secrets: readonly string[]
  outcome: { isError: boolean; interrupted?: boolean; vaultAuditMeta?: PelagoVaultProxyAuditMeta }
}): Promise<boolean> {
  if (!isPelagoDirectVaultProxyToolName(input.toolName)) {
    return false
  }
  const fields = extractVaultProxyProposalFields(input.toolName, input.args)
  const meta = input.outcome.vaultAuditMeta
  const method = meta?.httpMethod ?? fields.httpMethod ?? 'GET'
  const host = meta?.targetHost ?? fields.domain ?? 'unknown-host'
  const label = meta?.vaultEntryLabel ?? fields.vaultEntryLabel ?? fields.vaultEntryId ?? 'vault'
  await input.bridge.recordIrreversibleAudit({
    sessionId: input.sessionId,
    botId: input.botId,
    action: 'exec.vault_proxy',
    targetId: `${meta?.vaultEntryId ?? fields.vaultEntryId ?? label}@${host}`.slice(0, 160),
    summary: `Proxied ${method} ${host} via ${label}`.slice(0, 180),
    details: {
      tool: input.toolName,
      vaultEntryId: meta?.vaultEntryId ?? fields.vaultEntryId,
      vaultEntryLabel: label,
      httpMethod: method,
      domain: host,
      ...(fields.url ? { url: fields.url.slice(0, 400) } : {}),
      ...(meta?.statusCode !== undefined ? { statusCode: meta.statusCode } : {}),
      ...(meta?.basis ? { basis: meta.basis } : {}),
      isError: input.outcome.isError,
      ...(input.outcome.interrupted ? { interrupted: true } : {})
    },
    approvedProposalId: input.approvedProposalId,
    extraSecrets: input.secrets
  })
  return true
}
