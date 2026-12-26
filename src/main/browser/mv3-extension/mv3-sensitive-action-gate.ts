// Mandatory Pelago Sensitive-Action Human-Takeover Fence (AGENTS.md §2).
// Never circumvents CAPTCHA, password, payment/checkout, or OTP gates — always pauses and hands off.
import { randomUUID } from 'node:crypto'
import type {
  Mv3SensitiveActionCategory,
  Mv3SensitiveActionTakeover,
  Mv3TakeoverDecision,
  Mv3TargetInspection
} from './mv3-bridge-types'

// 100% ASCII-safe regex literals using \uXXXX escapes for non-ASCII cues (AGENTS.md §5).
const CAPTCHA_URL_OR_WIDGET_RE =
  /(?:recaptcha|hcaptcha|turnstile|challenges\.cloudflare\.com|geetest|arkoselabs|funcaptcha|bot-?challenge|\/captcha\b)/i
const CAPTCHA_TEXT_RE =
  /(?:verify you are human|i am not a robot|i'm not a robot|complete the captcha|human verification|security challenge|\u4eba\u673a\u9a8c\u8bc1|\u8bf7\u5b8c\u6210\u5b89\u5168\u9a8c\u8bc1|\u6ed1\u52a8\u62fc\u56fe)/i

const PASSWORD_CUE_RE =
  /(?:^|\b)(?:password|passwd|passcode|current-password|new-password|\u5bc6\u7801|\u767b\u5f55\u5bc6\u7801)(?:\b|$)/i

const OTP_CUE_RE =
  /(?:one-time-code|otp|totp|2fa|mfa|verification[_\s-]?code|security[_\s-]?code|sms[_\s-]?code|auth(?:enticator)?[_\s-]?code|pin[_\s-]?code|\u9a8c\u8bc1\u7801|\u52a8\u6001\u5bc6\u7801|\u5b89\u5168\u7801|\u77ed\u4fe1\u9a8c\u8bc1|\u4e8c\u6b21\u9a8c\u8bc1)/i

const PAYMENT_URL_RE =
  /(?:checkout\.stripe\.com|paypal\.com\/checkout|alipay\.com|wx\.tenpay\.com|\/checkout\b|\/payment\b|\/billing\/pay|\/order\/pay|\/cashier\b)/i
const PAYMENT_FIELD_RE =
  /(?:cc-number|cc-csc|cc-exp|card[_\s-]?number|cvv|cvc|credit[_\s-]?card|debit[_\s-]?card|billing[_\s-]?card|\u94f6\u884c\u5361|\u4fe1\u7528\u5361|\u5361\u53f7|\u5b89\u5168\u7801)/i
const PAYMENT_SUBMIT_TEXT_RE =
  /(?:pay now|place order|complete purchase|confirm payment|submit payment|buy now|authorize payment|checkout now|\u7acb\u5373\u652f\u4ed8|\u786e\u8ba4\u652f\u4ed8|\u786e\u8ba4\u4ed8\u6b3e|\u63d0\u4ea4\u8ba2\u5355|\u7acb\u5373\u8d2d\u4e70)/i

export type Mv3SensitiveActionVerdict =
  | { sensitive: false }
  | { sensitive: true; category: Mv3SensitiveActionCategory; reason: string }

function joinClean(parts: readonly (string | undefined)[]): string {
  return parts.filter((value): value is string => typeof value === 'string' && value.length > 0).join(' ')
}

/**
 * Classifies a pending browser click/type/submit target for mandatory human takeover.
 * Checked strictly BEFORE dispatching any mutating input to the MV3 extension.
 */
export function evaluateMv3SensitiveAction(
  action: 'click' | 'type' | 'submit',
  target: Mv3TargetInspection
): Mv3SensitiveActionVerdict {
  const urlAndFrames = joinClean([target.url, target.formAction, ...(target.iframeHints ?? [])])
  const fieldAttrs = joinClean([
    target.inputType,
    target.autocomplete,
    target.name,
    target.id,
    target.ariaLabel,
    target.placeholder,
    target.elementName
  ])
  const actionLabel = joinClean([target.elementName, target.text, target.ariaLabel])
  const pageText = joinClean([target.title, target.pageSnippet])

  // 1. CAPTCHA / human-verification gate (always blocks any click, type, or submit).
  if (
    CAPTCHA_URL_OR_WIDGET_RE.test(urlAndFrames) ||
    CAPTCHA_URL_OR_WIDGET_RE.test(fieldAttrs) ||
    CAPTCHA_TEXT_RE.test(actionLabel) ||
    CAPTCHA_TEXT_RE.test(pageText)
  ) {
    return {
      sensitive: true,
      category: 'captcha',
      reason:
        'CAPTCHA or human-verification challenge detected. Automation paused for explicit human takeover.'
    }
  }

  // 2. OTP / 2FA / verification code field.
  const autocompleteLower = (target.autocomplete ?? '').trim().toLowerCase()
  if (
    autocompleteLower === 'one-time-code' ||
    OTP_CUE_RE.test(fieldAttrs) ||
    (action === 'type' && OTP_CUE_RE.test(actionLabel))
  ) {
    return {
      sensitive: true,
      category: 'otp',
      reason:
        'One-time verification code (OTP / 2FA) input detected. Automation paused for founder takeover.'
    }
  }

  // 3. Password field.
  const inputTypeLower = (target.inputType ?? '').trim().toLowerCase()
  if (
    inputTypeLower === 'password' ||
    autocompleteLower.includes('password') ||
    (action === 'type' && PASSWORD_CUE_RE.test(fieldAttrs))
  ) {
    return {
      sensitive: true,
      category: 'password',
      reason:
        'Password input detected. Pelago never auto-types into password fields without explicit human takeover.'
    }
  }

  // 4. Payment / checkout page, card field, or payment submission button.
  if (
    PAYMENT_FIELD_RE.test(fieldAttrs) ||
    PAYMENT_SUBMIT_TEXT_RE.test(actionLabel) ||
    PAYMENT_URL_RE.test(urlAndFrames)
  ) {
    return {
      sensitive: true,
      category: 'payment',
      reason:
        'Payment or checkout action detected. Automation paused for explicit founder approval or human takeover.'
    }
  }

  return { sensitive: false }
}

export class Mv3SensitiveActionGateStore {
  private readonly takeovers = new Map<string, Mv3SensitiveActionTakeover>()
  private readonly approvedOnceTokens = new Set<string>()

  private approvalKey(tabId: number, action: string, ref?: string): string {
    return `${tabId}:${action}:${(ref ?? '').trim().toLowerCase()}`
  }

  consumeApprovedOnce(tabId: number, action: 'click' | 'type' | 'submit', ref?: string): boolean {
    const key = this.approvalKey(tabId, action, ref)
    if (!this.approvedOnceTokens.has(key)) {
      return false
    }
    this.approvedOnceTokens.delete(key)
    return true
  }

  recordPending(input: {
    category: Mv3SensitiveActionCategory
    reason: string
    action: 'click' | 'type' | 'submit'
    tabId: number
    ref?: string
    url: string
  }): Mv3SensitiveActionTakeover {
    const entry: Mv3SensitiveActionTakeover = {
      id: `takeover_${randomUUID().slice(0, 12)}`,
      category: input.category,
      reason: input.reason,
      action: input.action,
      tabId: input.tabId,
      ...(input.ref ? { ref: input.ref } : {}),
      url: input.url,
      createdAt: Date.now(),
      status: 'pending'
    }
    this.takeovers.set(entry.id, entry)
    this.pruneOld()
    return entry
  }

  resolve(takeoverId: string, decision: Mv3TakeoverDecision): Mv3SensitiveActionTakeover | null {
    const entry = this.takeovers.get(takeoverId)
    if (!entry) {
      return null
    }
    entry.status = decision
    entry.resolvedAt = Date.now()
    // CAPTCHA gates are NEVER auto-executed even on approve — only human_completed clears them.
    if (decision === 'approved_once' && entry.category !== 'captcha') {
      this.approvedOnceTokens.add(this.approvalKey(entry.tabId, entry.action, entry.ref))
    }
    return { ...entry }
  }

  listPending(): Mv3SensitiveActionTakeover[] {
    return [...this.takeovers.values()]
      .filter((item) => item.status === 'pending')
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((item) => ({ ...item }))
  }

  clearAll(): void {
    this.takeovers.clear()
    this.approvedOnceTokens.clear()
  }

  private pruneOld(): void {
    if (this.takeovers.size <= 50) {
      return
    }
    const entries = [...this.takeovers.entries()].sort((a, b) => a[1].createdAt - b[1].createdAt)
    for (const [id] of entries.slice(0, -50)) {
      this.takeovers.delete(id)
    }
  }
}
