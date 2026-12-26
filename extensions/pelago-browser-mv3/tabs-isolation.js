// "Your Tabs Stay Yours" isolation:
// - Agents operate exclusively inside dedicated "Pelago" Chrome Tab Groups.
// - Never switches or steals focus from the user's active tab.
// - If an agent references a user tab, opens a background copy in the Pelago group instead.
// - Never closes a user's own tab.

import { attachedTabs, fault, forget, sleep } from "./cdp.js";

export const PELAGO_GROUP_TITLE = "Pelago";
export const PELAGO_GROUP_COLOR = "purple";
const PELAGO_GROUP_RE = /^Pelago( \d+)?$/;

const sessionTabs = new Map(); // session -> tabId
const sessionGroups = new Map(); // session -> groupId
const userTabCopies = new Map(); // "session|userTabId" -> agentTabId
export const sessionNotes = new Map(); // session -> notice string
let hydrated = false;
let tabRemovedBound = false;

export function resetIsolationState() {
  sessionTabs.clear();
  sessionGroups.clear();
  userTabCopies.clear();
  sessionNotes.clear();
  hydrated = false;
}

export async function loadSessionState() {
  bindTabListeners();
  if (hydrated) return;
  hydrated = true;
  try {
    const data = await chrome.storage.session.get(["pelagoSessions", "pelagoGroups"]);
    for (const [k, v] of Object.entries(data?.pelagoSessions || {})) sessionTabs.set(k, v);
    for (const [k, v] of Object.entries(data?.pelagoGroups || {})) sessionGroups.set(k, v);
  } catch {}
}

function persistSessionState() {
  try {
    chrome.storage?.session
      ?.set({
        pelagoSessions: Object.fromEntries(sessionTabs),
        pelagoGroups: Object.fromEntries(sessionGroups),
      })
      .catch(() => {});
  } catch {}
}

function bindTabListeners() {
  if (tabRemovedBound || typeof chrome === "undefined" || !chrome.tabs?.onRemoved) return;
  tabRemovedBound = true;
  chrome.tabs.onRemoved.addListener((tabId) => {
    forget(tabId);
    let changed = false;
    for (const [session, id] of sessionTabs) {
      if (id === tabId) {
        sessionTabs.delete(session);
        changed = true;
      }
    }
    for (const [key, copyId] of userTabCopies) {
      if (copyId === tabId) userTabCopies.delete(key);
    }
    if (changed) persistSessionState();
  });
}

export function parseTabIdArg(value) {
  if (value === undefined || value === null || value === "") return null;
  const match = /^t?(\d+)$/i.exec(String(value).trim());
  if (!match) {
    throw fault("BAD_ARGS", `"${value}" is not a valid tab ID (expected e.g. 123 or t123).`);
  }
  return Number(match[1]);
}

export async function isPelagoTab(tab) {
  await loadSessionState();
  if (!tab) return false;
  for (const id of sessionTabs.values()) {
    if (id === tab.id) return true;
  }
  if (tab.groupId === undefined || tab.groupId < 0) return false;
  const group = await chrome.tabGroups.get(tab.groupId).catch(() => null);
  return Boolean(group && PELAGO_GROUP_RE.test(group.title || ""));
}

export async function assignToPelagoGroup(session, tabId, windowId) {
  try {
    const existingId = sessionGroups.get(session);
    if (existingId !== undefined) {
      const existing = await chrome.tabGroups.get(existingId).catch(() => null);
      if (existing && existing.windowId === windowId) {
        await chrome.tabs.group({ tabIds: [tabId], groupId: existing.id });
        return existing.id;
      }
    }
    const claimedByOthers = new Set(
      [...sessionGroups.entries()].filter(([k]) => k !== session).map(([, v]) => v)
    );
    const groupsInWindow = await chrome.tabGroups.query({ windowId }).catch(() => []);
    for (let index = 1; index < 100; index++) {
      const title = index === 1 ? PELAGO_GROUP_TITLE : `${PELAGO_GROUP_TITLE} ${index}`;
      const match = groupsInWindow.find((g) => g.title === title);
      if (match && claimedByOthers.has(match.id)) continue;
      let groupId;
      if (match) {
        groupId = await chrome.tabs.group({ tabIds: [tabId], groupId: match.id });
      } else {
        groupId = await chrome.tabs.group({ tabIds: [tabId], createProperties: { windowId } });
        await chrome.tabGroups.update(groupId, { title, color: PELAGO_GROUP_COLOR });
      }
      sessionGroups.set(session, groupId);
      persistSessionState();
      return groupId;
    }
  } catch {}
  return -1;
}

/**
 * Opens a new tab exclusively inside the session's Pelago Tab Group.
 * Always passes `active: false` so the user's currently focused tab is never stolen.
 */
export async function openAgentTab(session, url) {
  await loadSessionState();
  let win = await chrome.windows.getLastFocused({ windowTypes: ["normal"] }).catch(() => null);
  let tab;
  if (win) {
    tab = await chrome.tabs.create({ url, active: false, windowId: win.id });
  } else {
    win = await chrome.windows.create({ url, focused: false });
    tab = win.tabs[0];
  }
  await assignToPelagoGroup(session, tab.id, tab.windowId);
  sessionTabs.set(session, tab.id);
  persistSessionState();
  return tab;
}

/**
 * Resolves the tab an agent action targets.
 * Guarantees the agent NEVER mutates or focuses a user's own tab: if a user tab ID is requested,
 * its URL is opened in a background tab inside the Pelago Tab Group instead.
 */
export async function resolveAgentTab(session, requestedTab) {
  await loadSessionState();
  const namedId = parseTabIdArg(requestedTab);
  if (namedId !== null) {
    const tab = await chrome.tabs.get(namedId).catch(() => {
      throw fault("BAD_ARGS", `Tab t${namedId} does not exist. Run pelago browser tabs to inspect.`);
    });
    if (!(await isPelagoTab(tab))) {
      const copyKey = `${session}|${namedId}`;
      const existingCopyId = userTabCopies.get(copyKey);
      if (existingCopyId !== undefined) {
        const alive = await chrome.tabs.get(existingCopyId).then(() => true, () => false);
        if (alive) {
          sessionTabs.set(session, existingCopyId);
          persistSessionState();
          return existingCopyId;
        }
      }
      const url = tab.url || tab.pendingUrl || "about:blank";
      const copy = await openAgentTab(session, url);
      userTabCopies.set(copyKey, copy.id);
      for (let deadline = Date.now() + 8_000; Date.now() < deadline; ) {
        const cur = await chrome.tabs.get(copy.id).catch(() => null);
        if (!cur || cur.status === "complete") break;
        await sleep(100);
      }
      sessionNotes.set(
        session,
        `Tab t${namedId} belongs to the user and was left untouched. Opened a background copy in Pelago tab t${copy.id}.`
      );
      return copy.id;
    }
    sessionTabs.set(session, namedId);
    persistSessionState();
    return namedId;
  }

  const currentId = sessionTabs.get(session);
  if (currentId !== undefined) {
    const alive = await chrome.tabs.get(currentId).then(() => true, () => false);
    if (alive) return currentId;
  }
  const created = await openAgentTab(session, "about:blank");
  return created.id;
}

export async function closeAgentTab(tabId) {
  await loadSessionState();
  const tab = await chrome.tabs.get(tabId).catch(() => {
    throw fault("BAD_ARGS", `Tab t${tabId} does not exist.`);
  });
  if (!(await isPelagoTab(tab))) {
    throw fault(
      "UNACTIONABLE",
      `Tab t${tabId} belongs to the user. Pelago only closes tabs in a Pelago tab group.`
    );
  }
  await chrome.tabs.remove(tabId);
}

export async function listBrowserTabs(session = undefined) {
  await loadSessionState();
  const allTabs = await chrome.tabs.query({});
  const allGroups = await chrome.tabGroups.query({}).catch(() => []);
  const groupTitles = new Map(allGroups.map((g) => [g.id, g.title || ""]));
  const attachedSet = new Set(attachedTabs());
  const mine = session ? sessionTabs.get(session) : undefined;

  const entries = [];
  for (const tab of allTabs) {
    const pelagoOwned = await isPelagoTab(tab);
    entries.push({
      id: tab.id,
      url: tab.url || tab.pendingUrl || "",
      title: tab.title || "",
      active: Boolean(tab.active),
      windowId: tab.windowId,
      index: tab.index,
      groupId: tab.groupId ?? -1,
      groupTitle: groupTitles.get(tab.groupId) || null,
      attached: attachedSet.has(tab.id),
      pelagoOwned,
      ...(session ? { isSessionTab: tab.id === mine } : {}),
    });
  }
  return entries;
}

export async function summarizePelagoTabGroups() {
  const allTabs = await chrome.tabs.query({}).catch(() => []);
  const allGroups = await chrome.tabGroups.query({}).catch(() => []);
  const pelagoGroups = allGroups.filter((g) => PELAGO_GROUP_RE.test(g.title || ""));
  return pelagoGroups.map((g) => ({
    id: g.id,
    title: g.title || PELAGO_GROUP_TITLE,
    color: g.color || PELAGO_GROUP_COLOR,
    windowId: g.windowId,
    tabCount: allTabs.filter((t) => t.groupId === g.id).length,
  }));
}
