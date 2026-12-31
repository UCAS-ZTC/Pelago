// Company Governance Mode (A/B/C), TOCTOU post-approval verifier & audit logging for Controlled Browser (R2-2).
import {
  isPelagoControlledBrowserMutatingTool,
  isPelagoControlledBrowserToolName
} from '../../shared/ztc-bots/pelago-controlled-browser-contract'
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import type { PelagoWebAccessPolicy } from '../../shared/ztc-bots/pelago-web-access-policy'
import { hasMatterOutsideToolGrant } from '../bots/pelago-org/pelago-matter-request-grants'
import { webAccessDisabledReason } from './pelago-cli-browser-web-gate'
import {
  assertControlledBrowserUrlSyntactic,
  normalizeBrowserElementRef
} from './pelago-direct-browser-guard'
import { isBrowserLook, isHighRiskIrreversibleBrowserAction } from './pelago-direct-browser-look'
import {
  buildPinnedBrowserTarget,
  classifyBrowserDirectToolPolicy,
  formatBrowserElementPreview,
  safeBrowserDomainOf,
  scrubAndClipBrowserText,
  validateMutatingBrowserTargetPrecheck
} from './pelago-direct-browser-policy'
import {
  peekControlledBrowserTarget,
  type ControlledBrowserFilledField,
  type ControlledBrowserPinnedTargetExpectation
} from './pelago-direct-browser-port'
import type { PelagoDirectExecutionGovernanceBridge } from './pelago-direct-exec-governance-helpers'
import type { ExecutionGovernanceDecision } from './pelago-direct-governance-policy'

export { buildPinnedBrowserTarget, classifyBrowserDirectToolPolicy }

export type PelagoBrowserAuditMeta = {
  toolName: string
  currentUrl?: string
  domain?: string
  ref?: string
  elementLabel?: string
}

/** Leaves room for the address and the title in the 1200 characters a sheet keeps. */
const LONGEST_FILLED_IN = 700

const AUDITED_BROWSER_TOOLS = new Set(['browser_open', 'browser_click', 'browser_type'])

function readStr(args: Record<string, unknown>, key: string): string {
  const val = args[key]
  return typeof val === 'string' ? val.trim() : ''
}

/** What goes out with the click, for whoever approves it: the entries themselves were not asked about. */
function describeFilledFields(
  fields: readonly ControlledBrowserFilledField[],
  secrets: readonly string[] | undefined
): string {
  const lines: string[] = []
  let left = LONGEST_FILLED_IN
  for (const { label, value } of fields) {
    const line = `- ${scrubAndClipBrowserText(label, secrets, 60)}: ${scrubAndClipBrowserText(value, secrets, 300)}`
    if (line.length > left) {
      break
    }
    left -= line.length
    lines.push(line)
  }
  const more = fields.length - lines.length
  return fields.length === 0
    ? ''
    : `\nFilled in:\n${lines.join('\n')}${more > 0 ? `\n(+${more} more)` : ''}`
}

/**
 * Classifies Controlled Browser tools against Company Governance Mode A/B/C & zero-trust Gate 0.
 * Read-only browsing/screenshots pass smoothly; mutating click/type actions enter Founder approval in Mode C
 * with live target URL and semantic element preview (scrubbed before clipping).
 */
export function classifyBrowserActionGovernanceGate(input: {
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
  if (!isPelagoControlledBrowserToolName(input.toolName)) {
    return null
  }
  if (!input.actsForOwner) {
    return {
      mode: 'deny',
      reason: `Controlled browser tool "${input.toolName}" is blocked on external/untrusted triggers (requires verified owner provenance).`
    }
  }
  if (
    input.webAccessPolicy &&
    !input.webAccessPolicy.enabled &&
    !hasMatterOutsideToolGrant({
      actorBotId: input.actorBotId,
      sessionId: input.sessionId,
      targetKind: 'tool_browser',
      governancePolicy: input.governancePolicy
    })
  ) {
    return {
      mode: 'deny',
      reason: webAccessDisabledReason({ subject: 'browser', useCliCommand: input.onOtherEngine === true })
    }
  }
  if (input.toolName === 'browser_open') {
    const rawUrl = readStr(input.args, 'url')
    if (!rawUrl) {
      return { mode: 'deny', reason: 'browser_open requires a non-empty string argument "url".' }
    }
    try {
      assertControlledBrowserUrlSyntactic(rawUrl, {
        domainPolicy: input.webAccessPolicy,
        enforceDomainPolicy: true,
        strictSecretPatterns: true,
        vaultSecrets: input.vaultSecrets
      })
    } catch (err) {
      return { mode: 'deny', reason: err instanceof Error ? err.message : 'Blocked browser URL.' }
    }
    return { mode: 'pass' }
  }
  if (!isPelagoControlledBrowserMutatingTool(input.toolName)) {
    return { mode: 'pass' }
  }
  const precheck = validateMutatingBrowserTargetPrecheck(input)
  if (!precheck.ok) {
    return { mode: 'deny', reason: precheck.reason }
  }
  const highRiskAction = isHighRiskIrreversibleBrowserAction({
    toolName: input.toolName,
    args: input.args,
    elementLabel: precheck.peek.element?.label,
    elementRole: precheck.peek.element?.role
  })
  // Mode C (approval) asks for every click and entry. Otherwise turning pages, following links and filling in a form
  // that is not sent yet are free; Mode A (balanced) asks for the rest, Mode B (autonomous) for what is high-risk.
  const isLook = isBrowserLook({ ...input, peek: precheck.peek })
  const requiresApproval =
    input.governancePolicy === 'approval' ||
    (!isLook && (input.governancePolicy === 'balanced' || highRiskAction))
  if (!requiresApproval) {
    return { mode: 'pass' }
  }

  const { ref, peek } = precheck
  const domain = safeBrowserDomainOf(peek.currentUrl)
  const elDesc = formatBrowserElementPreview(ref, peek, input.vaultSecrets)
  const isType = input.toolName === 'browser_type'
  const safeVal =
    isType && typeof input.args.value === 'string'
      ? scrubAndClipBrowserText(input.args.value, input.vaultSecrets, 180)
      : ''
  const submitFlag = isType && input.args.submit === true ? ' [submit]' : ''
  const actionLine = isType ? `Fill ${elDesc} = "${safeVal}"${submitFlag}` : `Click ${elDesc}`
  const safeUrl = scrubAndClipBrowserText(peek.currentUrl, input.vaultSecrets, 480)
  const safeTitle = peek.pageTitle ? scrubAndClipBrowserText(peek.pageTitle, input.vaultSecrets, 140) : ''
  const filledIn = describeFilledFields(peek.filledIn ?? [], input.vaultSecrets)
  const preview = `${actionLine}\nURL: ${safeUrl}${safeTitle ? `\nPage: ${safeTitle}` : ''}${filledIn}`

  return {
    mode: 'governance_proposal',
    action: 'exec.browser_action',
    targetId: scrubAndClipBrowserText(`${domain || 'browser'}:${elDesc}`, input.vaultSecrets, 140),
    summary: isType
      ? `Fill browser element ${elDesc} on ${domain || 'webpage'}`
      : `Click browser element ${elDesc} on ${domain || 'webpage'}`,
    irreversible: true,
    impactSummary:
      'Browser clicks and form submissions modify state on external web applications and cannot be automatically rolled back.',
    preview
  }
}

export function extractBrowserActionProposalFields(
  toolName: string,
  args: Record<string, unknown>,
  sessionId?: string
): {
  url?: string
  domain?: string
  elementLabel?: string
  elementRole?: string
  priorAnchor?: string
  pinnedTarget?: ControlledBrowserPinnedTargetExpectation
} {
  if (!isPelagoControlledBrowserToolName(toolName)) {
    return {}
  }
  if (toolName === 'browser_open') {
    const url = readStr(args, 'url')
    const domain = url ? safeBrowserDomainOf(url) : ''
    return { ...(url ? { url } : {}), ...(domain ? { domain } : {}) }
  }
  const ref = normalizeBrowserElementRef(args.ref) ?? undefined
  const peek = sessionId ? peekControlledBrowserTarget(sessionId, ref) : null
  const url = peek?.currentUrl || ''
  const domain = url ? safeBrowserDomainOf(url) : ''
  const elementLabel = peek?.element?.label?.trim() || undefined
  const elementRole = peek?.element?.role?.trim() || undefined
  const pinnedTarget = buildPinnedBrowserTarget(toolName, args, sessionId) ?? undefined
  const priorAnchor =
    url && peek?.element ? `${url}#${ref ?? ''}:${peek.element.tag}:${peek.element.label}${peek.filledIn?.length ? `:${JSON.stringify(peek.filledIn)}` : ''}` : undefined
  return {
    ...(url ? { url } : {}),
    ...(domain ? { domain } : {}),
    ...(elementLabel ? { elementLabel } : {}),
    ...(elementRole ? { elementRole } : {}),
    ...(priorAnchor ? { priorAnchor } : {}),
    ...(pinnedTarget ? { pinnedTarget } : {})
  }
}

/** Verifies live web-access policy and DOM anchor stability right after Founder approves a Mode C browser action. */
export async function verifyPostApprovalBrowserToctou(input: {
  toolName: string
  args: Record<string, unknown>
  sessionId: string
  actsForOwner: boolean
  priorAnchor?: string
  webAccessPolicy?: PelagoWebAccessPolicy
  getWebAccessPolicy?: () => Promise<PelagoWebAccessPolicy>
  vaultSecrets?: readonly string[]
}): Promise<string | null> {
  if (!isPelagoControlledBrowserToolName(input.toolName)) {
    return null
  }
  const livePolicy = input.getWebAccessPolicy
    ? await input.getWebAccessPolicy().catch(() => ({ enabled: false, allowedDomains: [], blockedDomains: [] }))
    : input.webAccessPolicy
  const postDecision = classifyBrowserActionGovernanceGate({
    toolName: input.toolName,
    args: input.args,
    sessionId: input.sessionId,
    governancePolicy: 'balanced',
    actsForOwner: input.actsForOwner,
    webAccessPolicy: livePolicy,
    vaultSecrets: input.vaultSecrets
  })
  if (postDecision?.mode === 'deny') {
    return postDecision.reason
  }
  const liveAnchor = extractBrowserActionProposalFields(input.toolName, input.args, input.sessionId).priorAnchor
  if (!input.priorAnchor || liveAnchor !== input.priorAnchor) {
    return 'Controlled browser page or target element changed while awaiting Founder approval; refusing stale action. Call browser_snapshot and retry.'
  }
  return null
}

export async function recordBrowserActionPostAudit(input: {
  bridge: PelagoDirectExecutionGovernanceBridge
  sessionId: string
  botId?: string
  toolName: string
  args: Record<string, unknown>
  approvedProposalId?: string
  secrets: readonly string[]
  outcome: { isError: boolean; interrupted?: boolean; browserAuditMeta?: PelagoBrowserAuditMeta }
}): Promise<boolean> {
  if (!isPelagoControlledBrowserToolName(input.toolName)) {
    return false
  }
  if (!AUDITED_BROWSER_TOOLS.has(input.toolName) && !input.approvedProposalId) {
    return true
  }
  const meta = input.outcome.browserAuditMeta
  const rawUrl = meta?.currentUrl ?? (input.toolName === 'browser_open' ? readStr(input.args, 'url') : '')
  const safeUrl = rawUrl ? scrubAndClipBrowserText(rawUrl, input.secrets, 400) : ''
  const domain = scrubAndClipBrowserText(meta?.domain || (rawUrl ? safeBrowserDomainOf(rawUrl) : 'browser'), input.secrets, 100)
  const ref = meta?.ref ?? normalizeBrowserElementRef(input.args.ref) ?? undefined
  const safeElLabel = meta?.elementLabel ? scrubAndClipBrowserText(meta.elementLabel, input.secrets, 120) : undefined
  const target = safeElLabel ? `${domain} · ${safeElLabel}` : ref ? `${domain} · [${ref}]` : domain
  const summary =
    input.toolName === 'browser_open'
      ? `Opened webpage ${domain}`
      : input.toolName === 'browser_type'
        ? `Filled browser element ${safeElLabel ? `"${safeElLabel}"` : `[${ref ?? ''}]`} on ${domain}`
        : `Clicked browser element ${safeElLabel ? `"${safeElLabel}"` : `[${ref ?? ''}]`} on ${domain}`
  await input.bridge.recordIrreversibleAudit({
    sessionId: input.sessionId,
    botId: input.botId,
    action: 'exec.browser_action',
    targetId: scrubAndClipBrowserText(target, input.secrets, 160),
    summary: scrubAndClipBrowserText(summary, input.secrets, 180),
    details: {
      tool: input.toolName,
      domain,
      ...(safeUrl ? { url: safeUrl } : {}),
      ...(ref ? { ref } : {}),
      ...(safeElLabel ? { elementLabel: safeElLabel } : {}),
      isError: input.outcome.isError,
      ...(input.outcome.interrupted ? { interrupted: true } : {})
    },
    approvedProposalId: input.approvedProposalId,
    extraSecrets: input.secrets
  })
  return true
}
