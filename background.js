importScripts("shared.js");

let queue = Promise.resolve();
const key = (tabId) => `tab_${tabId}`;

function withLock(fn) {
  queue = queue.then(fn).catch(() => {});
  return queue;
}

async function getList(tabId) {
  const data = await chrome.storage.session.get(key(tabId));
  return data[key(tabId)] || [];
}

async function setList(tabId, list) {
  await chrome.storage.session.set({ [key(tabId)]: list });
  const n = list.length;
  try {
    await chrome.action.setBadgeText({ tabId, text: n ? String(n) : "" });
    await chrome.action.setBadgeBackgroundColor({ tabId, color: "#2e9e4f" });
  } catch {}
}

function addItems(tabId, items) {
  return withLock(async () => {
    const list = await getList(tabId);
    let changed = false;
    for (const it of items) {
      const index = list.findIndex((x) => it.blobId
        ? x.blobId === it.blobId && x.frameId === it.frameId
        : !x.blobId && x.url === it.url);
      if (index < 0) {
        list.push(it);
        changed = true;
      } else if (it.kind === "meshy" && list[index].kind !== "meshy") {
        list[index] = { ...list[index], ...it, size: it.size || list[index].size };
        changed = true;
      }
    }
    if (changed) await setList(tabId, list);
  });
}

function header(headers, name) {
  const h = (headers || []).find((x) => x.name.toLowerCase() === name);
  return h ? h.value : "";
}

function dispositionFilename(value) {
  const m = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(value || "");
  if (!m) return "";
  try { return decodeURIComponent(m[1]); } catch { return m[1]; }
}

// Nova navegação de página inteira: zera a lista da aba.
chrome.webRequest.onBeforeRequest.addListener(
  (d) => {
    if (d.tabId >= 0 && d.type === "main_frame") withLock(() => setList(d.tabId, []));
  },
  { urls: ["<all_urls>"], types: ["main_frame"] }
);

// Observa toda resposta de rede (sempre ligado, não precisa recarregar a aba).
chrome.webRequest.onResponseStarted.addListener(
  (d) => {
    if (d.tabId < 0 || d.statusCode >= 400 || d.type === "main_frame") return;
    const type = header(d.responseHeaders, "content-type");
    const disp = dispositionFilename(header(d.responseHeaders, "content-disposition"));
    const size = parseInt(header(d.responseHeaders, "content-length"), 10) || 0;
    let kind = classify(d.url, type, disp);
    // Plano B: download grande de tipo desconhecido vindo de fetch/XHR = possível modelo.
    if (!kind && size > 300 * 1024 && ["xmlhttprequest", "other"].includes(d.type) &&
        !/^(image|video|audio|font)\/|text\/|javascript|wasm|json/i.test(type)) {
      kind = "grande?";
    }
    if (!kind) return;
    addItems(d.tabId, [{
      url: d.url, name: guessName(d.url, kind, disp), kind, size, type,
      source: "rede", frameId: d.frameId
    }]);
  },
  { urls: ["<all_urls>"] },
  ["responseHeaders"]
);

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === "add") {
    const tabId = msg.tabId ?? (sender.tab && sender.tab.id);
    if (tabId == null) return;
    const items = (msg.items || []).map((i) => ({ ...i, frameId: i.frameId ?? sender.frameId ?? 0 }));
    addItems(tabId, items).then(() => sendResponse(true));
    return true;
  }
  if (msg.type === "clear") {
    withLock(() => setList(msg.tabId, [])).then(() => sendResponse(true));
    return true;
  }
});

chrome.tabs.onRemoved.addListener((tabId) => chrome.storage.session.remove(key(tabId)));
