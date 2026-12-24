// MV3 service worker for dia-mcp Companion (Tier 2 Native Messaging bridge).
// Per verified ArcCore behavior: never pass `groupId` to `chrome.tabs.create()`.
// Create the tab first, then call `chrome.tabs.group({ tabIds: [tab.id], groupId })`.

export const MAX_BUFFER = 500;
const IDLE_DETACH_MS = 5 * 60 * 1000;

/** @type {Map<number, { lastActivityAt: number, timer: ReturnType<typeof setTimeout> | null }>} */
const attachedTabs = new Map();
/** @type {Map<number, Array<Record<string, unknown>>>} */
const consoleBuffers = new Map();
/** @type {Map<number, Array<Record<string, unknown>>>} */
const networkBuffers = new Map();
let nextConsoleId = 1;

function pushBounded(map, tabId, entry) {
  let list = map.get(tabId);
  if (!list) {
    list = [];
    map.set(tabId, list);
  }
  if (list.length >= MAX_BUFFER) {
    list.shift();
  }
  list.push(entry);
}

function clearTabTimer(tabId) {
  const state = attachedTabs.get(tabId);
  if (state?.timer) {
    clearTimeout(state.timer);
    state.timer = null;
  }
}

function touchTab(tabId) {
  const state = attachedTabs.get(tabId);
  if (!state) {
    return;
  }
  if (state.timer) {
    clearTimeout(state.timer);
  }
  state.lastActivityAt = Date.now();
  state.timer = setTimeout(() => {
    void detachTab(tabId);
  }, IDLE_DETACH_MS);
}

function toTabHandle(tab) {
  return {
    id: String(tab.id ?? ""),
    title: tab.title ?? "",
    url: tab.url ?? "",
    profile: "default",
    loading: tab.status === "loading",
    isFavorite: false,
    isPinned: Boolean(tab.pinned),
    isFocused: Boolean(tab.active),
  };
}

function parseNumericTabId(tabId) {
  const numeric = typeof tabId === "number" ? tabId : Number(tabId);
  if (!Number.isInteger(numeric) || numeric < 0) {
    throw new Error(`Invalid numeric tabId: ${String(tabId)}`);
  }
  return numeric;
}

export async function createGroupedAgentTab(url, groupTitle = "dia-mcp", color = "blue") {
  const tab = await chrome.tabs.create({ url, active: false });
  if (typeof tab.id !== "number") {
    throw new Error("Dia returned a tab without a numeric ID.");
  }
  const groupId = await chrome.tabs.group({ tabIds: [tab.id] });
  await chrome.tabGroups.update(groupId, { title: groupTitle, color, collapsed: false });
  return { tabId: tab.id, groupId, tab };
}

export async function attachTab(tabId) {
  const numericId = parseNumericTabId(tabId);
  if (attachedTabs.has(numericId)) {
    touchTab(numericId);
    return { tabId: numericId, attached: true, alreadyAttached: true };
  }

  await chrome.debugger.attach({ tabId: numericId }, "1.3");
  attachedTabs.set(numericId, { lastActivityAt: Date.now(), timer: null });
  touchTab(numericId);

  for (const domain of ["Runtime.enable", "Log.enable", "Network.enable"]) {
    try {
      await chrome.debugger.sendCommand({ tabId: numericId }, domain);
    } catch {
      // Keep attached even if a domain is unsupported on a special tab.
    }
  }

  return { tabId: numericId, attached: true, alreadyAttached: false };
}

export async function detachTab(tabId) {
  const numericId = parseNumericTabId(tabId);
  clearTabTimer(numericId);
  const wasAttached = attachedTabs.delete(numericId);
  if (wasAttached) {
    try {
      await chrome.debugger.detach({ tabId: numericId });
    } catch {
      // Tab may already be closed or detached.
    }
  }
  return { tabId: numericId, detached: true };
}

export async function detachAllDebuggers() {
  const targets = [...attachedTabs.keys()];
  for (const tabId of targets) {
    clearTabTimer(tabId);
  }
  attachedTabs.clear();
  for (const tabId of targets) {
    try {
      await chrome.debugger.detach({ tabId });
    } catch {
      // Tab may already be closed or detached.
    }
  }
}

export function getBufferedConsole(tabId) {
  return [...(consoleBuffers.get(parseNumericTabId(tabId)) ?? [])];
}

export function getBufferedNetwork(tabId) {
  return [...(networkBuffers.get(parseNumericTabId(tabId)) ?? [])];
}

async function handleManageTabGroup(params = {}) {
  const action = params.action;
  if (action === "list") {
    const groups = await chrome.tabGroups.query({});
    const first = groups[0];
    return {
      groupId: first?.id ?? -1,
      title: first?.title,
      color: first?.color,
      tabIds: [],
      groups,
    };
  }

  if (action === "create") {
    const tabIds = Array.isArray(params.tabIds) ? params.tabIds : [];
    const groupId = await chrome.tabs.group({ tabIds });
    await chrome.tabGroups.update(groupId, {
      ...(params.title !== undefined ? { title: params.title } : {}),
      ...(params.color !== undefined ? { color: params.color } : {}),
      ...(params.collapsed !== undefined ? { collapsed: params.collapsed } : {}),
    });
    return { groupId, title: params.title, color: params.color, tabIds };
  }

  if (action === "update" || action === "collapse") {
    const groupId = params.groupId;
    if (typeof groupId !== "number") {
      throw new Error(`tabGroups ${action} requires numeric groupId.`);
    }
    const updated = await chrome.tabGroups.update(groupId, {
      ...(params.title !== undefined ? { title: params.title } : {}),
      ...(params.color !== undefined ? { color: params.color } : {}),
      ...(action === "collapse"
        ? { collapsed: params.collapsed ?? true }
        : params.collapsed !== undefined
          ? { collapsed: params.collapsed }
          : {}),
    });
    return {
      groupId: updated.id,
      title: updated.title,
      color: updated.color,
      tabIds: Array.isArray(params.tabIds) ? params.tabIds : [],
    };
  }

  if (action === "ungroup") {
    const tabIds = Array.isArray(params.tabIds) ? params.tabIds : [];
    await chrome.tabs.ungroup(tabIds);
    return { groupId: -1, tabIds };
  }

  throw new Error(`Unsupported manageTabGroup action: ${String(action)}`);
}

export async function handleRpcMessage(msg) {
  const command = msg?.method ?? msg?.type;
  const params = msg?.params ?? msg ?? {};

  switch (command) {
    case "PANIC_STOP": {
      await detachAllDebuggers();
      return { stopped: true };
    }
    case "STATUS": {
      return {
        attachedTabCount: attachedTabs.size,
        attachedTabIds: [...attachedTabs.keys()],
      };
    }
    case "listTabs": {
      const tabs = await chrome.tabs.query({});
      return tabs.map(toTabHandle);
    }
    case "openTab": {
      const url = typeof params.url === "string" ? params.url : "about:blank";
      if (typeof params.groupTitle === "string" && params.groupTitle.length > 0) {
        const created = await createGroupedAgentTab(url, params.groupTitle, params.color);
        return toTabHandle(created.tab);
      }
      const tab = await chrome.tabs.create({ url, active: !params.background });
      return toTabHandle(tab);
    }
    case "closeTab": {
      const numericId = parseNumericTabId(params.tabId);
      await detachTab(numericId);
      await chrome.tabs.remove(numericId);
      consoleBuffers.delete(numericId);
      networkBuffers.delete(numericId);
      return { closed: true, tabId: String(numericId) };
    }
    case "manageTabGroup": {
      return await handleManageTabGroup(params);
    }
    case "attachTab": {
      return await attachTab(params.tabId);
    }
    case "detachTab": {
      return await detachTab(params.tabId);
    }
    default:
      throw new Error(`Unknown RPC method: ${String(command)}`);
  }
}

chrome.debugger.onEvent.addListener((source, method, params) => {
  const tabId = source.tabId;
  if (typeof tabId !== "number" || !attachedTabs.has(tabId)) {
    return;
  }
  touchTab(tabId);

  if (method === "Runtime.consoleAPICalled") {
    const rawLevel = typeof params?.type === "string" ? params.type : "log";
    const level =
      rawLevel === "warning"
        ? "warn"
        : rawLevel === "error" || rawLevel === "info" || rawLevel === "debug"
          ? rawLevel
          : "log";
    const args = Array.isArray(params?.args) ? params.args : [];
    const text = args.map((arg) => arg?.value ?? arg?.description ?? "").join(" ");
    const frame = params?.stackTrace?.callFrames?.[0];
    pushBounded(consoleBuffers, tabId, {
      id: nextConsoleId++,
      ts: new Date().toISOString(),
      level,
      text: String(text),
      source: frame?.url,
      line: typeof frame?.lineNumber === "number" ? frame.lineNumber + 1 : undefined,
    });
    return;
  }

  if (method === "Log.entryAdded" && params?.entry) {
    const entry = params.entry;
    const rawLevel = entry.level;
    const level =
      rawLevel === "warning"
        ? "warn"
        : rawLevel === "error" || rawLevel === "info" || rawLevel === "verbose"
          ? rawLevel === "verbose"
            ? "debug"
            : rawLevel
          : "log";
    pushBounded(consoleBuffers, tabId, {
      id: nextConsoleId++,
      ts: new Date().toISOString(),
      level,
      text: String(entry.text ?? ""),
      source: entry.url,
      line: entry.lineNumber,
    });
    return;
  }

  // Never store raw cookies, auth headers, request bodies, or response bodies.
  if (method === "Network.requestWillBeSent" && params?.requestId && params?.request) {
    pushBounded(networkBuffers, tabId, {
      reqId: String(params.requestId),
      method: String(params.request.method ?? "GET"),
      url: String(params.request.url ?? ""),
      resourceType: params.type,
    });
    return;
  }

  if (method === "Network.responseReceived" && params?.requestId && params?.response) {
    const list = networkBuffers.get(tabId);
    const existing = list?.find((item) => item.reqId === String(params.requestId));
    if (existing) {
      existing.status = params.response.status;
      existing.resourceType = params.type ?? existing.resourceType;
    } else {
      pushBounded(networkBuffers, tabId, {
        reqId: String(params.requestId),
        method: "GET",
        url: String(params.response.url ?? ""),
        status: params.response.status,
        resourceType: params.type,
      });
    }
    return;
  }

  if (method === "Network.loadingFailed" && params?.requestId) {
    const list = networkBuffers.get(tabId);
    const existing = list?.find((item) => item.reqId === String(params.requestId));
    if (existing) {
      existing.failed = true;
    } else {
      pushBounded(networkBuffers, tabId, {
        reqId: String(params.requestId),
        method: "GET",
        url: "",
        failed: true,
      });
    }
  }
});

chrome.debugger.onDetach.addListener((source) => {
  if (typeof source.tabId === "number") {
    clearTabTimer(source.tabId);
    attachedTabs.delete(source.tabId);
  }
});

chrome.tabs.onRemoved?.addListener((tabId) => {
  clearTabTimer(tabId);
  attachedTabs.delete(tabId);
  consoleBuffers.delete(tabId);
  networkBuffers.delete(tabId);
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  const command = msg?.method ?? msg?.type;
  if (command === "STATUS") {
    sendResponse({
      attachedTabCount: attachedTabs.size,
      attachedTabIds: [...attachedTabs.keys()],
    });
    return false;
  }

  handleRpcMessage(msg)
    .then((result) => sendResponse(result))
    .catch((err) => sendResponse({ error: err instanceof Error ? err.message : String(err) }));
  return true;
});
