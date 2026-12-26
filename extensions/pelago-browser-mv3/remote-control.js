// Isolated Mobile Remote Browser handlers enforcing strict "Your Tabs Stay Yours" Pelago Tab Group ownership.
import { attach, fault, keep, send, state } from "./cdp.js";
import { clickAt, movePointer, pressKey, scrollWheel, typeText } from "./input.js";
import { isPelagoTab } from "./tabs-isolation.js";

/** Strictly verifies that `tabId` exists AND belongs to a Pelago Tab Group (never touches user tabs). */
export async function assertPelagoOwnedTab(tabId) {
  const numericId = Number(tabId);
  if (!Number.isInteger(numericId) || numericId <= 0) {
    throw fault("BAD_ARGS", `Invalid tab ID: ${tabId}`);
  }
  const tab = await chrome.tabs.get(numericId).catch(() => {
    throw fault("BAD_ARGS", `Tab t${numericId} does not exist.`);
  });
  if (!(await isPelagoTab(tab))) {
    throw fault(
      "USER_TAB_FORBIDDEN",
      `Tab t${numericId} belongs to the user. Remote screencast and input are only allowed on tabs inside a Pelago tab group.`
    );
  }
  return numericId;
}

export async function startRemoteScreencastForPelagoTab(params = {}) {
  const tabId = await assertPelagoOwnedTab(params.tabId);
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

export async function stopRemoteScreencastForPelagoTab(params = {}) {
  const tabId = Number(params.tabId);
  if (!Number.isInteger(tabId) || tabId <= 0) {
    throw fault("BAD_ARGS", `Invalid tab ID: ${params.tabId}`);
  }
  const t = state(tabId);
  if (!t.remoteViewer) {
    return { ok: true, tabId };
  }
  t.remoteViewer = false;
  await send(tabId, "Page.stopScreencast").catch(() => {});
  keep(tabId, false);
  return { ok: true, tabId };
}

export async function dispatchRemoteInputForPelagoTab(params = {}) {
  const tabId = await assertPelagoOwnedTab(params.tabId);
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
