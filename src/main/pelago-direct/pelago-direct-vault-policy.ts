// IDE/session-layer permission classification for Pelago Direct web & Controlled Vault Proxy tools (P3-2 & R2-1).
import { createHash } from 'node:crypto'
import type { PelagoWebAccessPolicy } from '../../shared/ztc-bots/pelago-web-access-policy'
import { hasMatterOutsideToolGrant } from '../bots/pelago-org/pelago-matter-request-grants'
import { webAccessDisabledReason } from './pelago-cli-browser-web-gate'
import type {
  PelagoDirectInteractionMode,
  PelagoDirectPermissionMode
} from './pelago-direct-tool-definitions'
import type { DirectToolPolicyVerdict } from './pelago-direct-tool-policy'
import {
  classifyReadOnlyGraphqlRequest,
  isGraphqlEndpointPath
} from './pelago-direct-vault-graphql'
import { serverToolPolicy } from './pelago-direct-server-governance'
import { isServerToolName } from './pelago-direct-server-tool-defs'
import { isPelagoDirectVaultToolName } from './pelago-direct-vault-tool-defs'
import { isPelagoDirectWebToolName } from './pelago-direct-web-tool-defs'

function readStr(args: Record<string, unknown>, key: string): string {
  const v = args[key]
  return typeof v === 'string' ? v.trim() : ''
}

/** Evaluates permission/read-only/plan verdicts for built-in controlled web and vault proxy tools. */
export function classifyWebAndVaultDirectToolPolicy(
  toolName: string,
  args: Record<string, unknown>,
  ctx: {
    permissionMode: PelagoDirectPermissionMode
    interactionMode: PelagoDirectInteractionMode
    alwaysAllowed: ReadonlySet<string>
    sessionId?: string
    botId?: string
    isBotSession?: boolean
    hasBoundPersona?: boolean
    isStructuredWorkerSession?: boolean
    actsForOwner?: boolean
    vaultProxyEnabled?: boolean
    webAccessPolicy?: PelagoWebAccessPolicy
    onOtherEngine?: boolean
  }
): DirectToolPolicyVerdict | null {
  if (isPelagoDirectWebToolName(toolName)) {
    if (ctx.actsForOwner === false) {
      return {
        decision: 'deny',
        reason: `Web tool "${toolName}" is blocked on external/untrusted triggers (requires verified owner provenance).`
      }
    }
    if (
      ctx.webAccessPolicy &&
      !ctx.webAccessPolicy.enabled &&
      !hasMatterOutsideToolGrant({ actorBotId: ctx.botId, sessionId: ctx.sessionId, targetKind: 'tool_web' })
    ) {
      return {
        decision: 'deny',
        reason: webAccessDisabledReason({ subject: 'web', useCliCommand: ctx.onOtherEngine === true })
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
    if (ctx.interactionMode === 'ask') {
      return {
        decision: 'deny',
        reason: 'Read-only Ask mode: Tool "vault_list_credentials" is disabled.'
      }
    }
    return { decision: 'allow' }
  }
  if (isServerToolName(toolName)) {
    const isCompanyBot = Boolean(ctx.isBotSession || ctx.hasBoundPersona || ctx.isStructuredWorkerSession)
    return serverToolPolicy(toolName, args, { ...ctx, isCompanyBot })
  }
  if (ctx.interactionMode === 'plan' || ctx.interactionMode === 'ask') {
    return {
      decision: 'deny',
      reason:
        ctx.interactionMode === 'ask'
          ? 'Read-only Ask mode: Tool "vault_http_request" is disabled.'
          : 'Tool "vault_http_request" is disabled in Plan mode (read-only planning).'
    }
  }
  const ref = readStr(args, 'credential_ref') || 'vault'
  const url = readStr(args, 'url') || '(no url)'
  const method = (readStr(args, 'method') || 'GET').toUpperCase()
  const stringHeaders: Record<string, string> = {}
  const headerLines: string[] = []
  if (args.headers && typeof args.headers === 'object' && !Array.isArray(args.headers)) {
    for (const [k, v] of Object.entries(args.headers as Record<string, unknown>)) {
      if (typeof v === 'string') {
        stringHeaders[k] = v
        headerLines.push(`${k}: ${v.slice(0, 120)}`)
      }
    }
  }
  const mpFieldPreviews: string[] = []
  if (args.multipart_fields && typeof args.multipart_fields === 'object' && !Array.isArray(args.multipart_fields)) {
    for (const [k, v] of Object.entries(args.multipart_fields as Record<string, unknown>)) {
      const valStr = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, 80) : ''
      mpFieldPreviews.push(valStr ? `${k}=${valStr}` : k)
    }
  }
  const uploadPaths = Array.isArray(args.upload_files)
    ? args.upload_files
        .map((item) =>
          item && typeof item === 'object' ? String((item as Record<string, unknown>).path ?? '').trim() : ''
        )
        .filter(Boolean)
    : []
  const hasMultipart = mpFieldPreviews.length > 0 || uploadPaths.length > 0
  const saveTo = readStr(args, 'save_response_to')
  const gql = classifyReadOnlyGraphqlRequest({
    rawUrl: url,
    method,
    bodyText: typeof args.body === 'string' ? args.body : undefined,
    headers: stringHeaders,
    hasMultipart
  })
  const isReadOnlyGraphql =
    method === 'POST' && !hasMultipart && gql.isReadOnlyQuery && isGraphqlEndpointPath(url)
  const isMutating =
    (method !== 'GET' && method !== 'HEAD' && !isReadOnlyGraphql) || hasMultipart || Boolean(saveTo)
  if (ctx.permissionMode === 'full-access' || (ctx.isBotSession === true && !isMutating)) {
    return { decision: 'allow' }
  }
  // Always hash POST payloads (including read-only GraphQL queries) so Always Allow never authorizes arbitrary queries.
  const payloadDigest =
    isMutating || method === 'POST'
      ? createHash('sha256')
          .update(
            JSON.stringify([
              stringHeaders,
              typeof args.body === 'string' ? args.body : '',
              mpFieldPreviews,
              uploadPaths,
              saveTo
            ])
          )
          .digest('hex')
          .slice(0, 16)
      : ''
  const approvalKey = JSON.stringify(['vault_http_request', ref, method, url, payloadDigest])
  if (!isMutating && ctx.alwaysAllowed.has(approvalKey)) {
    return { decision: 'allow' }
  }
  const detailLines = [`${method} ${url}`]
  if (headerLines.length > 0) {
    detailLines.push(`Headers: ${headerLines.slice(0, 6).join('; ')}`)
  }
  if (mpFieldPreviews.length > 0) {
    detailLines.push(`Multipart fields: ${mpFieldPreviews.slice(0, 8).join(', ').slice(0, 320)}`)
  }
  if (uploadPaths.length > 0) {
    detailLines.push(`Uploads: ${uploadPaths.slice(0, 4).join(', ').slice(0, 240)}`)
  }
  if (saveTo) {
    detailLines.push(`Save response to: ${saveTo.slice(0, 200)}`)
  }
  if (typeof args.body === 'string' && args.body.trim()) {
    detailLines.push(`Body: ${args.body.trim().slice(0, 300)}`)
  }
  return {
    decision: 'ask',
    approvalKey,
    title: `Vault Proxy: ${method} via ${ref}`,
    detail: detailLines.join('\n')
  }
}
