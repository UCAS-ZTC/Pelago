const $ = (id) => document.getElementById(id);

async function refresh() {
  const [{ pelagoStatus: status }, stored] = await Promise.all([
    chrome.storage.session.get("pelagoStatus").catch(() => ({})),
    chrome.storage.local.get(["pelagoBridgePort", "pelagoBridgeToken"]).catch(() => ({})),
  ]);
  const connected = Boolean(status?.connected);
  const stopped = Boolean(status?.stoppedByUser);
  const dot = $("dot");
  dot.classList.toggle("connected", connected && !stopped);
  dot.classList.toggle("stopped", stopped);

  $("stateText").textContent = stopped
    ? "Stopped by user (USER_STOPPED)"
    : connected
      ? `Connected to Pelago (127.0.0.1:${status.port || stored.pelagoBridgePort || 23041})`
      : status?.missingToken
        ? "Pairing token required"
        : "Not connected to Pelago";

  const groups = Array.isArray(status?.pelagoGroups) ? status.pelagoGroups : [];
  const attached = Array.isArray(status?.attachedTabs) ? status.attachedTabs.length : 0;
  $("groupSummary").textContent = groups.length
    ? `Active Pelago Tab Groups: ${groups.map((g) => `${g.title} (${g.tabCount})`).join(", ")} · Attached: ${attached}`
    : `No active Pelago Tab Group · Attached: ${attached}`;

  $("extId").textContent = chrome.runtime?.id || "—";
  if (!$("portInput").value && stored.pelagoBridgePort) {
    $("portInput").value = String(stored.pelagoBridgePort);
  }
  if (!$("tokenInput").value && stored.pelagoBridgeToken) {
    $("tokenInput").value = String(stored.pelagoBridgeToken);
  }
}

$("stopBtn").addEventListener("click", async () => {
  await chrome.runtime.sendMessage({ type: "stopAll" }).catch(() => {});
  await refresh();
});

$("reconnectBtn").addEventListener("click", async () => {
  await chrome.runtime.sendMessage({ type: "reconnect" }).catch(() => {});
  await refresh();
});

$("saveBtn").addEventListener("click", async () => {
  const port = Number($("portInput").value.trim()) || 23041;
  const token = $("tokenInput").value.trim();
  await chrome.storage.local.set({ pelagoBridgePort: port, pelagoBridgeToken: token });
  await chrome.runtime.sendMessage({ type: "reconnect" }).catch(() => {});
  await refresh();
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "session" && changes.pelagoStatus) void refresh();
});

void refresh();
