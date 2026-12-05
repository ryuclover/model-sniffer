const $ = (id) => document.getElementById(id);
let tabId = null;
let currentItems = [];

function fmt(bytes) {
  if (!bytes) return "tamanho desconhecido";
  const mb = bytes / 1048576;
  return mb >= 1 ? mb.toFixed(1) + " MB" : (bytes / 1024).toFixed(0) + " KB";
}
const safeName = (n) => (n || "model").replace(/[\\/:*?"<>|]/g, "_");
const setStatus = (t) => ($("status").textContent = t);

// Roda dentro de cada frame da página: lista URLs já carregadas + links no DOM.
async function scanPage(extAlt, archAlt) {
  const re = new RegExp("\\.(" + extAlt + "|" + archAlt + ")(?=$|[?#&;])", "i");
  const out = new Map();
  const test = (raw) => {
    if (!raw || typeof raw !== "string" || raw.length > 3000) return null;
    let abs;
    try { abs = new URL(raw, location.href); } catch { return null; }
    if (abs.protocol !== "http:" && abs.protocol !== "https:") return null;
    let s = abs.pathname + abs.search;
    try { s = decodeURIComponent(s); } catch {}
    return re.test(s) ? abs.href : null;
  };
  for (const e of performance.getEntriesByType("resource")) {
    const u = test(e.name);
    if (u) out.set(u, { url: u, size: e.decodedBodySize || e.encodedBodySize || 0, source: "histórico" });
  }
  const walk = (root) => {
    for (const el of root.querySelectorAll("*")) {
      for (const a of el.attributes) {
        const u = test(a.value);
        if (u && !out.has(u)) out.set(u, { url: u, size: 0, source: "página" });
      }
      if (el.shadowRoot) walk(el.shadowRoot);
    }
  };
  walk(document);

  // Testa o CONTEÚDO (primeiros bytes) das requisições fetch/XHR/other já feitas pela página.
  const sniff = (u8) => {
    const n = Math.min(u8.length, 512);
    let h = "";
    for (let i = 0; i < n; i++) h += String.fromCharCode(u8[i]);
    if (h.startsWith("MESHY.AI")) return "meshy";
    if (h.startsWith("glTF")) return "glb";
    if (h.startsWith("Kaydara FBX Binary") || h.startsWith("; FBX")) return "fbx";
    if (/^ply\r?\n/.test(h)) return "ply";
    if (h.startsWith("DRACO")) return "drc";
    if (h.startsWith("PXR-USDC")) return "usdc";
    if (h.startsWith("BLENDER")) return "blend";
    if (h.startsWith("ISO-10303-21")) return "step";
    if (/<COLLADA/.test(h)) return "dae";
    if (/^\s*solid[\s\S]*facet/.test(h)) return "stl";
    if (/^\s*\{[\s\S]*"asset"\s*:\s*\{[\s\S]*"version"/.test(h)) return "gltf";
    if (/^(#[^\n]*\n|mtllib[^\n]*\n|o [^\n]*\n|g [^\n]*\n)*v\s+-?[\d.]/.test(h)) return "obj";
    if (h.startsWith("PK\x03\x04")) return "zip";
    return null;
  };
  const cands = performance.getEntriesByType("resource")
    .filter((e) => ["fetch", "xmlhttprequest", "other"].includes(e.initiatorType) && /^https?:/.test(e.name) && !out.has(e.name))
    .slice(-80);
  await Promise.all(cands.map(async (e) => {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 5000);
    try {
      const r = await fetch(e.name, { headers: { Range: "bytes=0-1023" }, signal: ctl.signal });
      const ct = r.headers.get("content-type") || "";
      if (!r.body || /^(image|video|audio|font)\//i.test(ct) || /text\/(css|html|javascript)/i.test(ct)) { ctl.abort(); return; }
      const { value } = await r.body.getReader().read();
      ctl.abort();
      const kind = value && sniff(value);
      if (kind) {
        const total = parseInt((r.headers.get("content-range") || "").split("/")[1], 10);
        out.set(e.name, { url: e.name, size: total || e.decodedBodySize || 0, source: "conteúdo", kind });
      }
    } catch {} finally { clearTimeout(timer); }
  }));
  return Array.from(out.values());
}

// Roda no mundo MAIN do frame que criou o blob.
async function dlBlob(id, name, convert) {
  let b = window.__m3dBlobs && window.__m3dBlobs[id];
  if (!b) return { error: "O blob não está mais disponível." };
  if (convert) {
    try {
      b = await decodeMeshy(await b.arrayBuffer());
    } catch (error) {
      return { error: error.message };
    }
  }
  const u = (window.__m3dRaw || URL.createObjectURL.bind(URL))(b);
  const a = document.createElement("a");
  a.href = u; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(u), 30000);
  return { ok: true };
}

const glbName = (name) => safeName(name).replace(/\.meshy$/i, "") + ".glb";

async function saveGlb(buffer, name) {
  const url = URL.createObjectURL(await decodeMeshy(buffer));
  try {
    await chrome.downloads.download({ url, filename: name, saveAs: false });
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
}

function normalizeItem(it) {
  const name = (it.name || "").replace(/\.meshy\.grande\?$/i, ".meshy");
  if (it.kind !== "meshy" && extKind(it.url || "") !== "meshy" && !/\.meshy$/i.test(name)) return it;
  return { ...it, kind: "meshy", name: name || guessName(it.url || "", "meshy") };
}

async function download(it, convert = it.kind === "meshy") {
  const name = convert ? glbName(it.name) : safeName(it.name);
  try {
    if (convert) setStatus("Convertendo para GLB…");
    if (it.blobId) {
      const target = { tabId, frameIds: [it.frameId || 0] };
      if (convert) await chrome.scripting.executeScript({ target, world: "MAIN", files: ["meshopt.js", "compatible-glb.js", "meshy.js"] });
      const [r] = await chrome.scripting.executeScript({
        target, world: "MAIN", func: dlBlob, args: [it.blobId, name, convert]
      });
      if (!r?.result?.ok) throw new Error(r?.result?.error || "O blob não está mais disponível.");
    } else if (convert) {
      const url = new URL(it.url);
      if (!["https:", "http:"].includes(url.protocol)) throw new Error("URL incompatível.");
      const response = await fetch(url);
      if (!response.ok) throw new Error("O servidor retornou HTTP " + response.status + ".");
      await saveGlb(await response.arrayBuffer(), name);
    } else {
      await chrome.downloads.download({ url: it.url, filename: name, saveAs: false });
    }
    if (convert) setStatus("Download do GLB iniciado.");
  } catch (error) {
    setStatus("Falha no download de " + name + ". " + error.message);
  }
}

async function render() {
  const k = "tab_" + tabId;
  const data = await chrome.storage.session.get(k);
  currentItems = (data[k] || []).map(normalizeItem);
  const listEl = $("list");
  $("all").hidden = currentItems.length < 2;

  if (!currentItems.length) {
    listEl.innerHTML = '<div class="empty">Nenhum arquivo 3D detectado ainda.<br>' +
      'Clique em <b>Capturar neste site</b> com o modelo aberto. Não precisa recarregar a página.</div>';
    return;
  }
  listEl.innerHTML = "";
  for (const it of currentItems) {
    const div = document.createElement("div");
    div.className = "item";
    const name = document.createElement("div");
    name.className = "name";
    name.textContent = it.name;
    name.title = it.url;
    const meta = document.createElement("div");
    meta.className = "meta";
    const kt = document.createElement("span");
    kt.className = "tag k"; kt.textContent = it.kind;
    const st = document.createElement("span");
    st.className = "tag"; st.textContent = it.source;
    meta.append(kt, st, fmt(it.size));
    const dl = document.createElement("button");
    dl.textContent = it.kind === "meshy" ? "Baixar como GLB" : "Baixar";
    dl.onclick = () => download(it);
    div.append(name, meta, dl);
    if (it.kind === "meshy") {
      const original = document.createElement("button");
      original.className = "sec";
      original.style.marginLeft = "6px";
      original.textContent = "Baixar .meshy";
      original.onclick = () => download(it, false);
      div.append(original);
    }
    if (!it.blobId) {
      const cp = document.createElement("button");
      cp.className = "sec"; cp.style.marginLeft = "6px"; cp.textContent = "Copiar URL";
      cp.onclick = () => navigator.clipboard.writeText(it.url);
      div.append(cp);
    }
    listEl.append(div);
  }
}

async function scan() {
  setStatus("Escaneando…");
  const target = { tabId, allFrames: true };
  try {
    await chrome.scripting.executeScript({ target, files: ["relay.js"] });
    await chrome.scripting.executeScript({ target, world: "MAIN", files: ["hook.js"] });
    const results = await chrome.scripting.executeScript({ target, func: scanPage, args: [EXT_ALT, ARCH_ALT] });
    const items = [];
    for (const r of results) {
      for (const c of r.result || []) {
        const kind = c.kind || classify(c.url, "", "");
        if (!kind) continue;
        items.push({ url: c.url, name: guessName(c.url, kind), kind, size: c.size, type: "", source: c.source, frameId: r.frameId });
      }
    }
    await chrome.runtime.sendMessage({ type: "add", tabId, items });
    await render();
    setStatus(`Pronto. Monitorando esta aba ao vivo: novos modelos (inclusive conversões/exportações) aparecem aqui.`);
  } catch (e) {
    setStatus("Não foi possível escanear esta página (páginas internas do navegador são bloqueadas).");
  }
}

const fileInput = $("meshyFile");
const pickFile = $("local");
const convertFile = $("convert");

pickFile.onclick = () => fileInput.click();
fileInput.onchange = () => {
  const file = fileInput.files[0];
  $("selectedFile").textContent = file?.name || "";
  $("selectedFile").title = file?.name || "";
  convertFile.disabled = !file;
};

convertFile.onclick = async () => {
  const file = fileInput.files[0];
  if (!file || convertFile.disabled) return;
  pickFile.disabled = convertFile.disabled = true;
  try {
    setStatus("Convertendo para GLB…");
    await saveGlb(await file.arrayBuffer(), glbName(file.name));
    setStatus("Download do GLB iniciado.");
  } catch (error) {
    setStatus("Falha na conversão. " + error.message);
  } finally {
    pickFile.disabled = convertFile.disabled = false;
  }
};
$("scan").onclick = scan;
$("clear").onclick = async () => { await chrome.runtime.sendMessage({ type: "clear", tabId }); render(); };
$("all").onclick = async () => { for (const it of currentItems) await download(it); };

chrome.storage.onChanged.addListener((ch, area) => {
  if (area === "session" && ch["tab_" + tabId]) render();
});

$("pin").onclick = async () => {
  await chrome.windows.create({
    url: chrome.runtime.getURL("popup.html") + "?tab=" + tabId,
    type: "popup", width: 440, height: 620
  });
  window.close();
};

(async () => {
  const fixed = new URLSearchParams(location.search).get("tab");
  if (fixed) {
    // Janela destacada: fica presa à aba de onde foi aberta.
    tabId = parseInt(fixed, 10);
    $("pin").hidden = true;
    try {
      const t = await chrome.tabs.get(tabId);
      document.querySelector("h1").textContent = "Modelos 3D: " + (t.title || "aba").slice(0, 40);
    } catch {
      setStatus("A aba original foi fechada.");
    }
  } else {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    tabId = tab.id;
  }
  render();
})();
