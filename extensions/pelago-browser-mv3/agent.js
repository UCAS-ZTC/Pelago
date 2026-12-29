// Agent action runner with:
// - OOPIF frame offset + Shadow DOM hit-test occlusion detection
// - OUTCOME_UNKNOWN anti-double-click protection
// - Pre-action target inspection for Pelago's Sensitive-Action Gate
// - Strict "Your Tabs Stay Yours" isolation + 20s idle auto-detach

import {
  attach,
  clearUserStopped,
  fault,
  read,
  releaseAll,
  send,
  settle,
  state,
  stopByUser,
  waitLoad,
} from "./cdp.js";
import { clickAt, pressKey, scrollWheel, typeText } from "./input.js";
import { captureBackgroundSafe } from "./screenshot-capture.js";
import { assertPelagoOwnedTab } from "./remote-control.js";
import { findElement, takeSnapshot } from "./snapshot.js";
import {
  assignToPelagoGroup,
  listBrowserTabs,
  openAgentTab,
  resolveAgentTab,
  sessionNotes,
} from "./tabs-isolation.js";

const MODIFIER_BITS = { Alt: 1, Control: 2, Ctrl: 2, Meta: 4, Command: 4, Cmd: 4, Shift: 8 };
const SHADOW_OCCLUSION_CHECK_FN = `function(x, y) {
  if (this.ownerDocument && this.ownerDocument.defaultView !== window.top) return "";
  const deepPoint = (root, px, py) => {
    let hit = root && root.elementFromPoint ? root.elementFromPoint(px, py) : null;
    let guard = 0;
    while (hit && hit.shadowRoot && guard++ < 12) {
      if (hit === this || (this.contains && this.contains(hit))) return this;
      const inner = hit.shadowRoot.elementFromPoint(px, py);
      if (!inner || inner === hit) break;
      hit = inner;
    }
    return hit;
  };
  const hit = deepPoint(document, x, y);
  if (!hit) return "outside";
  if (hit === this || (this.contains && this.contains(hit))) return "";
  if (hit.contains && hit.contains(this) && hit.tagName === "LABEL") return "";
  const label = (hit.innerText || hit.getAttribute("aria-label") || "").trim().slice(0, 60);
  const idPart = hit.id ? "#" + hit.id : "";
  return "<" + hit.tagName.toLowerCase() + idPart + ">" + (label ? " \\"" + label + "\\"" : "");
}`;

export const INSPECT_TARGET_FN = `function() {
  const collectDeepIframes = (root, out, budget) => {
    if (!root || out.length >= 20 || budget.left <= 0) return;
    const queue = [root];
    while (queue.length > 0 && out.length < 20 && budget.left > 0) {
      const cur = queue.shift();
      budget.left -= 1;
      if (!cur) continue;
      if (cur.tagName === "IFRAME") {
        const hint = (cur.getAttribute("src") || cur.src || cur.title || cur.id || "").trim().slice(0, 200);
        if (hint) out.push(hint);
      }
      if (cur.shadowRoot) queue.push(cur.shadowRoot);
      const children = cur.children || cur.childNodes || [];
      for (let i = 0; i < children.length && budget.left > 0; i++) {
        const child = children[i];
        if (child && child.nodeType === 1) queue.push(child);
      }
    }
  };
  const collectSubtreeNodes = (root) => {
    const nodes = [];
    const queue = root ? [root] : [];
    let guard = 0;
    while (queue.length > 0 && guard++ < 250) {
      const cur = queue.shift();
      if (!cur || cur.nodeType !== 1) continue;
      nodes.push(cur);
      if (cur.shadowRoot) {
        for (const ch of cur.shadowRoot.children || []) queue.push(ch);
      }
      for (const ch of cur.children || []) queue.push(ch);
    }
    return nodes;
  };
  const joinUnique = (vals, maxLen) => {
    const seen = new Set();
    const out = [];
    for (const v of vals) {
      const s = String(v || "").trim();
      if (s && !seen.has(s)) { seen.add(s); out.push(s); }
    }
    return out.join(" ").slice(0, maxLen);
  };
  const el = this && this.nodeType === 1 ? this : null;
  const nodes = el ? collectSubtreeNodes(el) : [];
  const types = nodes.map((n) => (n.getAttribute && (n.getAttribute("type") || "")) || "").filter(Boolean);
  const inputType = types.find((t) => t.toLowerCase() === "password") || types[0] || "";
  const autocompletes = nodes.map((n) => (n.getAttribute && (n.getAttribute("autocomplete") || "")) || "").filter(Boolean);
  const autocomplete =
    autocompletes.find((a) => a.toLowerCase() === "one-time-code") ||
    autocompletes.find((a) => a.toLowerCase().includes("password")) ||
    joinUnique(autocompletes, 120);
  const form = el && el.closest ? el.closest("form") : null;
  const iframes = [];
  collectDeepIframes(document.documentElement || document, iframes, { left: 2500 });
  const pageText = (document.body ? document.body.innerText : "").slice(0, 4000);
  return {
    url: location.href,
    title: document.title || "",
    tagName: el ? (el.tagName || "").toLowerCase() : "",
    inputType,
    autocomplete,
    name: joinUnique(nodes.map((n) => (n.getAttribute && n.getAttribute("name")) || ""), 160),
    id: joinUnique(nodes.map((n) => n.id || ""), 160),
    ariaLabel: joinUnique(nodes.map((n) => (n.getAttribute && n.getAttribute("aria-label")) || ""), 200),
    placeholder: joinUnique(nodes.map((n) => (n.getAttribute && n.getAttribute("placeholder")) || ""), 200),
    text: el ? (el.innerText || el.textContent || "").trim().slice(0, 200) : "",
    formAction: form ? (form.getAttribute("action") || "") : "",
    iframeHints: iframes.slice(0, 20),
    pageSnippet: pageText,
  };
}`;

const INSPECT_POINT_OR_ACTIVE_EXPR = (args) => {
  const mode =
    typeof args.x === "number" && typeof args.y === "number"
      ? `(() => {
          let hit = document.elementFromPoint(${Number(args.x)}, ${Number(args.y)});
          let g = 0;
          while (hit && hit.shadowRoot && g++ < 12) {
            const inner = hit.shadowRoot.elementFromPoint(${Number(args.x)}, ${Number(args.y)});
            if (!inner || inner === hit) break;
            hit = inner;
          }
          return hit;
        })()`
      : args.useActiveElement
        ? `(() => {
            let active = document.activeElement;
            let g = 0;
            while (active && active.shadowRoot && active.shadowRoot.activeElement && g++ < 12) {
              active = active.shadowRoot.activeElement;
            }
            return active && active !== document.body && active !== document.documentElement ? active : null;
          })()`
        : "null";
  return `((${INSPECT_TARGET_FN}).call(${mode}))`;
};

let activeCalls = 0;

function withScheme(rawUrl) {
  const u = String(rawUrl || "").trim();
  if (/^[a-z][a-z0-9+.-]*:/i.test(u)) return u;
  if (/^(localhost|127\.|\[::1\])/i.test(u)) return `http://${u}`;
  return `https://${u}`;
}

async function revealOopifChain(t, sid) {
  let cursor = sid;
  for (let depth = 0; cursor && depth < 8; depth++) {
    const frameMeta = t.frameOf.get(cursor);
    if (!frameMeta) return;
    try {
      const { backendNodeId } = await send(
        t.tabId,
        "DOM.getFrameOwner",
        { frameId: frameMeta.frame },
        frameMeta.parent
      );
      await send(t.tabId, "DOM.scrollIntoViewIfNeeded", { backendNodeId }, frameMeta.parent);
    } catch {}
    cursor = frameMeta.parent;
  }
}

export async function computeOopifOffset(t, sid) {
  let x = 0;
  let y = 0;
  let cursor = sid;
  for (let depth = 0; cursor && depth < 8; depth++) {
    const frameMeta = t.frameOf.get(cursor);
    if (!frameMeta) {
      throw fault("STALE_REF", "The cross-origin iframe holding this element was detached.");
    }
    const { backendNodeId } = await send(
      t.tabId,
      "DOM.getFrameOwner",
      { frameId: frameMeta.frame },
      frameMeta.parent
    );
    const { model } = await send(t.tabId, "DOM.getBoxModel", { backendNodeId }, frameMeta.parent);
    x += model.content[0];
    y += model.content[1];
    cursor = frameMeta.parent;
  }
  return { x, y };
}

/** Resolves an unoccluded click coordinate with OOPIF offset + Shadow DOM hit-testing. */
export async function resolveActionPoint(t, el) {
  if (el.sid) await revealOopifChain(t, el.sid);
  await send(t.tabId, "DOM.scrollIntoViewIfNeeded", { backendNodeId: el.backend }, el.sid).catch(
    () => {}
  );
  const frameOffset = await computeOopifOffset(t, el.sid);
  let quads = [];
  try {
    quads = (await send(t.tabId, "DOM.getContentQuads", { backendNodeId: el.backend }, el.sid))
      .quads;
  } catch {
    quads = [];
  }
  if (!quads || quads.length === 0) {
    throw fault(
      "UNACTIONABLE",
      `${el.ref} (${el.role} "${el.name}") has no visible layout box. Expand or scroll to it first.`
    );
  }
  const q = quads[0];
  const xs = [q[0], q[2], q[4], q[6]];
  const ys = [q[1], q[3], q[5], q[7]];
  const x0 = Math.min(...xs);
  const x1 = Math.max(...xs);
  const y0 = Math.min(...ys);
  const y1 = Math.max(...ys);

  const sampleFractions = [
    [0.5, 0.5],
    [0.3, 0.5],
    [0.7, 0.5],
    [0.5, 0.3],
    [0.5, 0.7],
    [0.2, 0.2],
    [0.8, 0.8],
  ];
  let coveringElement = "";
  for (const [fx, fy] of sampleFractions) {
    const localX = x0 + (x1 - x0) * fx;
    const localY = y0 + (y1 - y0) * fy;
    const res = await send(
      t.tabId,
      "Runtime.callFunctionOn",
      {
        objectId: el.objectId,
        functionDeclaration: SHADOW_OCCLUSION_CHECK_FN,
        arguments: [{ value: localX }, { value: localY }],
        returnByValue: true,
      },
      el.sid
    ).catch(() => ({ result: { value: "" } }));
    const verdict = res.result?.value || "";
    if (!verdict) {
      return { x: localX + frameOffset.x, y: localY + frameOffset.y };
    }
    if (verdict !== "outside") {
      coveringElement = verdict;
    }
  }
  if (coveringElement) {
    throw fault(
      "UNACTIONABLE",
      `${el.ref} (${el.role} "${el.name}") is occluded by ${coveringElement}. Dismiss the overlay first.`
    );
  }
  throw fault(
    "UNACTIONABLE",
    `${el.ref} (${el.role} "${el.name}") is outside the viewport. Scroll to it before clicking.`
  );
}

async function callOnElement(t, el, fn, args = []) {
  const res = await send(
    t.tabId,
    "Runtime.callFunctionOn",
    {
      objectId: el.objectId,
      functionDeclaration: fn,
      arguments: args.map((value) => ({ value })),
      returnByValue: true,
      awaitPromise: true,
    },
    el.sid
  );
  if (res.exceptionDetails) {
    throw new Error(
      (res.exceptionDetails.exception && res.exceptionDetails.exception.description) ||
        res.exceptionDetails.text
    );
  }
  return res.result?.value;
}

function assertNotDuplicateAfterOutcomeUnknown(t, actionKey) {
  if (t.lastOutcomeUnknown && t.lastOutcomeUnknown.actionKey === actionKey) {
    throw fault(
      "OUTCOME_UNKNOWN",
      `Refusing automatic retry of ${actionKey}: the previous attempt entered OUTCOME_UNKNOWN after input was dispatched. Take a fresh snapshot first to verify whether it already succeeded.`
    );
  }
}

async function runInputWithOutcomeGuard(t, actionKey, description, actionTimeoutMs, fn) {
  assertNotDuplicateAfterOutcomeUnknown(t, actionKey);
  const allTabs = await chrome.tabs.query({}).catch(() => []);
  const existingIds = new Set(allTabs.map((tab) => tab.id));
  const ownTab = allTabs.find((tab) => tab.id === t.tabId);
  const userActiveTab =
    ownTab && allTabs.find((tab) => tab.active && tab.windowId === ownTab.windowId && tab.id !== t.tabId);

  const onCreated = (createdTab) => {
    if (existingIds.has(createdTab.id)) return;
    if (createdTab.openerTabId === t.tabId) {
      if (userActiveTab) {
        chrome.tabs.update(userActiveTab.id, { active: true }).catch(() => {});
      }
      if (t.ownerSession) {
        void assignToPelagoGroup(t.ownerSession, createdTab.id, createdTab.windowId);
      }
    }
  };
  chrome.tabs.onCreated?.addListener?.(onCreated);

  t.sentInput = false;
  let timer = 0;
  try {
    await Promise.race([
      fn(),
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`Timed out after ${actionTimeoutMs}ms`)),
          actionTimeoutMs
        );
      }),
    ]);
  } catch (err) {
    if (err && err.code === "USER_STOPPED") throw err;
    if (t.sentInput && !(err && err.code)) {
      t.lastOutcomeUnknown = { actionKey, at: Date.now() };
      throw fault(
        "OUTCOME_UNKNOWN",
        `${description} dispatched input before the page navigated or timed out (${String(
          (err && err.message) || err
        ).slice(0, 180)}). Take a snapshot before retrying to prevent duplicate submissions.`
      );
    }
    throw err;
  } finally {
    clearTimeout(timer);
    chrome.tabs.onCreated?.removeListener?.(onCreated);
  }
}

async function prepareTab(session, args) {
  const tabId = await resolveAgentTab(session, args.tab);
  const t = state(tabId);
  t.ownerSession = session;
  await attach(tabId);
  return t;
}

const ACTIONS = {
  async tabs(session) {
    return { tabs: await listBrowserTabs(session) };
  },

  async open(session, args) {
    const url = args.url ? withScheme(args.url) : "about:blank";
    const tab = await openAgentTab(session, url);
    const t = state(tab.id);
    t.ownerSession = session;
    await attach(tab.id);
    if (args.url) {
      await waitLoad(t);
      await settle(t);
    }
    return {
      tabId: tab.id,
      url: tab.url || tab.pendingUrl || url,
      title: tab.title || "",
      active: Boolean(tab.active),
    };
  },

  async snapshot(session, args) {
    const t = await prepareTab(session, args);
    const snap = await takeSnapshot(t, {
      interactive: Boolean(args.interactive),
      ref: args.ref,
      maxChars: args.maxChars,
    });
    return { tabId: t.tabId, ...snap };
  },

  async inspectTarget(session, args) {
    let t;
    if (args.strictPelagoTab === true) {
      const tabId = await assertPelagoOwnedTab(args.tab);
      t = state(tabId);
      t.ownerSession = session;
      await attach(tabId);
    } else {
      t = await prepareTab(session, args);
    }
    if (!args.ref) {
      const info = await read(t, INSPECT_POINT_OR_ACTIVE_EXPR(args)).catch(() => ({
        url: "",
        title: "",
        pageSnippet: "",
        iframeHints: [],
      }));
      return { tabId: t.tabId, ...(info || {}) };
    }
    const el = await findElement(t, args.ref);
    const meta = await callOnElement(t, el, INSPECT_TARGET_FN);
    return { tabId: t.tabId, ref: el.ref, role: el.role, elementName: el.name, ...meta };
  },

  async click(session, args) {
    if (!args.ref) throw fault("BAD_ARGS", "ref is required for click.");
    const t = await prepareTab(session, args);
    const el = await findElement(t, args.ref);
    const actionKey = `click:${t.tabId}:${el.ref}`;
    const modifiers = (args.modifiers || []).reduce((m, name) => m | (MODIFIER_BITS[name] || 0), 0);
    await runInputWithOutcomeGuard(
      t,
      actionKey,
      `Click on ${el.ref}`,
      Number(args.timeoutMs) || 10_000,
      async () => {
        const pt = await resolveActionPoint(t, el);
        await clickAt(t, pt.x, pt.y, {
          button: args.button || "left",
          double: Boolean(args.double),
          modifiers,
        });
      }
    );
    await settle(t, 1500, 250, [el]);
    return { ok: true, tabId: t.tabId, ref: el.ref };
  },

  async type(session, args) {
    if (!args.ref) throw fault("BAD_ARGS", "ref is required for type.");
    if (typeof args.text !== "string") throw fault("BAD_ARGS", "text is required for type.");
    const t = await prepareTab(session, args);
    const el = await findElement(t, args.ref);
    const actionKey = `type:${t.tabId}:${el.ref}`;
    await runInputWithOutcomeGuard(
      t,
      actionKey,
      `Typing into ${el.ref}`,
      Number(args.timeoutMs) || 15_000,
      async () => {
        const pt = await resolveActionPoint(t, el).catch(() => null);
        if (pt) await clickAt(t, pt.x, pt.y);
        const fieldKind = await callOnElement(
          t,
          el,
          `function(shouldClear) {
            const edit = (x) => x && (x.isContentEditable || /^(INPUT|TEXTAREA)$/.test(x.tagName));
            const target = edit(this) ? this : (this.querySelector && this.querySelector('input,textarea,[contenteditable=""],[contenteditable="true"]')) || this;
            if (document.activeElement !== target) target.focus();
            const active = document.activeElement;
            if (!edit(active)) return "";
            if (/^(INPUT|TEXTAREA)$/.test(active.tagName)) {
              if (shouldClear) active.select();
              return active.tagName === "INPUT" ? "line" : "lines";
            }
            const sel = getSelection();
            const range = document.createRange();
            range.selectNodeContents(active);
            if (!shouldClear) range.collapse(false);
            sel.removeAllRanges();
            sel.addRange(range);
            return "lines";
          }`,
          [args.clear === true]
        );
        if (!fieldKind) {
          throw fault("UNACTIONABLE", `${el.ref} is not an editable text field.`);
        }
        if (args.clear === true) {
          await pressKey(t, "Backspace");
        }
        if (args.text) {
          await typeText(t, args.text, {
            newlineKey: fieldKind === "line" ? "" : "Shift+Enter",
          });
        }
        if (args.submit) {
          await pressKey(t, "Enter");
        }
      }
    );
    await settle(t, 1500, 250, [el]);
    return { ok: true, tabId: t.tabId, ref: el.ref, submitted: Boolean(args.submit) };
  },

  async scroll(session, args) {
    const t = await prepareTab(session, args);
    if (t.stoppedByUser) {
      throw fault("USER_STOPPED", "Automation was stopped by the user; scroll aborted.");
    }
    if (args.ref) {
      const el = await findElement(t, args.ref);
      if (el.sid) await revealOopifChain(t, el.sid);
      await send(t.tabId, "DOM.scrollIntoViewIfNeeded", { backendNodeId: el.backend }, el.sid);
      await settle(t, 1000, 150);
      return { ok: true, tabId: t.tabId, ref: el.ref, direction: "into_view" };
    }
    const rawDir = typeof args.direction === "string" ? args.direction.toLowerCase() : "down";
    const direction =
      rawDir === "up" || rawDir === "top" || rawDir === "bottom" ? rawDir : "down";
    const pixels = Math.max(1, Math.min(20_000, Math.floor(Number(args.pixels) || 600)));
    if (direction === "top" || direction === "bottom") {
      await read(
        t,
        direction === "top"
          ? "window.scrollTo(0, 0)"
          : "window.scrollTo(0, Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0))"
      );
    } else {
      await scrollWheel(t, 200, 200, 0, direction === "up" ? -pixels : pixels);
    }
    await settle(t, 1000, 150);
    return { ok: true, tabId: t.tabId, direction, ...(direction === "down" || direction === "up" ? { pixels } : {}) };
  },

  async screenshot(session, args) {
    const t = await prepareTab(session, args);
    const format = args.format === "png" ? "png" : "jpeg";
    const params = { format, ...(format === "jpeg" ? { quality: 80 } : {}) };
    if (args.ref) {
      const el = await findElement(t, args.ref);
      if (el.sid) await revealOopifChain(t, el.sid);
      await send(t.tabId, "DOM.scrollIntoViewIfNeeded", { backendNodeId: el.backend }, el.sid).catch(
        () => {}
      );
      const frameOffset = await computeOopifOffset(t, el.sid);
      let quads = [];
      try {
        quads = (await send(t.tabId, "DOM.getContentQuads", { backendNodeId: el.backend }, el.sid))
          .quads;
      } catch {
        quads = [];
      }
      if (!quads || quads.length === 0) {
        throw fault(
          "UNACTIONABLE",
          `${el.ref} (${el.role} "${el.name}") has no visible layout box to screenshot.`
        );
      }
      const q = quads[0];
      const xs = [q[0], q[2], q[4], q[6]];
      const ys = [q[1], q[3], q[5], q[7]];
      const x0 = Math.min(...xs);
      const x1 = Math.max(...xs);
      const y0 = Math.min(...ys);
      const y1 = Math.max(...ys);
      const width = Math.max(0, x1 - x0);
      const height = Math.max(0, y1 - y0);
      if (width <= 0 || height <= 0) {
        throw fault(
          "UNACTIONABLE",
          `${el.ref} (${el.role} "${el.name}") has zero layout dimensions.`
        );
      }
      const lm = await send(t.tabId, "Page.getLayoutMetrics").catch(() => ({}));
      const view = lm.cssVisualViewport || lm.visualViewport || {};
      const scrollX = Number(view.pageX) || 0;
      const scrollY = Number(view.pageY) || 0;
      params.clip = {
        x: Math.max(0, x0 + frameOffset.x + scrollX),
        y: Math.max(0, y0 + frameOffset.y + scrollY),
        width,
        height,
        scale: 1,
      };
      params.captureBeyondViewport = true;
    } else if (args.fullPage) {
      const lm = await send(t.tabId, "Page.getLayoutMetrics").catch(() => ({}));
      const content = lm.cssContentSize || lm.contentSize;
      if (content) {
        params.clip = {
          x: 0,
          y: 0,
          width: content.width,
          height: Math.min(content.height, 12_000),
          scale: 1,
        };
        params.captureBeyondViewport = true;
      }
    }
    const shot = await captureBackgroundSafe(t, params, Number(args.timeoutMs) || 12_000);
    if (!shot) {
      throw fault(
        "SCREENSHOT_FAILED",
        "Background tab did not render a frame in time; tab stayed hidden to avoid stealing focus."
      );
    }
    const tab = await chrome.tabs.get(t.tabId).catch(() => null);
    return {
      ok: true,
      tabId: t.tabId,
      format,
      dataBase64: shot.data,
      width: shot.width || 0,
      height: shot.height || 0,
      recoveredViaScreencast: Boolean(shot.recoveredViaScreencast),
      url: tab?.url || "",
      title: tab?.title || "",
    };
  },

  async stop(_session, args) {
    const tabId = args.tab !== undefined ? Number(String(args.tab).replace(/^t/i, "")) : undefined;
    return stopByUser(Number.isFinite(tabId) ? tabId : undefined);
  },

  async resume(_session, args) {
    const tabId = args.tab !== undefined ? Number(String(args.tab).replace(/^t/i, "")) : undefined;
    clearUserStopped(Number.isFinite(tabId) ? tabId : undefined);
    return { ok: true };
  },
};

export async function runAgentAction(action, session = "default", args = {}) {
  activeCalls += 1;
  try {
    const handler = ACTIONS[action];
    if (!handler) throw fault("BAD_ARGS", `Unknown Pelago browser action: ${action}`);
    sessionNotes.delete(session);
    const result = await handler(session, args);
    const note = sessionNotes.get(session);
    if (note) {
      sessionNotes.delete(session);
      return { ...result, note };
    }
    return result;
  } finally {
    activeCalls -= 1;
    if (activeCalls === 0) {
      releaseAll();
    }
  }
}
