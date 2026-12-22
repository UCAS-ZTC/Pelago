// Governance Mode (A/B/C) classification, pre-proposal validation, and audit logging for Vault Proxy (P3-2).
import { createHash } from 'node:crypto'
import {
  PELAGO_VAULT_HTTP_METHODS,
  type PelagoVaultHttpMethod
} from '../../shared/ztc-bots/pelago-credential-vault-proxy'
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import type { PelagoWebAccessPolicy } from '../../shared/ztc-bots/pelago-web-access-policy'
import type { PelagoDirectExecutionGovernanceBridge } from './pelago-direct-exec-governance-helpers'
import type { ExecutionGovernanceDecision } from './pelago-direct-governance-policy'
import type {
  PelagoDirectInteractionMode,
  PelagoDirectPermissionMode
} from './pelago-direct-tool-definitions'
import type { DirectToolPolicyVerdict } from './pelago-direct-tool-policy'
import {
  isPelagoDirectVaultProxyToolName,
  isPelagoDirectVaultToolName
} from './pelago-direct-vault-tool-defs'
import { isPelagoDirectWebToolName } from './pelago-direct-web-tool-defs'
import { containsOutboundSecret } from './pelago-direct-web-url-guard'

/** Evaluates permission/read-only/plan verdicts for built-in controlled web and vault proxy tools. */
export function classifyWebAndVaultDirectToolPolicy(
  toolName: string,
  args: Record<string, unknown>,
  ctx: {
    permissionMode: PelagoDirectPermissionMode
    interactionMode: PelagoDirectInteractionMode
    alwaysAllowed: ReadonlySet<string>
    isBotSession?: boolean
    actsForOwner?: boolean
    vaultProxyEnabled?: boolean
    webAccessPolicy?: PelagoWebAccessPolicy
  }
): DirectToolPolicyVerdict | null {
  if (isPelagoDirectWebToolName(toolName)) {
    if (ctx.webAccessPolicy && !ctx.webAccessPolicy.enabled) {
      return {
        decision: 'deny',
        reason: 'Controlled web access is disabled for this employee by company/employee policy.'
      }
    }
    if (ctx.actsForOwner === false) {
      return {
        decision: 'deny',
        reason: `Web tool "${toolName}" is blocked on external/untrusted triggers (requires verified owner provenance).`
      }
    }
    return { decision: 'allow' }
  }
  if (!isPelagoDirectVaultToolName(toolName)) {
    return null
  }
  if (ctx.actsForOwner === false || ctx.vaultProxyEnabled === false) {
    return {
      decision: 'deny',
      reason: `Vault tool "${toolName}" is disabled for this session or blocked on external/untrusted triggers.`
    }
  }
  if (toolName === 'vault_list_credentials') {
    return { decision: 'allow' }
  }
  if (ctx.interactionMode === 'plan') {
    return {
      decision: 'deny',
      reason: 'Tool "vault_http_request" is disabled in Plan mode (read-only planning).'
    }
  }
  const ref = readStr(args, 'credential_ref') || 'vault'
  const url = readStr(args, 'url') || '(no url)'
  const method = (readStr(args, 'method') || 'GET').toUpperCase()
  const isMutating = method !== 'GET' && method !== 'HEAD'
  if (ctx.permissionMode === 'full-access' || (ctx.isBotSession === true && !isMutating)) {
    return { decision: 'allow' }
  }
  const mutationDigest = isMutating
    ? createHash('sha256')
        .update(JSON.stringify([args.headers ?? null, typeof args.body === 'string' ? args.body : '']))
        .digest('hex')
        .slice(0, 16)
    : ''
  const approvalKey = JSON.stringify(['vault_http_request', ref, method, url, mutationDigest])
  if (!isMutating && ctx.alwaysAllowed.has(approvalKey)) {
    return { decision: 'allow' }
  }
  const bodySnippet = typeof args.body === 'string' && args.body.trim() ? `\nBody: ${args.body.trim().slice(0, 300)}` : ''
  return {
    decision: 'ask',
    approvalKey,
    title: `Vault Proxy: ${method} via ${ref}`,
    detail: `${method} ${url}${bodySnippet}`
  }
}

export type PelagoVaultProxyAuditMeta = {
  vaultEntryId?: string
  vaultEntryLabel?: string
  httpMethod?: string
  targetHost?: string
  statusCode?: number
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
    return {
      mode: 'deny',
      reason: 'Refusing vault_http_request because the URL appears to contain secret material.'
    }
  }
  const body = readStr(input.args, 'body')
  if (body && containsOutboundSecret(body, input.vaultSecrets)) {
    return {
      mode: 'deny',
      reason: 'Refusing vault_http_request because the request body appears to contain secret material.'
    }
  }
  const rawHeaders =
    input.args.headers && typeof input.args.headers === 'object' && !Array.isArray(input.args.headers)
      ? (input.args.headers as Record<string, unknown>)
      : null
  const headerLines: string[] = []
  if (rawHeaders) {
    for (const [k, v] of Object.entries(rawHeaders)) {
      if (typeof v !== 'string') { continue }
      if (containsOutboundSecret(v, input.vaultSecrets)) {
        return {
          mode: 'deny',
          reason: `Refusing vault_http_request because header "${k}" appears to contain secret material.`
        }
      }
      headerLines.push(`${k}: ${v.slice(0, 120)}`)
    }
  }

  const isMutating = method !== 'GET' && method !== 'HEAD'
  // Mode C (`approval`): ALWAYS gate; Mode A (`balanced`): gate mutating methods; Mode B (`autonomous`): pass (still audited & ACL-enforced).
  const needsApproval =
    input.governancePolicy === 'approval' || (input.governancePolicy === 'balanced' && isMutating)
  if (!needsApproval) {
    return { mode: 'pass' }
  }

  const host = safeDomainOf(rawUrl)
  const previewParts = [`${method} ${rawUrl.slice(0, 480)} [vault:${ref}]`]
  if (headerLines.length > 0) {
    previewParts.push(`Headers: ${headerLines.slice(0, 6).join('; ')}`)
  }
  if (body) {
    previewParts.push(`Body: ${body.slice(0, 600)}`)
  }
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
      isError: input.outcome.isError,
      ...(input.outcome.interrupted ? { interrupted: true } : {})
    },
    approvedProposalId: input.approvedProposalId,
    extraSecrets: input.secrets
  })
  return true
}
