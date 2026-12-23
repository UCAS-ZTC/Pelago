// Isolated-world click, type & scroll action scripts with live CAPTCHA, password & TOCTOU guards (R2-2).
import type { ControlledBrowserPinnedTargetExpectation } from '../pelago-direct/pelago-direct-browser-port'
import { SHARED_CONTROLLED_BROWSER_DOM_HELPERS_JS } from './electron-controlled-browser-scripts'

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
    el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
    if (typeof el.focus === 'function') el.focus();
    const rect = el.getBoundingClientRect();
    const cx = Math.round(rect.left + rect.width / 2);
    const cy = Math.round(rect.top + rect.height / 2);
    const mOpts = { bubbles: true, cancelable: true, view: window, clientX: cx, clientY: cy };
    if (typeof PointerEvent === 'function') {
      el.dispatchEvent(new PointerEvent('pointerdown', { ...mOpts, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
    }
    el.dispatchEvent(new MouseEvent('mousedown', mOpts));
    if (typeof PointerEvent === 'function') {
      el.dispatchEvent(new PointerEvent('pointerup', { ...mOpts, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
    }
    el.dispatchEvent(new MouseEvent('mouseup', mOpts));
    if (typeof el.click === 'function') {
      el.click();
    } else {
      el.dispatchEvent(new MouseEvent('click', mOpts));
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
        if (typeof HTMLFormElement.prototype.requestSubmit === 'function') {
          HTMLFormElement.prototype.requestSubmit.call(form);
        } else {
          HTMLFormElement.prototype.submit.call(form);
        }
      } catch {}
    };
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
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
      if (setter) setter.call(el, hit.value);
      else el.value = hit.value;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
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
      const proto = tag === 'textarea' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      const finalVal = ${clearJson} ? nextVal : (String(el.value || '') + nextVal);
      if (setter) setter.call(el, finalVal);
      else el.value = finalVal;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      if (${submitJson}) {
        const notPrevented = el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
        el.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
        if (notPrevented && tag !== 'textarea') submitFormSafe(el);
      }
    } else if (el.isContentEditable) {
      el.textContent = ${clearJson} ? nextVal : ((el.textContent || '') + nextVal);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      if (${submitJson}) {
        el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
        el.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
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
