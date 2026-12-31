// Isolated-world DOM semantic snapshot builder and sanitized output formatter for Controlled Browser (R2-2).
import {
  detectControlledBrowserChallenge,
  OWNER_LOGIN_ADVISORY,
  sanitizeControlledBrowserMultiline,
  sanitizeControlledBrowserSingleLine
} from '../pelago-direct/pelago-direct-browser-guard'
import { SHARED_CONTROLLED_BROWSER_DOM_HELPERS_JS } from './electron-controlled-browser-dom-helpers'

export { SHARED_CONTROLLED_BROWSER_DOM_HELPERS_JS }

export const CONTROLLED_BROWSER_ISOLATED_WORLD_ID = 998
const MAX_INTERACTIVE_REFS = 160
const DEFAULT_SNAPSHOT_MAX_CHARS = 12_000
const MAX_DOM_WALK_DEPTH = 64
const MAX_DOM_WALK_NODES = 8_000

export type RawDomSnapshotElement = {
  ref: string
  tag: string
  role: string
  label: string
  inputType?: string
  href?: string
  valuePreview?: string
  /** More of what a field holds than the page text shows, for the sheet the owner answers before a form is sent. */
  fieldValue?: string
  isInForm?: boolean
  checked?: boolean
  disabled?: boolean
  options?: string[]
  isCaptchaLike?: boolean
  isPassword?: boolean
  isPaymentField?: boolean
  isOtpField?: boolean
}

/** Shared isolated-world payment card / CVV and OTP / 2FA input detectors (ASCII-safe Unicode escapes). */
export const SENSITIVE_PAYMENT_OTP_DOM_HELPERS_JS = `
  const PAYMENT_AC_RE = /(?:^|\\s)(?:cc-number|cc-csc|cc-exp|cc-exp-month|cc-exp-year|cc-name|cc-type)(?:\\s|$)/i;
  const PAYMENT_META_RE = /(?:\\bcc[-_]?(?:num(?:ber)?|csc|exp|name|type)\\b|\\b(?:cvv|cvc|card[-_\\s]?num(?:ber)?|credit[-_\\s]?card|debit[-_\\s]?card|bank[-_\\s]?card|payment[-_\\s]?password)\\b|\\u94f6\\u884c\\u5361|\\u5361\\u53f7|\\u5b89\\u5168\\u7801|\\u652f\\u4ed8\\u5bc6\\u7801)/i;
  const OTP_AC_RE = /(?:^|\\s)one-time-code(?:\\s|$)/i;
  const OTP_META_RE = /(?:\\bone[-_]?time[-_]?code\\b|\\b(?:otp|totp|2fa|mfa|sms[-_\\s]?code|verification[-_\\s]?code|auth(?:entication)?[-_\\s]?code|security[-_\\s]?code)\\b|\\u77ed\\u4fe1\\u9a8c\\u8bc1\\u7801|\\u52a8\\u6001\\u7801|\\u52a8\\u6001\\u9a8c\\u8bc1\\u7801|\\u9a8c\\u8bc1\\u7801)/i;
  const isPaymentControl = (el, label) => {
    if (!el || el.nodeType !== 1) return false;
    const ac = String(el.getAttribute('autocomplete') || '').toLowerCase();
    if (PAYMENT_AC_RE.test(ac)) return true;
    return PAYMENT_META_RE.test(elementMetaForCaptcha(el, label));
  };
  const isOtpControl = (el, label) => {
    if (!el || el.nodeType !== 1) return false;
    const ac = String(el.getAttribute('autocomplete') || '').toLowerCase();
    if (OTP_AC_RE.test(ac)) return true;
    return OTP_META_RE.test(elementMetaForCaptcha(el, label));
  };
`

export type RawDomSnapshotResult = {
  title: string
  scrollY: number
  scrollHeight: number
  viewportHeight: number
  elements: RawDomSnapshotElement[]
  contentText: string
  iframeSrcs: string[]
  captchaMarkers: string[]
  loginWallDetected: boolean
  crossOriginIframes?: number
}

/** Isolated-world script extracting semantic DOM tree (incl. open Shadow DOM + same-origin iframes), tables, refs & CAPTCHA signals. */
export function buildControlledBrowserSnapshotScript(maxChars = DEFAULT_SNAPSHOT_MAX_CHARS): string {
  const finiteMax = Number.isFinite(maxChars) ? maxChars : DEFAULT_SNAPSHOT_MAX_CHARS
  const safeMax = Math.max(1_500, Math.min(28_000, Math.floor(finiteMax)))
  return `(() => {
    const refMap = new Map();
    globalThis.__pelagoRefMap = refMap;
    ${SHARED_CONTROLLED_BROWSER_DOM_HELPERS_JS}
    ${SENSITIVE_PAYMENT_OTP_DOM_HELPERS_JS}
    const { roots, crossOriginIframes } = collectAccessibleRoots();
    const captchaMarkerSelectors = [
      ['.g-recaptcha, iframe[src*="recaptcha"]', 'reCAPTCHA'],
      ['.h-captcha, iframe[src*="hcaptcha"]', 'hCaptcha'],
      ['.cf-turnstile, iframe[src*="turnstile"]', 'Cloudflare Turnstile'],
      ['[class*="geetest"], [id*="geetest"]', 'GeeTest CAPTCHA'],
      ['[data-sitekey]', 'CAPTCHA sitekey widget']
    ];
    const captchaMarkers = [];
    const iframeSrcSet = new Set();
    for (const root of roots) {
      for (const [sel, name] of captchaMarkerSelectors) {
        try {
          if (!captchaMarkers.includes(name) && root.querySelector(sel)) captchaMarkers.push(name);
        } catch {}
      }
      try {
        for (const f of root.querySelectorAll('iframe[src]')) {
          const s = String(f.getAttribute('src') || '').slice(0, 300);
          if (s && iframeSrcSet.size < 120) iframeSrcSet.add(s);
        }
      } catch {}
    }
    const iframeSrcs = Array.from(iframeSrcSet);

    const interactiveSel = 'a[href], button, input:not([type="hidden"]), textarea, select, summary, [contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"], [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="checkbox"], [role="radio"], [role="switch"], [role="textbox"], [role="combobox"], [role="option"]';
    const elements = [];
    let hasVisiblePassword = false;
    const seenEls = new Set();
    for (const root of roots) {
      let found = [];
      try { found = root.querySelectorAll(interactiveSel); } catch { continue; }
      for (const el of found) {
        if (elements.length >= ${MAX_INTERACTIVE_REFS}) break;
        if (seenEls.has(el) || !isVisible(el)) continue;
        seenEls.add(el);
        const tag = el.tagName.toLowerCase();
        const isPwd = isPasswordControl(el);
        const inputType = tag === 'input' ? String(el.type || el.getAttribute('type') || 'text').toLowerCase() : undefined;
        if (isPwd) hasVisiblePassword = true;
        const role = el.getAttribute('role') || (tag === 'a' ? 'link' : tag === 'button' ? 'button' : tag === 'select' ? 'combobox' : tag === 'textarea' ? 'textbox' : inputType || tag);
        const label = labelFor(el);
        const isPayment = isPaymentControl(el, label);
        const isOtp = isOtpControl(el, label);
        const ref = 'e' + (elements.length + 1);
        refMap.set(ref, el);
        const entry = { ref, tag, role, label };
        if (inputType) entry.inputType = inputType;
        if (isPwd) entry.isPassword = true;
        if (isPayment) entry.isPaymentField = true;
        if (isOtp) entry.isOtpField = true;
        if (el.disabled || el.getAttribute('aria-disabled') === 'true') entry.disabled = true;
        if (tag === 'a') {
          const href = el.getAttribute('href') || '';
          if (href && !/^javascript:/i.test(href.trim())) entry.href = clean(href, 2000);
        }
        if (el.form) entry.isInForm = true;
        if (tag === 'input' && (inputType === 'checkbox' || inputType === 'radio')) {
          entry.checked = Boolean(el.checked);
          if (el.checked) entry.fieldValue = '\\u2713';
        } else if (tag === 'input' || tag === 'textarea') {
          if (isPwd) {
            if (el.value) entry.valuePreview = '[PASSWORD_SET]';
          } else if (isPayment) {
            if (el.value) entry.valuePreview = '[PAYMENT_SET]';
          } else if (isOtp) {
            if (el.value) entry.valuePreview = '[OTP_SET]';
          } else if (inputType !== 'button' && inputType !== 'submit' && inputType !== 'reset' && typeof el.value === 'string' && el.value.trim()) {
            entry.valuePreview = clean(el.value, 80);
            entry.fieldValue = clean(el.value, 400);
          }
        } else if (tag === 'select') {
          const opts = Array.from(el.options || []).filter((o) => !o.disabled).slice(0, 20).map((o) => clean(o.text || o.value, 50));
          if (opts.length) entry.options = opts;
          const selOpt = el.selectedOptions && el.selectedOptions[0];
          if (selOpt) entry.valuePreview = entry.fieldValue = clean(selOpt.text || selOpt.value, 60);
        }
        if (CAPTCHA_RE.test(elementMetaForCaptcha(el, label))) entry.isCaptchaLike = true;
        elements.push(entry);
      }
      if (elements.length >= ${MAX_INTERACTIVE_REFS}) break;
    }

    const lines = [];
    let used = 0;
    let visited = 0;
    const pushLine = (line) => {
      if (!line || used >= ${safeMax}) return;
      const clipped = line.slice(0, Math.max(0, ${safeMax} - used));
      if (!clipped) return;
      lines.push(clipped);
      used += clipped.length + 1;
    };
    const skipTags = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'SVG', 'TEMPLATE', 'HEAD']);
    const blockTags = new Set(['DIV', 'SECTION', 'ARTICLE', 'MAIN', 'HEADER', 'FOOTER', 'NAV', 'ASIDE', 'TABLE', 'UL', 'OL', 'P', 'FORM', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'LI', 'TR', 'IFRAME']);
    const walkedBodies = new Set();
    const stack = document.body ? [[document.body, 0]] : [];
    while (stack.length > 0 && used < ${safeMax} && visited < ${MAX_DOM_WALK_NODES}) {
      const [node, depth] = stack.pop();
      visited += 1;
      if (!node || node.nodeType !== 1 || depth > ${MAX_DOM_WALK_DEPTH}) continue;
      if (skipTags.has(node.tagName) || !isVisible(node)) continue;
      if (node.tagName === 'IFRAME') {
        try {
          const fBody = node.contentDocument && node.contentDocument.body;
          if (fBody && !walkedBodies.has(fBody)) {
            walkedBodies.add(fBody);
            stack.push([fBody, depth + 1]);
          }
        } catch {}
        continue;
      }
      if (node.tagName === 'TABLE') {
        const rows = Array.from(node.querySelectorAll('tr')).slice(0, 80);
        for (const row of rows) {
          const cells = Array.from(row.children)
            .filter((c) => c.tagName === 'TH' || c.tagName === 'TD')
            .map((c) => clean(c.innerText || c.textContent || '', 120).replace(/\\|/g, '/'));
          if (cells.length) pushLine('| ' + cells.join(' | ') + ' |');
        }
        continue;
      }
      if (/^H[1-6]$/.test(node.tagName)) {
        const txt = clean(node.innerText || '', 240);
        if (txt) pushLine('#'.repeat(Math.min(3, Number(node.tagName[1]))) + ' ' + txt);
        continue;
      }
      if (node.tagName === 'LI') {
        const txt = clean(node.innerText || '', 300);
        if (txt) pushLine('- ' + txt);
        continue;
      }
      const shadowChildren = node.shadowRoot ? Array.from(node.shadowRoot.children) : [];
      const children = Array.from(node.children);
      const allChildren = shadowChildren.length > 0 ? shadowChildren.concat(children) : children;
      if (!allChildren.some((c) => blockTags.has(c.tagName) || Boolean(c.shadowRoot))) {
        const txt = clean(node.innerText || '', 400);
        if (txt) pushLine(txt);
        continue;
      }
      for (let i = allChildren.length - 1; i >= 0; i -= 1) {
        stack.push([allChildren[i], depth + 1]);
      }
    }
    let contentText = lines.join('\\n');
    if (contentText.length < 40 && document.body) {
      contentText = clean(document.body.innerText || document.body.textContent || '', ${safeMax});
    }
    const title = typeof document.title === 'string' ? clean(document.title, 200) : '';
    const loginWallDetected = hasVisiblePassword && /(?:sign\\s*in|log\\s*in|\\u767b\\u5f55|\\u767b\\u9646|\\u8d26\\u53f7|\\u5bc6\\u7801)/i.test(title + ' ' + contentText.slice(0, 1200));
    return {
      title,
      scrollY: Math.round(window.scrollY || 0),
      scrollHeight: Math.round(document.documentElement?.scrollHeight || document.body?.scrollHeight || 0),
      viewportHeight: Math.round(window.innerHeight || 800),
      elements,
      contentText,
      iframeSrcs,
      captchaMarkers,
      loginWallDetected,
      crossOriginIframes
    };
  })()`
}

function escapeQuoted(raw: string, maxLen: number): string {
  return sanitizeControlledBrowserSingleLine(raw, maxLen).replace(/"/g, "'")
}

/** Formats a raw isolated-world DOM snapshot into a compact, sanitized LLM tool output with safety advisories. */
export function formatControlledBrowserSnapshot(input: {
  url: string
  fallbackTitle: string
  raw: RawDomSnapshotResult
  subtreeFrameUrls?: readonly string[]
  blockedAssetHosts?: readonly string[]
  actionNote?: string
}): { text: string; challengeDetected: boolean; loginWallDetected: boolean } {
  const title = sanitizeControlledBrowserSingleLine(input.raw.title || input.fallbackTitle || '(untitled)', 200)
  const cleanContent = sanitizeControlledBrowserMultiline(input.raw.contentText || '')
  const allFrameUrls = Array.from(new Set([...input.raw.iframeSrcs, ...(input.subtreeFrameUrls ?? [])]))
  const challenge = detectControlledBrowserChallenge({
    url: input.url,
    title,
    visibleText: cleanContent,
    iframeSrcs: allFrameUrls,
    captchaMarkers: input.raw.captchaMarkers
  })
  const lines: string[] = []
  if (input.actionNote) {
    lines.push(`Action: ${sanitizeControlledBrowserSingleLine(input.actionNote, 240)}`)
  }
  lines.push(`Page: ${title}`)
  lines.push(`URL: ${sanitizeControlledBrowserSingleLine(input.url, 400)}`)
  lines.push(`Viewport: scrollY=${input.raw.scrollY} / ${input.raw.scrollHeight}px (height=${input.raw.viewportHeight}px)`)
  if (challenge.detected) {
    lines.push(`[HUMAN_VERIFICATION_REQUIRED] ${challenge.reason ?? 'Challenge detected.'} ${OWNER_LOGIN_ADVISORY}`)
  } else if (input.raw.loginWallDetected) {
    lines.push(`[OWNER_LOGIN_SUGGESTED] Sign-in/password form detected. ${OWNER_LOGIN_ADVISORY}`)
  }
  if (input.blockedAssetHosts && input.blockedAssetHosts.length > 0) {
    const sample = input.blockedAssetHosts.slice(0, 6).join(', ')
    lines.push(
      `[ALLOWLIST_BLOCKED_ASSETS] Subresources from ${sample} were blocked by company domain allowlist/blocklist. If this dynamic SPA looks blank or incomplete, ask the Founder to add required CDN/API host(s) to Allowed Domains.`
    )
  }
  if ((input.raw.crossOriginIframes ?? 0) > 0) {
    lines.push(
      `[CROSS_ORIGIN_IFRAME] Detected ${input.raw.crossOriginIframes} cross-origin iframe(s); interactive controls inside cross-origin frames are isolated by browser security. Use browser_screenshot to visually inspect or open the iframe URL directly if allowlisted.`
    )
  }
  lines.push('', `Interactive Elements (${input.raw.elements.length}):`)
  if (input.raw.elements.length === 0) {
    lines.push('(none visible)')
  } else {
    for (const el of input.raw.elements) {
      const safeLabel = escapeQuoted(el.label || el.role || el.tag, 100)
      const parts = [`[${el.ref}]`, el.role || el.tag, `"${safeLabel}"`]
      if (el.isPassword) { parts.push('[password-manual-only]') }
      if (el.isPaymentField) { parts.push('[payment-manual-only]') }
      if (el.isOtpField) { parts.push('[otp-manual-only]') }
      if (el.isCaptchaLike) { parts.push('[verification-blocked]') }
      if (el.disabled) { parts.push('[disabled]') }
      if (el.checked !== undefined) { parts.push(el.checked ? '[checked]' : '[unchecked]') }
      if (el.valuePreview) { parts.push(`value="${escapeQuoted(el.valuePreview, 80)}"`) }
      if (el.href) { parts.push(`href="${escapeQuoted(el.href, 140)}"`) }
      if (el.options && el.options.length > 0) {
        parts.push(`options=[${el.options.map((o) => `"${escapeQuoted(o, 40)}"`).join(', ')}]`)
      }
      lines.push(parts.join(' '))
    }
  }
  lines.push('', 'Visible Content:', cleanContent || '(empty page)')
  return {
    text: lines.join('\n'),
    challengeDetected: challenge.detected,
    loginWallDetected: Boolean(input.raw.loginWallDetected)
  }
}
