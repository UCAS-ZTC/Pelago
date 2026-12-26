// Pelago Browser MV3 background service worker.
// Connects to Pelago's zero-trust local WebSocket bridge using a per-session CSPRNG token.

import {
  attach,
  attachedTabs,
  bindDebuggerListeners,
  dropKept,
  keep,
  onAttached,
  onUserStopped,
  send,
  state,
  stopByUser,
} from "./cdp.js";
import { runAgentAction } from "./agent.js";
import { clickAt, movePointer, pressKey, scrollWheel, typeText } from "./input.js";
import { listBrowserTabs, summarizePelagoTabGroups } from "./tabs-isolation.js";

const DEFAULT_BRIDGE_PORT = 23041;
const EXTENSION_VERSION =
  typeof chrome !== "undefined" && chrome.runtime?.getManifest
    ? chrome.runtime.getManifest().version
    : "1.0.0";

let socket = null;
let connecting = false;
let retryMs = 1500;
let retryTimer = 0;
let lastHeardAt = 0;

function sendFrame(payload) {
  if (socket && socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(payload));
  }
}

async function readStoredConfig() {
  const data = await chrome.storage.local
    .get(["pelagoBridgePort", "pelagoBridgeToken"])
    .catch(() => ({}));
  return {
    port: Number(data.pelagoBridgePort) || DEFAULT_BRIDGE_PORT,
    token: String(data.pelagoBridgeToken || "").trim(),
  };
}

async function publishExtensionStatus(extra = {}) {
  const groups = await summarizePelagoTabGroups();
  const status = {
    connected: Boolean(socket && socket.readyState === WebSocket.OPEN),
    extensionId: chrome.runtime?.id || "",
    attachedTabs: attachedTabs(),
    pelagoGroups: groups,
    updatedAt: Date.now(),
    ...extra,
  };
  await chrome.storage.session.set({ pelagoStatus: status }).catch(() => {});
  await chrome.action
    .setBadgeText({ text: status.stoppedByUser ? "STOP" : status.connected ? "" : "off" })
    .catch(() => {});
  await chrome.action
    .setBadgeBackgroundColor({ color: status.stoppedByUser ? "#dc2626" : "#7c3f9e" })
    .catch(() => {});
  sendFrame({
    type: "status",
    attachedTabs: status.attachedTabs,
    pelagoGroups: groups,
    stoppedByUser: Boolean(status.stoppedByUser),
  });
}

function scheduleReconnect() {
  clearTimeout(retryTimer);
  retryTimer = setTimeout(() => void connectToBridge(), retryMs);
  retryMs = Math.min(retryMs * 2, 15_000);
}

async function connectToBridge() {
  if (connecting || (socket && socket.readyState <= WebSocket.OPEN)) return;
  const { port, token } = await readStoredConfig();
  if (!token) {
    await publishExtensionStatus({ connected: false, port, missingToken: true });
    return;
  }
  connecting = true;
  let ws;
  try {
    ws = new WebSocket(
      `ws://127.0.0.1:${port}/ws/pelago-browser-mv3?token=${encodeURIComponent(token)}`
    );
  } catch {
    connecting = false;
    await publishExtensionStatus({ connected: false, port });
    scheduleReconnect();
    return;
  }
  socket = ws;
  const openTimeout = setTimeout(() => {
    if (ws.readyState === WebSocket.CONNECTING) ws.close();
  }, 15_000);

  ws.onopen = async () => {
    clearTimeout(openTimeout);
    connecting = false;
    retryMs = 1500;
    lastHeardAt = Date.now();
    sendFrame({
      type: "hello",
      version: EXTENSION_VERSION,
      extensionId: chrome.runtime?.id || "",
      userAgent: navigator.userAgent,
    });
    await publishExtensionStatus({ connected: true, port, missingToken: false });
  };

  ws.onmessage = (event) => {
    lastHeardAt = Date.now();
    let msg;
    try {
      msg = JSON.parse(event.data);
    } catch {
      return;
    }
    if (msg.type === "ping") {
      sendFrame({ type: "pong" });
      return;
    }
    if (!msg.id || !msg.method) return;
    handleBridgeCommand(msg.method, msg.params || {}).then(
      (result) => sendFrame({ id: msg.id, result }),
      (err) =>
        sendFrame({
          id: msg.id,
          error: {
            message: (err && err.message) || String(err),
            ...(err && err.code ? { code: err.code } : {}),
          },
        })
    );
  };

  ws.onclose = async () => {
    clearTimeout(openTimeout);
    if (socket !== ws) return;
    connecting = false;
    socket = null;
    dropKept();
    await publishExtensionStatus({ connected: false, port });
    scheduleReconnect();
  };

  ws.onerror = () => {};
}

async function handleBridgeCommand(method, params) {
  switch (method) {
    case "agent.action":
      return runAgentAction(params.action, params.session || "default", params.args || {});
    case "tabs.list":
      return listBrowserTabs(params.session);
    case "groups.list":
      return summarizePelagoTabGroups();
    case "stop": {
      const res = await stopByUser(params.tabId);
      await publishExtensionStatus({ stoppedByUser: true });
      return res;
    }
    case "remote.screencastStart": {
      const tabId = Number(params.tabId);
      const t = await attach(tabId);
      t.remoteViewer = true;
      keep(tabId, true);
      await send(tabId, "Page.startScreencast", {
        format: params.format === "png" ? "png" : "jpeg",
        quality: Number(params.quality) || 75,
        maxWidth: Number(params.maxWidth) || 1280,
        maxHeight: Number(params.maxHeight) || 800,
        everyNthFrame: 1,
      });
      return { ok: true, tabId };
    }
    case "remote.screencastStop": {
      const tabId = Number(params.tabId);
      const t = state(tabId);
      t.remoteViewer = false;
      await send(tabId, "Page.stopScreencast").catch(() => {});
      keep(tabId, false);
      return { ok: true, tabId };
    }
    case "remote.input": {
      const tabId = Number(params.tabId);
      const t = await attach(tabId);
      t.remoteViewer = true;
      if (params.kind === "click") {
        await clickAt(t, Number(params.x) || 0, Number(params.y) || 0, {
          button: params.button || "left",
          double: Boolean(params.double),
        });
      } else if (params.kind === "move") {
        await movePointer(t, Number(params.x) || 0, Number(params.y) || 0);
      } else if (params.kind === "wheel") {
        await scrollWheel(
          t,
          Number(params.x) || 0,
          Number(params.y) || 0,
          Number(params.deltaX) || 0,
          Number(params.deltaY) || 0
        );
      } else if (params.kind === "key") {
        await pressKey(t, String(params.key || ""));
      } else if (params.kind === "text") {
        await typeText(t, String(params.text || ""));
      }
      return { ok: true, tabId };
    }
    default:
      throw new Error(`Unsupported MV3 bridge method: ${method}`);
  }
}

bindDebuggerListeners();
onAttached(() => void publishExtensionStatus());
onUserStopped((tabIds) => {
  sendFrame({ type: "user_stopped", tabIds });
  void publishExtensionStatus({ stoppedByUser: true });
});

chrome.debugger.onEvent.addListener((src, method, params = {}) => {
  if (!src.tabId || src.sessionId) return;
  const t = state(src.tabId);
  if (method === "Page.screencastFrame" && t.remoteViewer) {
    void send(src.tabId, "Page.screencastFrameAck", { sessionId: params.sessionId }).catch(
      () => {}
    );
    sendFrame({
      type: "screencast_frame",
      tabId: src.tabId,
      data: params.data,
      metadata: params.metadata || {},
    });
  }
});

setInterval(() => {
  if (!socket || socket.readyState !== WebSocket.OPEN) return;
  if (Date.now() - lastHeardAt > 60_000) {
    socket.close();
    return;
  }
  sendFrame({ type: "ping" });
}, 20_000);

chrome.alarms.create("pelago-mv3-reconnect", { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener(() => void connectToBridge());
chrome.runtime.onStartup.addListener(() => void connectToBridge());
chrome.runtime.onInstalled.addListener(() => void connectToBridge());

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message !== "object") return;
  if (message.type === "stopAll") {
    void stopByUser()
      .then(() => publishExtensionStatus({ stoppedByUser: true }))
      .then(() => sendResponse({ ok: true }));
    return true;
  }
  if (message.type === "reconnect") {
    retryMs = 1500;
    if (socket) socket.close();
    else void connectToBridge();
    sendResponse({ ok: true });
    return true;
  }
  if (message.type === "getStatus") {
    void chrome.storage.session.get("pelagoStatus").then((res) => {
      sendResponse({ status: res?.pelagoStatus || null, extensionId: chrome.runtime?.id || "" });
    });
    return true;
  }
});

void connectToBridge();
