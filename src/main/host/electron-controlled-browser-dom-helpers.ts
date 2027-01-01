// Shared isolated-world DOM traversal helpers (open Shadow DOM + same-origin iframes + visibility/CAPTCHA checks).
export const SHARED_CONTROLLED_BROWSER_DOM_HELPERS_JS = `
  const CAPTCHA_RE = /(?:captcha|recaptcha|hcaptcha|turnstile|geetest|funcaptcha|arkose|human[-_\\s]?verif|verify[-_\\s]?human|i[-_\\s]?am[-_\\s]?not[-_\\s]?a[-_\\s]?robot|人机验证|滑动验证|安全验证|图形验证码|短信验证码)/i;
  const clean = (s, max) => String(s || '').replace(/[\\r\\n\\t]+/g, ' ').replace(/\\s+/g, ' ').trim().slice(0, max);
  const viewOf = (el) => (el && el.ownerDocument && el.ownerDocument.defaultView) || window;
  const isVisible = (el) => {
    if (!el || el.nodeType !== 1) return false;
    const view = viewOf(el);
    const style = view.getComputedStyle(el);
    if (!style || style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  };
  const labelFor = (el) => {
    const aria = el.getAttribute('aria-label');
    if (aria && aria.trim()) return clean(aria, 120);
    const labelledBy = el.getAttribute('aria-labelledby');
    const root = typeof el.getRootNode === 'function' ? el.getRootNode() : null;
    const doc = el.ownerDocument || document;
    const findById = (id) => {
      if (root && typeof root.getElementById === 'function') {
        const hit = root.getElementById(id);
        if (hit) return hit;
      }
      if (root && root !== doc && typeof root.querySelector === 'function') {
        try {
          const hit = root.querySelector('#' + CSS.escape(id));
          if (hit) return hit;
        } catch {}
      }
      return doc.getElementById(id);
    };
    if (labelledBy) {
      const parts = labelledBy.split(/\\s+/).map((id) => findById(id)?.textContent || '').filter(Boolean);
      if (parts.length) return clean(parts.join(' '), 120);
    }
    if (el.id) {
      try {
        const sel = 'label[for="' + CSS.escape(el.id) + '"]';
        const lbl =
          (root && root !== doc && typeof root.querySelector === 'function' ? root.querySelector(sel) : null) ||
          doc.querySelector(sel);
        if (lbl && lbl.textContent) return clean(lbl.textContent, 120);
      } catch {}
    }
    const parentLabel = el.closest && el.closest('label');
    if (parentLabel && parentLabel.textContent) return clean(parentLabel.textContent, 120);
    const placeholder = el.getAttribute('placeholder');
    if (placeholder && placeholder.trim()) return clean(placeholder, 120);
    const title = el.getAttribute('title');
    if (title && title.trim()) return clean(title, 120);
    const alt = el.getAttribute('alt');
    if (alt && alt.trim()) return clean(alt, 120);
    const text = el.innerText || el.textContent || el.value || '';
    return clean(text, 120);
  };
  const isPasswordControl = (el) => {
    if (!el || el.nodeType !== 1) return false;
    const tag = el.tagName.toLowerCase();
    const type = String(el.type || el.getAttribute('type') || '').toLowerCase();
    if (tag === 'input' && type === 'password') return true;
    const ac = String(el.getAttribute('autocomplete') || '').toLowerCase();
    return ac.includes('password');
  };
  const elementMetaForCaptcha = (el, label) => {
    const cls = el.getAttribute('class') || '';
    const tag = el.tagName.toLowerCase();
    const btnVal = tag === 'input' && ['button', 'submit', 'reset'].includes(String(el.type || '').toLowerCase()) ? String(el.value || '') : '';
    return [el.id || '', cls, el.getAttribute('name') || '', el.getAttribute('title') || '', el.getAttribute('aria-label') || '', el.getAttribute('placeholder') || '', btnVal, label || ''].join(' ');
  };
  const collectAccessibleRoots = () => {
    const roots = [];
    const seen = new Set();
    let crossOriginIframes = 0;
    const queue = [[document, 0]];
    while (queue.length > 0 && roots.length < 48) {
      const [root, depth] = queue.shift();
      if (!root || seen.has(root) || depth > 4) continue;
      seen.add(root);
      roots.push(root);
      try {
        const all = root.querySelectorAll('*');
        const cap = Math.min(all.length, 2500);
        for (let i = 0; i < cap && roots.length + queue.length < 64; i += 1) {
          const node = all[i];
          if (node.shadowRoot && !seen.has(node.shadowRoot)) {
            queue.push([node.shadowRoot, depth + 1]);
          }
          if (node.tagName === 'IFRAME') {
            try {
              const doc = node.contentDocument;
              if (doc && !seen.has(doc)) queue.push([doc, depth + 1]);
              else if (!doc) crossOriginIframes += 1;
            } catch {
              crossOriginIframes += 1;
            }
          }
        }
      } catch {}
    }
    return { roots, crossOriginIframes };
  };
  const hasLivePageCaptcha = () => {
    const sel = '.g-recaptcha, iframe[src*="recaptcha"], .h-captcha, iframe[src*="hcaptcha"], .cf-turnstile, iframe[src*="turnstile"], [class*="geetest"], [id*="geetest"], [data-sitekey]';
    const { roots } = collectAccessibleRoots();
    for (const root of roots) {
      try {
        if (root.querySelector(sel)) return true;
      } catch {}
    }
    return false;
  };
`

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
