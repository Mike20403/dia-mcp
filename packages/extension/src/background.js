// MV3 service worker scaffold for dia-mcp Companion (Tier 2 Native Messaging bridge).
// Per verified ArcCore behavior: never pass `groupId` to `chrome.tabs.create()`.
// Create the tab first, then call `chrome.tabs.group({ tabIds: [tab.id], groupId })`.

const attachedTabs = new Set();

export async function createGroupedAgentTab(url, groupTitle = "dia-mcp", color = "blue") {
  const tab = await chrome.tabs.create({ url, active: false });
  if (typeof tab.id !== "number") {
    throw new Error("Dia returned a tab without a numeric ID.");
  }
  const groupId = await chrome.tabs.group({ tabIds: [tab.id] });
  await chrome.tabGroups.update(groupId, { title: groupTitle, color, collapsed: false });
  return { tabId: tab.id, groupId };
}

export async function detachAllDebuggers() {
  const targets = [...attachedTabs];
  attachedTabs.clear();
  for (const tabId of targets) {
    try {
      await chrome.debugger.detach({ tabId });
    } catch {
      // Tab may already be closed or detached.
    }
  }
}

chrome.debugger.onDetach.addListener((source) => {
  if (typeof source.tabId === "number") {
    attachedTabs.delete(source.tabId);
  }
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === "PANIC_STOP") {
    detachAllDebuggers().then(() => sendResponse({ stopped: true }));
    return true;
  }
  if (msg?.type === "STATUS") {
    sendResponse({ attachedTabCount: attachedTabs.size });
    return false;
  }
  return false;
});
