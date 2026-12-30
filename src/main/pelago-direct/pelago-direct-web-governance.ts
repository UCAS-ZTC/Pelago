// Company Governance Mode (A/B/C) classification, pre-proposal validation, and audit logging for web tools.
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import {
  evaluateWebDomainPolicy,
  narrowRequestedWebDomains,
  type PelagoWebAccessPolicy
} from '../../shared/ztc-bots/pelago-web-access-policy'
import { hasMatterOutsideToolGrant } from '../bots/pelago-org/pelago-matter-request-grants'
import { webAccessDisabledReason } from './pelago-cli-browser-web-gate'
import type { PelagoDirectExecutionGovernanceBridge } from './pelago-direct-exec-governance-helpers'
import type { ExecutionGovernanceDecision } from './pelago-direct-governance-policy'
import {
  assertPublicWebUrlSyntactic,
  containsOutboundSecret
} from './pelago-direct-web-fetch-client'
import { isPelagoDirectWebToolName } from './pelago-direct-web-tool-defs'

export type PelagoWebAuditMeta = {
  finalUrl?: string
  redirectCount?: number
  provider?: string
}

function readStr(args: Record<string, unknown>, key: string): string {
  const v = args[key]
  return typeof v === 'string' ? v.trim() : ''
}

function readDomains(args: Record<string, unknown>): string[] | undefined {
  if (!Array.isArray(args.domains)) {
    return undefined
  }
  const items = args.domains
    .filter((d): d is string => typeof d === 'string')
    .map((d) => d.trim())
    .filter(Boolean)
    .slice(0, 10)
  return items.length > 0 ? items : undefined
}

function safeDomainOf(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.toLowerCase()
  } catch {
    return ''
  }
}

/** Classifies `web_search` and `web_fetch` against Company Governance Mode A/B/C & zero-trust Gate 0. */
export function classifyWebAccessGovernanceGate(input: {
  toolName: string
  args: Record<string, unknown>
  sessionId?: string
  actorBotId?: string
  governancePolicy: PelagoGovernancePolicy
  actsForOwner: boolean
  webAccessPolicy?: PelagoWebAccessPolicy
  vaultSecrets?: readonly string[]
  onOtherEngine?: boolean
}): ExecutionGovernanceDecision | null {
  if (!isPelagoDirectWebToolName(input.toolName)) {
    return null
  }
  if (!input.actsForOwner) {
    return {
      mode: 'deny',
      reason: `Web tool "${input.toolName}" is blocked on external/untrusted triggers (requires verified owner provenance).`
    }
  }
  if (
    input.webAccessPolicy &&
    !input.webAccessPolicy.enabled &&
    !hasMatterOutsideToolGrant({
      actorBotId: input.actorBotId,
      sessionId: input.sessionId,
      targetKind: 'tool_web',
      governancePolicy: input.governancePolicy
    })
  ) {
    return {
      mode: 'deny',
      reason: webAccessDisabledReason({ subject: 'web', useCliCommand: input.onOtherEngine === true })
    }
  }
  // Reject invalid args, SSRF, domain, or secret violations BEFORE creating any Mode C approval proposal.
  if (input.toolName === 'web_fetch') {
    const rawUrl = readStr(input.args, 'url')
    if (!rawUrl) {
      return { mode: 'deny', reason: 'web_fetch requires a non-empty string argument "url".' }
    }
    try {
      assertPublicWebUrlSyntactic(rawUrl, {
        domainPolicy: input.webAccessPolicy,
        enforceDomainPolicy: true,
        vaultSecrets: input.vaultSecrets
      })
    } catch (err) {
      return { mode: 'deny', reason: err instanceof Error ? err.message : 'Blocked web URL.' }
    }
  } else {
    const query = readStr(input.args, 'query')
    if (!query) {
      return { mode: 'deny', reason: 'web_search requires a non-empty string argument "query".' }
    }
    if (containsOutboundSecret(query, input.vaultSecrets)) {
      return {
        mode: 'deny',
        reason: 'Refusing web_search because the query appears to contain secret material.'
      }
    }
    const domains = readDomains(input.args)
    if (domains?.some((d) => containsOutboundSecret(d, input.vaultSecrets))) {
      return {
        mode: 'deny',
        reason: 'Refusing web_search because requested domains appear to contain secret material.'
      }
    }
    const effectiveBase = input.webAccessPolicy ?? {
      enabled: true,
      allowedDomains: [],
      blockedDomains: []
    }
    const narrowed = narrowRequestedWebDomains(domains, effectiveBase)
    if (narrowed.rejectedReason) {
      return { mode: 'deny', reason: narrowed.rejectedReason }
    }
    const effective = {
      allowedDomains: narrowed.domains,
      blockedDomains: effectiveBase.blockedDomains
    }
    for (const m of query.matchAll(/\bsite:([^\s)]+)/gi)) {
      const host = (m[1] ?? '').trim().replace(/^https?:\/\//i, '').split(/[/?#]/, 1)[0] ?? ''
      if (host) {
        const verdict = evaluateWebDomainPolicy(host, effective)
        if (!verdict.allowed) {
          return { mode: 'deny', reason: verdict.reason }
        }
      }
    }
  }

  if (input.governancePolicy !== 'approval') {
    return { mode: 'pass' }
  }

  if (input.toolName === 'web_fetch') {
    const rawUrl = readStr(input.args, 'url') || '(url)'
    const domain = safeDomainOf(rawUrl)
    return {
      mode: 'governance_proposal',
      action: 'exec.web_access',
      targetId: domain || rawUrl.slice(0, 140),
      summary: `Fetch webpage ${domain || rawUrl.slice(0, 96)}`,
      irreversible: true,
      impactSummary:
        'Outbound web requests cannot be rolled back once sent; SSRF/intranet targets remain strictly blocked.',
      preview: rawUrl.slice(0, 600)
    }
  }

  const query = readStr(input.args, 'query') || '(query)'
  const domains = readDomains(input.args)
  const preview = domains?.length
    ? `${query.slice(0, 480)} [domains: ${domains.join(', ').slice(0, 100)}]`
    : query.slice(0, 600)
  return {
    mode: 'governance_proposal',
    action: 'exec.web_access',
    targetId: query.slice(0, 120),
    summary: `Search web: ${query.slice(0, 96)}`,
    irreversible: true,
    impactSummary:
      'Outbound web search queries are sent to public search providers and cannot be undone once sent.',
    preview
  }
}

export function extractWebAccessProposalFields(
  toolName: string,
  args: Record<string, unknown>
): { url?: string; query?: string; domain?: string } {
  if (toolName === 'web_fetch') {
    const url = readStr(args, 'url')
    const domain = url ? safeDomainOf(url) : ''
    return { ...(url ? { url } : {}), ...(domain ? { domain } : {}) }
  }
  if (toolName === 'web_search') {
    const query = readStr(args, 'query')
    const domains = readDomains(args)
    return {
      ...(query ? { query } : {}),
      ...(domains?.length ? { domain: domains.join(', ').slice(0, 160) } : {})
    }
  }
  return {}
}

export async function recordWebAccessPostAudit(input: {
  bridge: PelagoDirectExecutionGovernanceBridge
  sessionId: string
  botId?: string
  toolName: string
  args: Record<string, unknown>
  approvedProposalId?: string
  secrets: readonly string[]
  outcome: { isError: boolean; interrupted?: boolean; webAuditMeta?: PelagoWebAuditMeta }
}): Promise<boolean> {
  if (!isPelagoDirectWebToolName(input.toolName)) {
    return false
  }
  const fields = extractWebAccessProposalFields(input.toolName, input.args)
  const meta = input.outcome.webAuditMeta
  const target =
    input.toolName === 'web_fetch'
      ? fields.domain || fields.url || 'web_fetch'
      : fields.query || 'web_search'
  const summary =
    input.toolName === 'web_fetch'
      ? `Fetched webpage ${fields.domain || fields.url || ''}`.trim()
      : `Searched web: ${(fields.query ?? '').slice(0, 96)}`.trim()
  await input.bridge.recordIrreversibleAudit({
    sessionId: input.sessionId,
    botId: input.botId,
    action: 'exec.web_access',
    targetId: target.slice(0, 160),
    summary: summary.slice(0, 180),
    details: {
      tool: input.toolName,
      ...fields,
      ...(meta?.finalUrl ? { finalUrl: meta.finalUrl.slice(0, 400) } : {}),
      ...(meta?.redirectCount !== undefined ? { redirectCount: meta.redirectCount } : {}),
      ...(meta?.provider ? { provider: meta.provider } : {}),
      isError: input.outcome.isError,
      ...(input.outcome.interrupted ? { interrupted: true } : {})
    },
    approvedProposalId: input.approvedProposalId,
    extraSecrets: input.secrets
  })
  return true
}
