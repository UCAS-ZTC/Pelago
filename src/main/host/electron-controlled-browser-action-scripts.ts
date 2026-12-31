// Isolated-world click, type & scroll action scripts with live CAPTCHA, password & TOCTOU guards (R2-2).
import type { ControlledBrowserPinnedTargetExpectation } from '../pelago-direct/pelago-direct-browser-port'
import {
  SENSITIVE_PAYMENT_OTP_DOM_HELPERS_JS,
  SHARED_CONTROLLED_BROWSER_DOM_HELPERS_JS
} from './electron-controlled-browser-dom-helpers'

export type RawActionResult = {
  ok: boolean
  error?: string
  elementLabel?: string
  tag?: string
  captchaBlocked?: boolean
  toctouDrift?: boolean
  scrollY?: number
  scrollHeight?: number
  viewportHeight?: number
}

/** Isolated-world script clicking an element by ref with live visibility, CAPTCHA, password & TOCTOU guards. */
export function buildControlledBrowserClickScript(
  ref: string,
  pinned?: ControlledBrowserPinnedTargetExpectation
): string {
  const refJson = JSON.stringify(ref)
  const expTag = JSON.stringify(pinned?.expectedTag ?? null)
  const expLabel = JSON.stringify(pinned?.expectedLabel ?? null)
  return `(() => {
    ${SHARED_CONTROLLED_BROWSER_DOM_HELPERS_JS}
    if (hasLivePageCaptcha()) {
      return { ok: false, captchaBlocked: true, error: 'Refused to click while a CAPTCHA or human-verification widget is present on the page.' };
    }
    const map = globalThis.__pelagoRefMap;
    const el = map && map.get(${refJson});
    if (!el || !el.isConnected || !isVisible(el)) {
      return { ok: false, error: 'Element ' + ${refJson} + ' is no longer visible or present; call browser_snapshot to refresh element refs.' };
    }
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') {
      return { ok: false, error: 'Element ' + ${refJson} + ' is disabled.' };
    }
    const tag = el.tagName.toLowerCase();
    const label = isPasswordControl(el) ? '[password field]' : labelFor(el);
    if (${expTag} && tag !== ${expTag}) {
      return { ok: false, toctouDrift: true, error: 'Element ' + ${refJson} + ' changed type before click; call browser_snapshot and retry.' };
    }
    if (${expLabel} && label !== ${expLabel}) {
      return { ok: false, toctouDrift: true, error: 'Element ' + ${refJson} + ' label changed before click; call browser_snapshot and retry.' };
    }
    if (CAPTCHA_RE.test(elementMetaForCaptcha(el, label))) {
      return { ok: false, captchaBlocked: true, error: 'Refused to click CAPTCHA or human-verification control ' + ${refJson} + '.' };
    }
    const view = viewOf(el);
    el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
    if (typeof el.focus === 'function') el.focus();
    const rect = el.getBoundingClientRect();
    const cx = Math.round(rect.left + rect.width / 2);
    const cy = Math.round(rect.top + rect.height / 2);
    const mOpts = { bubbles: true, cancelable: true, view, clientX: cx, clientY: cy };
    if (typeof view.PointerEvent === 'function') {
      el.dispatchEvent(new view.PointerEvent('pointerdown', { ...mOpts, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
    }
    el.dispatchEvent(new view.MouseEvent('mousedown', mOpts));
    if (typeof view.PointerEvent === 'function') {
      el.dispatchEvent(new view.PointerEvent('pointerup', { ...mOpts, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
    }
    el.dispatchEvent(new view.MouseEvent('mouseup', mOpts));
    if (typeof el.click === 'function') {
      el.click();
    } else {
      el.dispatchEvent(new view.MouseEvent('click', mOpts));
    }
    return { ok: true, elementLabel: label, tag };
  })()`
}

/** Isolated-world script filling text, selecting `<select>`, or toggling checkboxes with strict password/CAPTCHA/form guards. */
export function buildControlledBrowserTypeScript(input: {
  ref: string
  value: string
  submit: boolean
  clearFirst: boolean
  pinned?: ControlledBrowserPinnedTargetExpectation
}): string {
  const refJson = JSON.stringify(input.ref)
  const valJson = JSON.stringify(input.value)
  const submitJson = JSON.stringify(input.submit)
  const clearJson = JSON.stringify(input.clearFirst)
  const expTag = JSON.stringify(input.pinned?.expectedTag ?? null)
  const expLabel = JSON.stringify(input.pinned?.expectedLabel ?? null)
  return `(() => {
    ${SHARED_CONTROLLED_BROWSER_DOM_HELPERS_JS}
    ${SENSITIVE_PAYMENT_OTP_DOM_HELPERS_JS}
    if (hasLivePageCaptcha()) {
      return { ok: false, captchaBlocked: true, error: 'Refused to type while a CAPTCHA or human-verification widget is present on the page.' };
    }
    const map = globalThis.__pelagoRefMap;
    const el = map && map.get(${refJson});
    if (!el || !el.isConnected || !isVisible(el)) {
      return { ok: false, error: 'Element ' + ${refJson} + ' is no longer visible or present; call browser_snapshot to refresh element refs.' };
    }
    if (el.disabled || el.readOnly || el.getAttribute('aria-disabled') === 'true') {
      return { ok: false, error: 'Element ' + ${refJson} + ' is disabled or read-only.' };
    }
    if (isPasswordControl(el)) {
      return { ok: false, captchaBlocked: true, error: 'Refused to type into password input ' + ${refJson} + '. Passwords must be entered manually by the Founder in Owner Login.' };
    }
    const tag = el.tagName.toLowerCase();
    const label = labelFor(el);
    if (isPaymentControl(el, label)) {
      return { ok: false, captchaBlocked: true, error: 'Refused to type into payment/card input ' + ${refJson} + '. Payment details must be entered manually by the Founder in Owner Login.' };
    }
    if (isOtpControl(el, label)) {
      return { ok: false, captchaBlocked: true, error: 'Refused to type into OTP/2FA verification input ' + ${refJson} + '. One-time codes must be entered manually by the Founder in Owner Login.' };
    }
    if (${expTag} && tag !== ${expTag}) {
      return { ok: false, toctouDrift: true, error: 'Element ' + ${refJson} + ' changed type before fill; call browser_snapshot and retry.' };
    }
    if (${expLabel} && label !== ${expLabel}) {
      return { ok: false, toctouDrift: true, error: 'Element ' + ${refJson} + ' label changed before fill; call browser_snapshot and retry.' };
    }
    if (CAPTCHA_RE.test(elementMetaForCaptcha(el, label))) {
      return { ok: false, captchaBlocked: true, error: 'Refused to type into CAPTCHA or verification input ' + ${refJson} + '.' };
    }
    const submitFormSafe = (target) => {
      const form = target.form || target.closest('form');
      if (!form) return;
      try {
        const formProto = (viewOf(form).HTMLFormElement || HTMLFormElement).prototype;
        if (typeof formProto.requestSubmit === 'function') {
          formProto.requestSubmit.call(form);
        } else {
          formProto.submit.call(form);
        }
      } catch {}
    };
    const view = viewOf(el);
    const doc = el.ownerDocument || document;
    el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
    if (typeof el.focus === 'function') el.focus();
    const nextVal = ${valJson};
    if (tag === 'select') {
      const targetLower = nextVal.trim().toLowerCase();
      if (!targetLower) return { ok: false, error: 'Select option value cannot be empty for ' + ${refJson} + '.' };
      const opts = Array.from(el.options || []).filter((o) => !o.disabled);
      const hit =
        opts.find((o) => o.value === nextVal) ||
        opts.find((o) => String(o.text || '').trim().toLowerCase() === targetLower) ||
        opts.find((o) => String(o.text || '').trim().toLowerCase().includes(targetLower));
      if (!hit) return { ok: false, error: 'Option "' + clean(nextVal, 60) + '" not found in select ' + ${refJson} + '.' };
      const setter = Object.getOwnPropertyDescriptor(view.HTMLSelectElement.prototype, 'value')?.set;
      if (setter) setter.call(el, hit.value);
      else el.value = hit.value;
      el.dispatchEvent(new view.Event('input', { bubbles: true }));
      el.dispatchEvent(new view.Event('change', { bubbles: true }));
      if (${submitJson}) submitFormSafe(el);
    } else if (tag === 'input' && (el.type === 'checkbox' || el.type === 'radio')) {
      const want = !/^(?:false|0|no|off|unchecked)$/i.test(nextVal.trim());
      if (el.type === 'radio' && !want) {
        return { ok: false, error: 'Radio buttons cannot be unchecked directly; select another radio option instead.' };
      }
      if (Boolean(el.checked) !== want) el.click();
    } else if (tag === 'input' && ['file', 'submit', 'button', 'reset', 'image'].includes(String(el.type || '').toLowerCase())) {
      return { ok: false, error: 'Input ' + ${refJson} + ' (type="' + el.type + '") cannot be filled with browser_type; use browser_click for buttons.' };
    } else if (tag === 'input' || tag === 'textarea') {
      const proto = tag === 'textarea' ? view.HTMLTextAreaElement.prototype : view.HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      const finalVal = ${clearJson} ? nextVal : (String(el.value || '') + nextVal);
      if (setter) setter.call(el, finalVal);
      else el.value = finalVal;
      el.dispatchEvent(new view.Event('input', { bubbles: true }));
      el.dispatchEvent(new view.Event('change', { bubbles: true }));
      if (${submitJson}) {
        const notPrevented = el.dispatchEvent(new view.KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
        el.dispatchEvent(new view.KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
        if (notPrevented && tag !== 'textarea') submitFormSafe(el);
      }
    } else if (el.isContentEditable) {
      let inserted = false;
      try {
        const sel = view.getSelection && view.getSelection();
        if (sel) {
          const range = doc.createRange();
          range.selectNodeContents(el);
          if (!${clearJson}) range.collapse(false);
          sel.removeAllRanges();
          sel.addRange(range);
        }
        if (typeof doc.execCommand === 'function') {
          inserted = doc.execCommand('insertText', false, nextVal);
        }
      } catch {}
      if (!inserted) {
        el.textContent = ${clearJson} ? nextVal : ((el.textContent || '') + nextVal);
        el.dispatchEvent(new view.Event('input', { bubbles: true }));
      }
      if (${submitJson}) {
        el.dispatchEvent(new view.KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
        el.dispatchEvent(new view.KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
      }
    } else {
      return { ok: false, error: 'Element ' + ${refJson} + ' (<' + tag + '>) is not a text input, select, checkbox, or editable control.' };
    }
    return { ok: true, elementLabel: label, tag };
  })()`
}

/** Isolated-world script scrolling the viewport or bringing a semantic ref into view. */
export function buildControlledBrowserScrollScript(input: {
  direction: 'down' | 'up' | 'top' | 'bottom'
  pixels?: number
  ref?: string
}): string {
  const dirJson = JSON.stringify(input.direction)
  const pxJson = JSON.stringify(input.pixels ?? null)
  const refJson = JSON.stringify(input.ref ?? null)
  return `(() => {
    const ref = ${refJson};
    if (ref) {
      const el = globalThis.__pelagoRefMap && globalThis.__pelagoRefMap.get(ref);
      if (!el || !el.isConnected) {
        return { ok: false, error: 'Element ' + ref + ' not found; call browser_snapshot to refresh refs.' };
      }
      el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
    } else {
      const dir = ${dirJson};
      const delta = typeof ${pxJson} === 'number' && Number.isFinite(${pxJson}) ? Math.max(80, Math.min(4000, ${pxJson})) : Math.round((window.innerHeight || 800) * 0.8);
      const docScrollable = (document.documentElement?.scrollHeight || document.body?.scrollHeight || 0) > (window.innerHeight || 800) + 12;
      let targetContainer = null;
      if (!docScrollable) {
        let bestArea = 0;
        const candidates = Array.from(document.querySelectorAll('main, [role="main"], section, div')).slice(0, 800);
        for (const c of candidates) {
          if (c.scrollHeight <= c.clientHeight + 24 || c.clientHeight < 120) continue;
          const st = window.getComputedStyle(c);
          if (st.overflowY !== 'auto' && st.overflowY !== 'scroll' && st.overflowY !== 'overlay') continue;
          const area = c.clientWidth * c.clientHeight;
          if (area > bestArea) { bestArea = area; targetContainer = c; }
        }
      }
      if (targetContainer) {
        if (dir === 'top') targetContainer.scrollTop = 0;
        else if (dir === 'bottom') targetContainer.scrollTop = targetContainer.scrollHeight;
        else if (dir === 'up') targetContainer.scrollTop = Math.max(0, targetContainer.scrollTop - delta);
        else targetContainer.scrollTop = Math.min(targetContainer.scrollHeight, targetContainer.scrollTop + delta);
        return {
          ok: true,
          scrollY: Math.round(targetContainer.scrollTop || 0),
          scrollHeight: Math.round(targetContainer.scrollHeight || 0),
          viewportHeight: Math.round(targetContainer.clientHeight || 800)
        };
      }
      if (dir === 'top') window.scrollTo(0, 0);
      else if (dir === 'bottom') window.scrollTo(0, document.documentElement?.scrollHeight || document.body?.scrollHeight || 0);
      else if (dir === 'up') window.scrollBy(0, -delta);
      else window.scrollBy(0, delta);
    }
    return {
      ok: true,
      scrollY: Math.round(window.scrollY || 0),
      scrollHeight: Math.round(document.documentElement?.scrollHeight || document.body?.scrollHeight || 0),
      viewportHeight: Math.round(window.innerHeight || 800)
    };
  })()`
}
