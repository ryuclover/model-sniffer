// Injetado no mundo MAIN da página (ao clicar em "Capturar neste site").
// Detecta modelos 3D pelo CONTEÚDO (magic bytes), mesmo sem extensão na URL:
// respostas de fetch/XHR e Blobs criados com URL.createObjectURL.
(() => {
  if (window.__m3dHook) return;
  window.__m3dHook = true;

  const blobs = (window.__m3dBlobs = window.__m3dBlobs || {});
  let seq = 0;
  const reported = new Set();
  const SKIP_CT = /^(image|video|audio|font)\/|text\/(css|html|javascript)|javascript/i;
  const MIME = /(model\/|gltf|x-fbx|\/stl|vnd\.usdz|collada|draco)/i;

  try { performance.setResourceTimingBufferSize(10000); } catch {}

  function sniff(u8) {
    const n = Math.min(u8.length, 512);
    let head = "";
    for (let i = 0; i < n; i++) head += String.fromCharCode(u8[i]);
    if (head.startsWith("MESHY.AI")) return "meshy";
    if (head.startsWith("glTF")) return "glb";
    if (head.startsWith("Kaydara FBX Binary") || head.startsWith("; FBX")) return "fbx";
    if (/^ply\r?\n/.test(head)) return "ply";
    if (head.startsWith("DRACO")) return "drc";
    if (head.startsWith("PXR-USDC")) return "usdc";
    if (head.startsWith("#usda")) return "usda";
    if (head.startsWith("BLENDER")) return "blend";
    if (head.startsWith("ISO-10303-21")) return "step";
    if (head.startsWith("#VRML")) return "wrl";
    if (/<COLLADA/.test(head)) return "dae";
    if (/^\s*solid[\s\S]*facet/.test(head)) return "stl";
    if (/^\s*\{[\s\S]*"asset"\s*:\s*\{[\s\S]*"version"/.test(head)) return "gltf";
    if (/^(#[^\n]*\n|mtllib[^\n]*\n|o [^\n]*\n|g [^\n]*\n)*v\s+-?[\d.]/.test(head)) return "obj";
    return null;
  }

  function baseName(url) {
    try {
      const p = decodeURIComponent(new URL(url, location.href).pathname);
      return p.split("/").filter(Boolean).pop() || "model";
    } catch { return "model"; }
  }

  function report(item) {
    const id = (item.blobId || item.url) + "|" + item.size;
    if (reported.has(id)) return;
    reported.add(id);
    let name = item.name || baseName(item.url);
    if (item.kind !== "model" && !name.toLowerCase().endsWith("." + item.kind)) name += "." + item.kind;
    window.postMessage({ __m3d: 1, item: { ...item, name } }, "*");
  }

  // fetch
  const origFetch = window.fetch;
  if (origFetch) {
    window.fetch = function (...args) {
      const p = origFetch.apply(this, args);
      p.then(async (r) => {
        try {
          const ct = r.headers.get("content-type") || "";
          if (SKIP_CT.test(ct) || !r.body) return;
          const len = +r.headers.get("content-length") || 0;
          if (len && len < 64) return;
          const rd = r.clone().body.getReader();
          const { value } = await rd.read();
          rd.cancel().catch(() => {});
          if (!value) return;
          const kind = sniff(value);
          if (kind) report({ url: r.url, kind, size: len, type: ct, source: "conteúdo" });
        } catch {}
      }).catch(() => {});
      return p;
    };
  }

  // XMLHttpRequest
  const origOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url) {
    try {
      this.__m3dUrl = url;
      this.addEventListener("load", () => {
        try {
          const abs = new URL(this.__m3dUrl, location.href).href;
          const res = this.response;
          if (this.responseType === "arraybuffer" && res && res.byteLength > 64) {
            const kind = sniff(new Uint8Array(res, 0, Math.min(512, res.byteLength)));
            if (kind) report({ url: abs, kind, size: res.byteLength, type: "", source: "conteúdo" });
          } else if (this.responseType === "blob" && res && res.size > 64) {
            res.slice(0, 512).arrayBuffer().then((b) => {
              const kind = sniff(new Uint8Array(b));
              if (kind) report({ url: abs, kind, size: res.size, type: res.type, source: "conteúdo" });
            });
          }
        } catch {}
      });
    } catch {}
    return origOpen.apply(this, arguments);
  };

  // Blobs (modelos gerados/convertidos no próprio navegador)
  const rawCreate = URL.createObjectURL.bind(URL);
  window.__m3dRaw = rawCreate;
  URL.createObjectURL = function (obj) {
    const u = rawCreate(obj);
    try {
      if (obj instanceof Blob && obj.size > 64) {
        obj.slice(0, 512).arrayBuffer().then((b) => {
          const kind = sniff(new Uint8Array(b)) || (MIME.test(obj.type) ? "model" : null);
          if (kind) {
            const id = "b" + ++seq + "_" + Date.now();
            blobs[id] = obj;
            report({ blobId: id, url: u, kind, size: obj.size, type: obj.type, source: "blob", name: "modelo" });
          }
        });
      }
    } catch {}
    return u;
  };
})();
