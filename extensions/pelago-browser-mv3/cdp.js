// CDP session management over chrome.debugger:
// - 20-second idle auto-detach when no command or remote screencast is active
// - USER_STOPPED hard stop when user clicks Cancel on Chrome's bar or Stop in Pelago
// - OOPIF Target.setAutoAttach tracking and isolated world execution

export const IDLE_DETACH_MS = 20 * 1000;
export const BUSY_BOUND_MS = 5 * 60 * 1000;
const LOG_LIMIT = 300;
const STALE_WORLD_RE =
  /Cannot find context|context with specified id|Execution context was destroyed|Inspected target navigated/i;
const STREAMING_TYPES = new Set([
  "EventSource",
  "WebSocket",
  "Ping",
  "CSPViolationReport",
  "Preflight",
]);
const WATCH_MUTATIONS_EXPR = `(() => {
  if (!window.__pelagoWatch) {
    const w = (window.__pelagoWatch = { n: 0, at: 0 });
    new MutationObserver((records) => {
      w.n += records.length;
      w.at = Date.now();
    }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  }
  const w = window.__pelagoWatch;
  return [w.n, w.at ? Date.now() - w.at : 1e9];
})()`;

const tabs = new Map();
let onAttachedChanged = () => {};
let onUserStoppedCallback = () => {};
let listenersBound = false;

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function fault(code, message, extra = undefined) {
  const err = new Error(message);
  err.code = code;
  if (extra) {
    Object.assign(err, extra);
  }
  return err;
}

export function state(tabId) {
  let t = tabs.get(tabId);
  if (!t) {
    t = {
      tabId,
      attached: false,
      attaching: null,
      busy: false,
      idle: 0,
      refs: new Map(),
      keys: new Map(),
      next: 1,
      doc: "",
      logs: [],
      dialog: null,
      inflight: new Map(),
      lastNet: 0,
      loading: false,
      reqs: 0,
      stoppedByUser: false,
      lastOutcomeUnknown: null,
      children: new Map(),
      frameOf: new Map(),
      worlds: new Map(),
      sentInput: false,
      kept: false,
      remoteViewer: false,
      casts: 0,
      mainFrame: null,
      docStatus: 0,
      ownerSession: null,
    };
    tabs.set(tabId, t);
  }
  return t;
}

export function forget(tabId) {
  const t = tabs.get(tabId);
  if (t) clearTimeout(t.idle);
  tabs.delete(tabId);
  if (t && t.attached) onAttachedChanged();
}

export function resetAllCdpState() {
  for (const t of tabs.values()) clearTimeout(t.idle);
  tabs.clear();
}

export function attachedTabs() {
  return [...tabs.values()].filter((t) => t.attached).map((t) => t.tabId);
}

export function onAttached(fn) {
  onAttachedChanged = fn;
}

export function onUserStopped(fn) {
  onUserStoppedCallback = fn;
}

function scheduleIdleDetach(tabId) {
  const t = tabs.get(tabId);
  if (!t || !t.attached || t.kept) return;
  clearTimeout(t.idle);
  t.idle = setTimeout(() => {
    const cur = tabs.get(tabId);
    if (cur && cur.attached && !cur.kept && !cur.busy) {
      void detach(tabId);
    }
  }, IDLE_DETACH_MS);
}

export function keep(tabId, enabled) {
  const t = state(tabId);
  t.kept = !!enabled;
  if (t.kept) {
    clearTimeout(t.idle);
  } else if (t.attached) {
    t.busy = true;
    release(tabId);
  }
}

export function dropKept() {
  for (const t of tabs.values()) {
    if (t.kept) keep(t.tabId, false);
  }
}

export function release(tabId) {
  const t = tabs.get(tabId);
  if (!t || !t.attached || !t.busy || t.kept) return;
  t.busy = false;
  scheduleIdleDetach(tabId);
}

export function releaseAll() {
  for (const tabId of tabs.keys()) release(tabId);
}

function describeAttachError(message) {
  if (/chrome:\/\/|chrome-extension:\/\/|Cannot access|Cannot attach/i.test(message)) {
    return "Browser restricted page (chrome://, edge://, or Web Store): open a regular web page first.";
  }
  if (/Another debugger is already attached/i.test(message)) {
    return "DevTools or another debugger is attached to this tab. Close DevTools or use another tab.";
  }
  return message;
}

export async function attach(tabId) {
  bindDebuggerListeners();
  const t = state(tabId);
  if (t.stoppedByUser) {
    throw fault(
      "USER_STOPPED",
      "Automation was stopped by the user on this tab. Resume explicitly before continuing."
    );
  }
  clearTimeout(t.idle);
  t.idle = setTimeout(() => {
    if (t.attached && !t.kept) void detach(tabId);
  }, BUSY_BOUND_MS);
  t.busy = true;
  if (t.attached) return t;
  if (!t.attaching) {
    t.attaching = (async () => {
      try {
        await chrome.debugger.attach({ tabId }, "1.3");
      } catch (err) {
        const msg = String((err && err.message) || err);
        const alreadyOurs =
          /already attached/i.test(msg) &&
          (await chrome.debugger
            .sendCommand({ tabId }, "Page.enable", {})
            .then(() => true, () => false));
        if (!alreadyOurs) throw fault("PAGE_BLOCKED", describeAttachError(msg));
      }
      t.attached = true;
      t.children.clear();
      t.frameOf.clear();
      t.worlds.clear();
      onAttachedChanged();
      await Promise.all([send(tabId, "Page.enable"), send(tabId, "Network.enable")]);
      await send(tabId, "Emulation.setFocusEmulationEnabled", { enabled: true }).catch(() => {});
      await send(tabId, "Page.setInterceptFileChooserDialog", { enabled: false }).catch(() => {});
      await enableAutoAttach(tabId);
    })().finally(() => {
      t.attaching = null;
    });
  }
  await t.attaching;
  return t;
}

export async function detach(tabId) {
  const t = tabs.get(tabId);
  if (!t) return;
  clearTimeout(t.idle);
  const wasAttached = t.attached;
  t.attached = false;
  t.busy = false;
  t.kept = false;
  t.remoteViewer = false;
  if (wasAttached) {
    await send(tabId, "Emulation.setFocusEmulationEnabled", { enabled: false }).catch(() => {});
    try {
      await chrome.debugger.detach({ tabId });
    } catch {}
    onAttachedChanged();
  }
}

export async function stopByUser(tabId = undefined) {
  const targetIds = tabId !== undefined ? [tabId] : [...tabs.keys()];
  for (const id of targetIds) {
    const t = state(id);
    t.stoppedByUser = true;
    t.kept = false;
    t.remoteViewer = false;
    await detach(id);
  }
  onUserStoppedCallback(targetIds);
  return { stopped: true, tabIds: targetIds };
}

export function clearUserStopped(tabId = undefined) {
  if (tabId !== undefined) {
    state(tabId).stoppedByUser = false;
    return;
  }
  for (const t of tabs.values()) t.stoppedByUser = false;
}

function enableAutoAttach(tabId, sid) {
  return send(
    tabId,
    "Target.setAutoAttach",
    {
      autoAttach: true,
      waitForDebuggerOnStart: false,
      flatten: true,
      filter: [{ type: "iframe", exclude: false }, { exclude: true }],
    },
    sid
  ).catch(() => {});
}

export function send(tabId, method, params = {}, sid = undefined) {
  const target = sid ? { tabId, sessionId: sid } : { tabId };
  if (method.startsWith("Input.")) {
    const t = tabs.get(tabId);
    if (t) t.sentInput = true;
  }
  return chrome.debugger.sendCommand(target, method, params).catch((err) => {
    const msg = String((err && err.message) || err);
    if (!sid && /Debugger is not attached|No tab with given id|detached/i.test(msg)) {
      const t = tabs.get(tabId);
      if (t && t.attached) {
        t.attached = false;
        onAttachedChanged();
      }
    }
    throw new Error(msg.replace(/^\{"code":-?\d+,"message":"(.*)"\}$/, "$1"));
  });
}

function pushLog(t, level, text) {
  t.logs.push({ at: Date.now(), level, text: String(text).slice(0, 2000) });
  if (t.logs.length > LOG_LIMIT) t.logs.splice(0, t.logs.length - LOG_LIMIT);
}

export function bindDebuggerListeners() {
  if (listenersBound || typeof chrome === "undefined" || !chrome.debugger) return;
  listenersBound = true;
  chrome.debugger.onEvent.addListener((src, method, params = {}) => {
    const t = tabs.get(src.tabId);
    if (!t) return;
    const sid = src.sessionId;
    if (sid && method.startsWith("Page.")) return;
    const reqKey = (id) => (sid ? `${sid}:${id}` : id);
    if (method === "Target.attachedToTarget") {
      const info = params.targetInfo || {};
      if (info.type === "iframe") {
        t.children.set(info.targetId, params.sessionId);
        t.frameOf.set(params.sessionId, { frame: info.targetId, parent: sid });
        void send(t.tabId, "Network.enable", {}, params.sessionId).catch(() => {});
        void enableAutoAttach(t.tabId, params.sessionId);
      }
      return;
    }
    if (method === "Target.detachedFromTarget") {
      const f = t.frameOf.get(params.sessionId);
      if (f) {
        if (t.children.get(f.frame) === params.sessionId) t.children.delete(f.frame);
        t.frameOf.delete(params.sessionId);
      }
      for (const k of t.worlds.keys()) {
        if (k.startsWith(`${params.sessionId}|`)) t.worlds.delete(k);
      }
      return;
    }
    if (method === "Network.requestWillBeSent") {
      if (!STREAMING_TYPES.has(params.type) && !/^data:|^blob:/.test(params.request?.url || "")) {
        t.inflight.set(reqKey(params.requestId), Date.now());
      }
      t.lastNet = Date.now();
      t.reqs += 1;
    } else if (method === "Network.loadingFinished" || method === "Network.loadingFailed") {
      t.inflight.delete(reqKey(params.requestId));
      t.lastNet = Date.now();
    } else if (method === "Network.responseReceived") {
      if (!sid && params.type === "Document" && (!t.mainFrame || params.frameId === t.mainFrame)) {
        t.docStatus = params.response?.status || 0;
      }
      if (/text\/event-stream/i.test(params.response?.mimeType || "")) {
        t.inflight.delete(reqKey(params.requestId));
      }
      if (params.response?.status >= 400) {
        pushLog(t, "network", `${params.response.status} ${params.type} ${params.response.url}`);
      }
    } else if (method === "Page.frameStartedLoading") {
      if (!params.frameId || params.frameId === t.mainFrame) t.loading = true;
    } else if (method === "Page.loadEventFired") {
      t.loading = false;
    } else if (method === "Page.frameNavigated" && !params.frame?.parentId) {
      t.mainFrame = params.frame?.id || null;
      t.inflight.clear();
    } else if (method === "Page.javascriptDialogOpening") {
      t.dialog = { type: params.type, message: params.message };
    } else if (method === "Page.javascriptDialogClosed") {
      t.dialog = null;
    }
  });

  chrome.debugger.onDetach.addListener((src, reason) => {
    const t = tabs.get(src.tabId);
    if (!t) return;
    clearTimeout(t.idle);
    t.attached = false;
    t.busy = false;
    t.kept = false;
    t.remoteViewer = false;
    t.children.clear();
    t.frameOf.clear();
    t.worlds.clear();
    if (reason === "canceled_by_user") {
      t.stoppedByUser = true;
      onUserStoppedCallback([src.tabId]);
    }
    onAttachedChanged();
  });
}

async function getMainFrameId(t) {
  if (t.mainFrame) return t.mainFrame;
  try {
    t.mainFrame = (await send(t.tabId, "Page.getFrameTree")).frameTree.frame.id;
  } catch {}
  return t.mainFrame;
}

export async function isolatedWorld(t, frame, sid) {
  if (!frame) frame = sid ? t.frameOf.get(sid)?.frame : await getMainFrameId(t);
  if (!frame) throw new Error("The page has no frame available to inspect.");
  const key = `${sid || ""}|${frame}`;
  let ctx = t.worlds.get(key);
  if (!ctx) {
    const created = await send(
      t.tabId,
      "Page.createIsolatedWorld",
      { frameId: frame, worldName: "pelago" },
      sid
    );
    ctx = created.executionContextId;
    t.worlds.set(key, ctx);
  }
  return ctx;
}

async function runInWorld(t, where, fn) {
  for (let attempt = 0; attempt < 2; attempt++) {
    let ctx;
    try {
      ctx = await isolatedWorld(t, where.frame, where.sid);
      return await fn(ctx);
    } catch (err) {
      if (attempt > 0 || !STALE_WORLD_RE.test(String((err && err.message) || err))) throw err;
      if (where.frame) t.worlds.delete(`${where.sid || ""}|${where.frame}`);
      else {
        for (const [k, v] of t.worlds) {
          if (v === ctx) t.worlds.delete(k);
        }
      }
      if (!where.frame && !where.sid) t.mainFrame = null;
    }
  }
}

export function read(t, expression, where = {}) {
  return runInWorld(t, where, async (contextId) => {
    const res = await send(
      t.tabId,
      "Runtime.evaluate",
      { expression, contextId, returnByValue: true, awaitPromise: true },
      where.sid
    );
    if (res.exceptionDetails) {
      throw new Error(
        (res.exceptionDetails.exception && res.exceptionDetails.exception.description) ||
          res.exceptionDetails.text
      );
    }
    return res.result?.value;
  });
}

export function evaluate(t, expression, objectGroup, where = {}) {
  return runInWorld(t, where, async (contextId) => {
    const res = await send(
      t.tabId,
      "Runtime.evaluate",
      { expression, contextId, objectGroup },
      where.sid
    );
    return res.result;
  });
}

export function resolve(t, backendNodeId, where = {}, objectGroup = "pelago-act") {
  return runInWorld(t, where, async (executionContextId) => {
    const res = await send(
      t.tabId,
      "DOM.resolveNode",
      { backendNodeId, objectGroup, executionContextId },
      where.sid
    );
    return res.object;
  });
}

export async function watch(t, frame, sid) {
  try {
    const v = await read(t, WATCH_MUTATIONS_EXPR, { frame, sid });
    return Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

export async function settle(t, boundMs = 2000, quietMs = 300, frames = []) {
  const end = Date.now() + boundMs;
  await sleep(40);
  const targets = [{}, ...frames.filter((f) => f && (f.frame || f.sid))];
  while (Date.now() < end) {
    if (t.stoppedByUser) return;
    const now = Date.now();
    for (const [id, at] of t.inflight) {
      if (now - at > 10_000) t.inflight.delete(id);
    }
    if (!t.loading && t.inflight.size === 0 && now - t.lastNet >= quietMs) {
      const reads = await Promise.all(targets.map((f) => watch(t, f.frame, f.sid)));
      if (reads.every((r) => !r || r[1] >= quietMs)) return;
    }
    await sleep(60);
  }
}

export async function waitLoad(t, boundMs = 20_000) {
  const end = Date.now() + boundMs;
  await sleep(80);
  while (Date.now() < end) {
    if (t.stoppedByUser) return false;
    if (!t.loading) {
      try {
        const readyState = await read(t, "document.readyState");
        if (readyState === "complete" || readyState === "interactive") return true;
      } catch {}
    }
    await sleep(120);
  }
  return false;
}
