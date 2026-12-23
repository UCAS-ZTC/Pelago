// Isolated-world semantic DOM snapshot script & output formatter for Controlled Browser (R2-2).
import {
  detectControlledBrowserChallenge,
  isCaptchaLikeElementDescriptor,
  OWNER_LOGIN_ADVISORY,
  sanitizeControlledBrowserMultiline,
  sanitizeControlledBrowserSingleLine
} from '../pelago-direct/pelago-direct-browser-guard'
import type { ControlledBrowserElementPreview } from '../pelago-direct/pelago-direct-browser-port'

export const CONTROLLED_BROWSER_ISOLATED_WORLD_ID = 998
const MAX_INTERACTIVE_REFS = 160
const DEFAULT_SNAPSHOT_MAX_CHARS = 12_000
const MAX_DOM_WALK_DEPTH = 64
const MAX_DOM_WALK_NODES = 8_000

export type RawBrowserElementEntry = ControlledBrowserElementPreview & {
  valuePreview?: string
  checked?: boolean
  disabled?: boolean
  options?: string[]
}

export type RawDomSnapshotResult = {
  title: string
  scrollY: number
  scrollHeight: number
  viewportHeight: number
  elements: RawBrowserElementEntry[]
  contentText: string
  iframeSrcs: string[]
  captchaMarkers: string[]
  loginWallDetected: boolean
}

export const SHARED_CONTROLLED_BROWSER_DOM_HELPERS_JS = `
  const clean = (s, max) => String(s || '').replace(/[\\u200B-\\u200F\\u202A-\\u202E\\u2066-\\u2069\\r\\n\\t]+/g, ' ').replace(/\\s+/g, ' ').trim().slice(0, max);
  const isVisible = (el) => {
    if (!el || el.nodeType !== 1) return false;
    if (el.hidden || el.hasAttribute('hidden') || el.getAttribute('aria-hidden') === 'true') return false;
    const st = window.getComputedStyle(el);
    if (!st || st.display === 'none' || st.visibility === 'hidden' || st.opacity === '0') return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0.5 && rect.height > 0.5;
  };
  const isPasswordControl = (el) => {
    if (!el || el.nodeType !== 1) return false;
    const tag = el.tagName.toLowerCase();
    if (tag === 'input') {
      const t = String(el.type || el.getAttribute('type') || '').toLowerCase();
      if (t === 'password') return true;
      const ac = String(el.getAttribute('autocomplete') || '').toLowerCase();
      if (ac.includes('password')) return true;
    }
    const sec = window.getComputedStyle(el)?.getPropertyValue('-webkit-text-security') || '';
    return Boolean(sec && sec !== 'none');
  };
  const CAPTCHA_RE = /(?:recaptcha|hcaptcha|cf-turnstile|turnstile|geetest|arkose|funcaptcha|datadome|perimeterx|aws-waf|captcha|verify\\s+you\\s+are\\s+human|i['’]?m\\s+not\\s+a\\s+robot|滑块验证|人机验证|图形验证码|安全验证|验证码)/i;
  const labelFor = (el) => {
    const aria = el.getAttribute('aria-label');
    if (aria && aria.trim()) return clean(aria, 100);
    const labelledBy = el.getAttribute('aria-labelledby');
    if (labelledBy) {
      const parts = labelledBy.split(/\\s+/).map((id) => document.getElementById(id)?.innerText || '').join(' ');
      if (parts.trim()) return clean(parts, 100);
    }
    if (el.id) {
      try {
        const lbl = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
        if (lbl && lbl.innerText) return clean(lbl.innerText, 100);
      } catch {}
    }
    const wrapLabel = el.closest('label');
    if (wrapLabel && wrapLabel.innerText) return clean(wrapLabel.innerText, 100);
    const ph = el.getAttribute('placeholder');
    if (ph && ph.trim()) return clean(ph, 100);
    const title = el.getAttribute('title');
    if (title && title.trim()) return clean(title, 100);
    const txt = el.innerText || el.textContent || '';
    if (txt.trim()) return clean(txt, 100);
    const tag = el.tagName.toLowerCase();
    const inputType = tag === 'input' ? String(el.type || el.getAttribute('type') || 'text').toLowerCase() : '';
    if (tag === 'input' && (inputType === 'button' || inputType === 'submit' || inputType === 'reset') && typeof el.value === 'string' && el.value.trim()) {
      return clean(el.value, 80);
    }
    const name = el.getAttribute('name');
    return name ? clean(name, 80) : tag;
  };
  const elementMetaForCaptcha = (el, label) => {
    const cls = el.getAttribute('class') || '';
    const tag = el.tagName.toLowerCase();
    const btnVal = tag === 'input' && ['button', 'submit', 'reset'].includes(String(el.type || '').toLowerCase()) ? String(el.value || '') : '';
    return [el.id || '', cls, el.getAttribute('name') || '', el.getAttribute('title') || '', el.getAttribute('aria-label') || '', el.getAttribute('placeholder') || '', btnVal, label || ''].join(' ');
  };
  const hasLivePageCaptcha = () => {
    const sel = '.g-recaptcha, iframe[src*="recaptcha"], .h-captcha, iframe[src*="hcaptcha"], .cf-turnstile, iframe[src*="turnstile"], [class*="geetest"], [id*="geetest"], [data-sitekey]';
    return Boolean(document.querySelector(sel));
  };
`

/** Isolated-world script extracting semantic DOM tree, tables, refs (`e1`..`eN`) & CAPTCHA/login signals. */
export function buildControlledBrowserSnapshotScript(maxChars = DEFAULT_SNAPSHOT_MAX_CHARS): string {
  const finiteMax = Number.isFinite(maxChars) ? maxChars : DEFAULT_SNAPSHOT_MAX_CHARS
  const safeMax = Math.max(1_500, Math.min(28_000, Math.floor(finiteMax)))
  return `(() => {
    const refMap = new Map();
    globalThis.__pelagoRefMap = refMap;
    ${SHARED_CONTROLLED_BROWSER_DOM_HELPERS_JS}
    const captchaMarkerSelectors = [
      ['.g-recaptcha, iframe[src*="recaptcha"]', 'reCAPTCHA'],
      ['.h-captcha, iframe[src*="hcaptcha"]', 'hCaptcha'],
      ['.cf-turnstile, iframe[src*="turnstile"]', 'Cloudflare Turnstile'],
      ['[class*="geetest"], [id*="geetest"]', 'GeeTest CAPTCHA'],
      ['[data-sitekey]', 'CAPTCHA sitekey widget']
    ];
    const captchaMarkers = [];
    for (const [sel, name] of captchaMarkerSelectors) {
      if (document.querySelector(sel)) captchaMarkers.push(name);
    }
    const iframeSrcs = Array.from(document.querySelectorAll('iframe[src]'))
      .map((f) => String(f.getAttribute('src') || '').slice(0, 300))
      .filter(Boolean)
      .slice(0, 120);

    const interactiveSel = 'a[href], button, input:not([type="hidden"]), textarea, select, summary, [contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"], [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="checkbox"], [role="radio"], [role="switch"], [role="textbox"], [role="combobox"], [role="option"]';
    const elements = [];
    let hasVisiblePassword = false;
    const seenEls = new Set();
    for (const el of document.querySelectorAll(interactiveSel)) {
      if (elements.length >= ${MAX_INTERACTIVE_REFS}) break;
      if (seenEls.has(el) || !isVisible(el)) continue;
      seenEls.add(el);
      const tag = el.tagName.toLowerCase();
      const isPwd = isPasswordControl(el);
      const inputType = tag === 'input' ? String(el.type || el.getAttribute('type') || 'text').toLowerCase() : undefined;
      if (isPwd) hasVisiblePassword = true;
      const role = el.getAttribute('role') || (tag === 'a' ? 'link' : tag === 'button' ? 'button' : tag === 'select' ? 'combobox' : tag === 'textarea' ? 'textbox' : inputType || tag);
      const label = labelFor(el);
      const ref = 'e' + (elements.length + 1);
      refMap.set(ref, el);
      const entry = { ref, tag, role, label };
      if (inputType) entry.inputType = inputType;
      if (isPwd) entry.isPassword = true;
      if (el.disabled || el.getAttribute('aria-disabled') === 'true') entry.disabled = true;
      if (tag === 'a') {
        const href = el.getAttribute('href') || '';
        if (href && !/^javascript:/i.test(href.trim())) entry.href = clean(href, 180);
      }
      if (tag === 'input' && (inputType === 'checkbox' || inputType === 'radio')) {
        entry.checked = Boolean(el.checked);
      } else if (tag === 'input' || tag === 'textarea') {
        if (isPwd) {
          if (el.value) entry.valuePreview = '[PASSWORD_SET]';
        } else if (inputType !== 'button' && inputType !== 'submit' && inputType !== 'reset' && typeof el.value === 'string' && el.value.trim()) {
          entry.valuePreview = clean(el.value, 80);
        }
      } else if (tag === 'select') {
        const opts = Array.from(el.options || []).filter((o) => !o.disabled).slice(0, 20).map((o) => clean(o.text || o.value, 50));
        if (opts.length) entry.options = opts;
        const selOpt = el.selectedOptions && el.selectedOptions[0];
        if (selOpt) entry.valuePreview = clean(selOpt.text || selOpt.value, 60);
      }
      if (CAPTCHA_RE.test(elementMetaForCaptcha(el, label))) entry.isCaptchaLike = true;
      elements.push(entry);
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
    const blockTags = new Set(['DIV', 'SECTION', 'ARTICLE', 'MAIN', 'HEADER', 'FOOTER', 'NAV', 'ASIDE', 'TABLE', 'UL', 'OL', 'P', 'FORM', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'LI', 'TR']);
    const stack = document.body ? [[document.body, 0]] : [];
    while (stack.length > 0 && used < ${safeMax} && visited < ${MAX_DOM_WALK_NODES}) {
      const [node, depth] = stack.pop();
      visited += 1;
      if (!node || node.nodeType !== 1 || depth > ${MAX_DOM_WALK_DEPTH}) continue;
      if (skipTags.has(node.tagName) || !isVisible(node)) continue;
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
      const children = Array.from(node.children);
      if (!children.some((c) => blockTags.has(c.tagName))) {
        const txt = clean(node.innerText || '', 400);
        if (txt) pushLine(txt);
        continue;
      }
      for (let i = children.length - 1; i >= 0; i -= 1) {
        stack.push([children[i], depth + 1]);
      }
    }
    let contentText = lines.join('\\n');
    if (contentText.length < 40 && document.body) {
      contentText = clean(document.body.innerText || document.body.textContent || '', ${safeMax});
    }
    const title = typeof document.title === 'string' ? clean(document.title, 200) : '';
    const loginWallDetected = hasVisiblePassword && /(?:sign\\s*in|log\\s*in|登录|登陆|账号|密码)/i.test(title + ' ' + contentText.slice(0, 1200));
    return {
      title,
      scrollY: Math.round(window.scrollY || 0),
      scrollHeight: Math.round(document.documentElement?.scrollHeight || document.body?.scrollHeight || 0),
      viewportHeight: Math.round(window.innerHeight || 800),
      elements,
      contentText,
      iframeSrcs,
      captchaMarkers,
      loginWallDetected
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
  lines.push(`URL: ${sanitizeControlledBrowserSingleLine(input.url, 500)}`)
  lines.push(`Title: ${title}`)
  lines.push(
    `Viewport: scrollY=${input.raw.scrollY}px / totalHeight=${input.raw.scrollHeight}px (viewport=${input.raw.viewportHeight}px)`
  )
  if (challenge.detected) {
    lines.push(`[HUMAN_VERIFICATION_REQUIRED] ${challenge.reason} ${OWNER_LOGIN_ADVISORY}`)
  } else if (input.raw.loginWallDetected) {
    lines.push(`[OWNER_LOGIN_SUGGESTED] This page appears to require account login. ${OWNER_LOGIN_ADVISORY}`)
  }
  lines.push('')
  lines.push(`Interactive Elements (${input.raw.elements.length}):`)
  if (input.raw.elements.length === 0) {
    lines.push('(none visible)')
  } else {
    for (const el of input.raw.elements) {
      const safeLabel = escapeQuoted(el.label, 100)
      const safeRole = escapeQuoted(el.role, 32)
      const blockedTag =
        el.isCaptchaLike || isCaptchaLikeElementDescriptor(`${safeLabel} ${safeRole}`)
          ? ' [CAPTCHA_BLOCKED]'
          : el.isPassword
            ? ' [OWNER_LOGIN_ONLY]'
            : ''
      const extras: string[] = []
      if (el.valuePreview) { extras.push(`value="${escapeQuoted(el.valuePreview, 80)}"`) }
      if (el.checked !== undefined) { extras.push(el.checked ? 'checked' : 'unchecked') }
      if (el.disabled) { extras.push('disabled') }
      if (el.options && el.options.length > 0) {
        extras.push(`options=[${el.options.slice(0, 8).map((o) => escapeQuoted(o, 40)).join(', ')}]`)
      }
      if (el.href) { extras.push(`href=${sanitizeControlledBrowserSingleLine(el.href, 180)}`) }
      const suffix = extras.length > 0 ? ` (${extras.join('; ')})` : ''
      lines.push(`[${el.ref}] ${safeRole} "${safeLabel}"${suffix}${blockedTag}`)
    }
  }
  lines.push('')
  lines.push('Page Content:')
  lines.push(cleanContent || '(empty page)')
  return { text: lines.join('\n'), challengeDetected: challenge.detected, loginWallDetected: input.raw.loginWallDetected }
}
