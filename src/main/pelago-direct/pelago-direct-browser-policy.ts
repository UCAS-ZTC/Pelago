// IDE policy, precheck validation & TOCTOU verification helpers for Controlled Built-in Browser tools (R2-2).
import {
  isPelagoControlledBrowserMutatingTool,
  isPelagoControlledBrowserToolName
} from '../../shared/ztc-bots/pelago-controlled-browser-contract'
import type { PelagoWebAccessPolicy } from '../../shared/ztc-bots/pelago-web-access-policy'
import { hasMatterOutsideToolGrant } from '../bots/pelago-org/pelago-matter-request-grants'
import { webAccessDisabledReason } from './pelago-cli-browser-web-gate'
import {
  assertControlledBrowserUrlSyntactic,
  isCaptchaLikeElementDescriptor,
  normalizeBrowserElementRef,
  OWNER_LOGIN_ADVISORY,
  sanitizeControlledBrowserSingleLine
} from './pelago-direct-browser-guard'
import {
  peekControlledBrowserTarget,
  type ControlledBrowserPinnedTargetExpectation,
  type ControlledBrowserTargetPeek
} from './pelago-direct-browser-port'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'
import type {
  PelagoDirectInteractionMode,
  PelagoDirectPermissionMode
} from './pelago-direct-tool-definitions'
import type { DirectToolPolicyVerdict } from './pelago-direct-tool-policy'
import { containsOutboundSecret } from './pelago-direct-web-url-guard'

const PAYMENT_FIELD_RE =
  /(?:\bcc[-_]?(?:num(?:ber)?|csc|exp(?:iry|iration)?|name|type)\b|\b(?:cvv|cvc|card[-_\s]?num(?:ber)?|credit[-_\s]?card|debit[-_\s]?card|bank[-_\s]?card|payment[-_\s]?password)\b|\u94f6\u884c\u5361|\u5361\u53f7|\u5b89\u5168\u7801|\u652f\u4ed8\u5bc6\u7801)/i

const OTP_FIELD_RE =
  /(?:\bone[-_]?time[-_]?code\b|\b(?:otp|totp|2fa|mfa|sms[-_\s]?code|verification[-_\s]?code|auth(?:entication)?[-_\s]?code|security[-_\s]?code)\b|\u77ed\u4fe1\u9a8c\u8bc1\u7801|\u52a8\u6001\u7801|\u52a8\u6001\u9a8c\u8bc1\u7801|\u9a8c\u8bc1\u7801)/i

const HIGH_RISK_ACTION_RE =
  /(?:\b(?:pay|pay\s+now|checkout|purchase|place\s+order|confirm\s+order|confirm\s+payment|approve\s+payment|transfer|wire\s+transfer|remit|withdraw|refund|delete\s+account|close\s+account|deactivate\s+account|terminate\s+account|destroy|publish\s+release)\b|\u652f\u4ed8|\u4ed8\u6b3e|\u7acb\u5373\u4ed8\u6b3e|\u786e\u8ba4\u4e0b\u5355|\u786e\u8ba4\u652f\u4ed8|\u8f6c\u8d26|\u6c47\u6b3e|\u63d0\u73b0|\u6ce8\u9500|\u5220\u9664\u8d26\u53f7|\u6c38\u4e45\u5220\u9664)/i

export function isPaymentFieldDescriptor(descriptor: string): boolean {
  return PAYMENT_FIELD_RE.test(descriptor)
}

export function isOtpFieldDescriptor(descriptor: string): boolean {
  return OTP_FIELD_RE.test(descriptor)
}

/** True when a mutating browser call submits a form or triggers a high-risk financial/account/destructive action. */
export function isHighRiskIrreversibleBrowserAction(input: {
  toolName: string
  args: Record<string, unknown>
  elementLabel?: string
  elementRole?: string
}): boolean {
  if (input.toolName === 'browser_type' && input.args.submit === true) {
    return true
  }
  const combined = `${input.elementLabel ?? ''} ${input.elementRole ?? ''}`.trim()
  return combined.length > 0 && HIGH_RISK_ACTION_RE.test(combined)
}

export function safeBrowserDomainOf(rawUrl: string): string {
  try {
    return new URL(rawUrl).host.toLowerCase()
  } catch {
    return ''
  }
}

export function scrubAndClipBrowserText(
  text: string,
  secrets: readonly string[] | undefined,
  maxLen: number
): string {
  return sanitizeControlledBrowserSingleLine(scrubDirectToolText(text, secrets ?? []), maxLen)
}

export function formatBrowserElementPreview(
  ref: string,
  peek: ControlledBrowserTargetPeek,
  secrets?: readonly string[]
): string {
  if (!peek.element) {
    return `[${ref}]`
  }
  const role = scrubAndClipBrowserText(peek.element.role || peek.element.tag, secrets, 32)
  const label = scrubAndClipBrowserText(peek.element.label, secrets, 80).replace(/"/g, "'")
  return `[${ref}] ${role} "${label}"`
}

export function validateMutatingBrowserTargetPrecheck(input: {
  toolName: string
  args: Record<string, unknown>
  sessionId?: string
  webAccessPolicy?: PelagoWebAccessPolicy
  vaultSecrets?: readonly string[]
}): { ok: true; ref: string; peek: ControlledBrowserTargetPeek } | { ok: false; reason: string } {
  const ref = normalizeBrowserElementRef(input.args.ref)
  if (!ref) {
    return {
      ok: false,
      reason: `${input.toolName} requires a valid semantic element ref (e.g. "e3") from browser_snapshot.`
    }
  }
  if (input.toolName === 'browser_type') {
    if (typeof input.args.value !== 'string') {
      return { ok: false, reason: 'browser_type requires a string argument "value".' }
    }
    if (containsOutboundSecret(input.args.value, input.vaultSecrets)) {
      return {
        ok: false,
        reason: 'Refusing browser_type because the input value appears to contain secret material.'
      }
    }
  }
  const peek = input.sessionId
    ? peekControlledBrowserTarget(input.sessionId, ref)
    : { hasOpenPage: false, currentUrl: '', pageTitle: '', challengeDetected: false, element: null }
  if (!peek.hasOpenPage || !peek.currentUrl) {
    return {
      ok: false,
      reason: 'No webpage is open in the controlled browser yet. Call browser_open(url) first.'
    }
  }
  try {
    assertControlledBrowserUrlSyntactic(peek.currentUrl, {
      domainPolicy: input.webAccessPolicy,
      enforceDomainPolicy: true,
      strictSecretPatterns: false,
      vaultSecrets: input.vaultSecrets
    })
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : 'Current browser URL is disallowed.' }
  }
  if (peek.challengeDetected) {
    return {
      ok: false,
      reason: `Refusing ${input.toolName} while a CAPTCHA or human-verification challenge is active. ${OWNER_LOGIN_ADVISORY}`
    }
  }
  if (!peek.element) {
    return {
      ok: false,
      reason: `Element [${ref}] was not found in the latest snapshot; call browser_snapshot to refresh refs.`
    }
  }
  if (peek.element.isCaptchaLike || isCaptchaLikeElementDescriptor(`${peek.element.label} ${peek.element.role}`)) {
    return {
      ok: false,
      reason: `Refusing ${input.toolName} on CAPTCHA/verification element [${ref}]. ${OWNER_LOGIN_ADVISORY}`
    }
  }
  if (input.toolName === 'browser_type' && (peek.element.isPassword || peek.element.inputType === 'password')) {
    return {
      ok: false,
      reason: `Refusing browser_type on password field [${ref}]. ${OWNER_LOGIN_ADVISORY}`
    }
  }
  const elementMeta = `${peek.element.label} ${peek.element.role} ${peek.element.inputType ?? ''}`
  if (input.toolName === 'browser_type' && (peek.element.isPaymentField || isPaymentFieldDescriptor(elementMeta))) {
    return {
      ok: false,
      reason: `Refusing browser_type on payment/card field [${ref}]. Payment details must be entered manually by the Founder in Owner Login. ${OWNER_LOGIN_ADVISORY}`
    }
  }
  if (input.toolName === 'browser_type' && (peek.element.isOtpField || isOtpFieldDescriptor(elementMeta))) {
    return {
      ok: false,
      reason: `Refusing browser_type on OTP/2FA verification code field [${ref}]. One-time codes must be entered manually by the Founder in Owner Login. ${OWNER_LOGIN_ADVISORY}`
    }
  }
  return { ok: true, ref, peek }
}

/** Builds a live DOM TOCTOU pin for approved mutating browser click/type calls. */
export function buildPinnedBrowserTarget(
  toolName: string,
  args: Record<string, unknown>,
  sessionId?: string
): ControlledBrowserPinnedTargetExpectation | null {
  if (!isPelagoControlledBrowserMutatingTool(toolName) || !sessionId) {
    return null
  }
  const ref = normalizeBrowserElementRef(args.ref)
  if (!ref) {
    return null
  }
  const peek = peekControlledBrowserTarget(sessionId, ref)
  if (!peek.hasOpenPage || !peek.currentUrl || !peek.element) {
    return null
  }
  return {
    expectedUrl: peek.currentUrl,
    expectedTag: peek.element.tag,
    expectedLabel: peek.element.label
  }
}

/** IDE/session-layer permission classifier for Controlled Browser tools (before Company Mode A/B/C gate). */
export function classifyBrowserDirectToolPolicy(
  toolName: string,
  args: Record<string, unknown>,
  ctx: {
    permissionMode: PelagoDirectPermissionMode
    interactionMode: PelagoDirectInteractionMode
    alwaysAllowed: ReadonlySet<string>
    sessionId?: string; botId?: string
    secrets?: readonly string[]
    isBotSession?: boolean
    isStructuredWorkerSession?: boolean
    actsForOwner?: boolean
    webAccessPolicy?: PelagoWebAccessPolicy
    onOtherEngine?: boolean
  }
): DirectToolPolicyVerdict | null {
  if (!isPelagoControlledBrowserToolName(toolName)) {
    return null
  }
  if (ctx.actsForOwner === false) {
    return { decision: 'deny', reason: `Controlled browser tool "${toolName}" is blocked on external/untrusted triggers (requires verified owner provenance).` }
  }
  if (ctx.webAccessPolicy && !ctx.webAccessPolicy.enabled && !hasMatterOutsideToolGrant({ actorBotId: ctx.botId, sessionId: ctx.sessionId, targetKind: 'tool_browser' })) {
    return { decision: 'deny', reason: webAccessDisabledReason({ subject: 'browser', useCliCommand: ctx.onOtherEngine === true }) }
  }
  const isMutating = isPelagoControlledBrowserMutatingTool(toolName)
  if ((ctx.interactionMode === 'plan' || ctx.interactionMode === 'ask') && isMutating) {
    return {
      decision: 'deny',
      reason:
        ctx.interactionMode === 'ask'
          ? `Read-only Ask mode: Tool "${toolName}" is disabled.`
          : `Tool "${toolName}" is disabled in Plan mode (read-only planning).`
    }
  }
  if (!isMutating) {
    return { decision: 'allow' }
  }
  if (ctx.sessionId) {
    const livePeek = peekControlledBrowserTarget(ctx.sessionId, normalizeBrowserElementRef(args.ref) ?? undefined)
    if (livePeek.hasOpenPage && livePeek.element) {
      const precheck = validateMutatingBrowserTargetPrecheck({
        toolName,
        args,
        sessionId: ctx.sessionId,
        webAccessPolicy: ctx.webAccessPolicy,
        vaultSecrets: ctx.secrets
      })
      if (!precheck.ok) {
        return { decision: 'deny', reason: precheck.reason }
      }
    }
  }
  if (
    (ctx.isBotSession === true || ctx.isStructuredWorkerSession === true) &&
    ctx.permissionMode !== 'ask'
  ) {
    return { decision: 'allow' }
  }
  if (ctx.permissionMode === 'full-access') {
    return { decision: 'allow' }
  }
  const precheck = validateMutatingBrowserTargetPrecheck({
    toolName,
    args,
    sessionId: ctx.sessionId,
    webAccessPolicy: ctx.webAccessPolicy,
    vaultSecrets: ctx.secrets
  })
  if (!precheck.ok) {
    return { decision: 'deny', reason: precheck.reason }
  }
  const { ref, peek } = precheck
  const domain = safeBrowserDomainOf(peek.currentUrl)
  const elDesc = formatBrowserElementPreview(ref, peek, ctx.secrets)
  // Never honor `alwaysAllowed` for mutating browser actions (ephemeral DOM refs change across pages/origins).
  const approvalKey = JSON.stringify(['browser_mutating_never_auto', domain, toolName, ref, Date.now()])
  const rawVal = toolName === 'browser_type' && typeof args.value === 'string' ? args.value : ''
  const scrubbedVal = rawVal ? scrubAndClipBrowserText(rawVal, ctx.secrets, 160) : ''
  const safeUrl = scrubAndClipBrowserText(peek.currentUrl, ctx.secrets, 400)
  return {
    decision: 'ask',
    approvalKey,
    title:
      toolName === 'browser_click'
        ? `Browser Click (${domain || 'webpage'}): ${elDesc}`
        : `Browser Fill (${domain || 'webpage'}): ${elDesc}`,
    detail: scrubbedVal ? `${elDesc} = "${scrubbedVal}"\nURL: ${safeUrl}` : `${elDesc}\nURL: ${safeUrl}`
  }
}

/** Runs an IDE Ask approval prompt with pre/post TOCTOU pinning for mutating browser actions. */
export async function runWithIdeAskBrowserToctouPin<
  T extends { kind: 'approved' } | { kind: 'denied'; message: string } | { kind: 'interrupted'; message: string }
>(input: {
  toolName: string
  args: Record<string, unknown>
  sessionId: string
  requestApproval: () => Promise<T>
}): Promise<T | { kind: 'approved'; pinnedBrowser: ControlledBrowserPinnedTargetExpectation } | { kind: 'denied'; message: string }> {
  const prePin = buildPinnedBrowserTarget(input.toolName, input.args, input.sessionId)
  const outcome = await input.requestApproval()
  if (outcome.kind !== 'approved' || !prePin) {
    return outcome
  }
  const postPin = buildPinnedBrowserTarget(input.toolName, input.args, input.sessionId)
  if (
    !postPin ||
    postPin.expectedUrl !== prePin.expectedUrl ||
    postPin.expectedTag !== prePin.expectedTag ||
    postPin.expectedLabel !== prePin.expectedLabel
  ) {
    return {
      kind: 'denied',
      message: 'Controlled browser page or target element changed while awaiting approval; call browser_snapshot and retry.'
    }
  }
  return { kind: 'approved', pinnedBrowser: prePin }
}
