// Código compartilhado entre background.js (importScripts) e popup.html (<script>).

const MODEL_EXTS = [
  // formatos comuns / web
  "glb", "gltf", "meshy", "fbx", "obj", "mtl", "stl", "usdz", "usd", "usda", "usdc", "ply", "3mf", "dae",
  "vrm", "drc", "x3d", "wrl", "vrml",
  // gaussian splats / nuvem de pontos
  "splat", "spz", "ksplat",
  // formatos de DCC / CAD
  "blend", "3ds", "c4d", "lwo", "lws", "step", "stp", "iges", "igs", "amf", "abc", "3dm",
  "skp", "ztl", "ifc", "3dxml", "pmx", "pmd"
];
const ARCHIVE_EXTS = ["zip", "7z", "rar", "tar", "gz"];

const EXT_ALT = MODEL_EXTS.join("|");
const ARCH_ALT = ARCHIVE_EXTS.join("|");
const EXT_RE = new RegExp("\\.(" + EXT_ALT + ")(?=$|[?#&;])", "i");
const ARCH_RE = new RegExp("\\.(" + ARCH_ALT + ")(?=$|[?#&;])", "i");
const MIME_RE = /(model\/|gltf|x-fbx|\/stl|vnd\.usdz|x-tgif|\/vrml|x3d|collada|wavefront|x-blender|draco)/i;
const ARCH_MIME_RE = /(zip|x-7z|x-rar|x-tar|gzip)/i;
// Pacotes (zip etc.) só contam se a URL sugerir que são modelos/exportações.
const HINT_RE = /(model|mesh|3d|asset|export|convert|remesh|download|glb|fbx|obj|stl|usdz)/i;

function pathAndSearch(str) {
  let s = str;
  try {
    const u = new URL(str);
    if (u.protocol === "data:") return "";
    s = u.pathname + u.search;
  } catch {}
  try { s = decodeURIComponent(s); } catch {}
  return s;
}

function extKind(str) {
  const m = pathAndSearch(str).match(EXT_RE);
  return m ? m[1].toLowerCase() : null;
}

// Retorna o "tipo" detectado (ex.: "glb", "model", "zip") ou null.
function classify(url, contentType, dispositionName) {
  let k = extKind(url);
  if (k) return k;
  if (dispositionName) {
    k = extKind("http://x/" + encodeURIComponent(dispositionName));
    if (k) return k;
  }
  if (contentType && MIME_RE.test(contentType)) return "model";
  const s = pathAndSearch(url);
  if ((ARCH_RE.test(s) || (contentType && ARCH_MIME_RE.test(contentType))) && HINT_RE.test(s)) return "zip";
  return null;
}

function guessName(url, kind, dispositionName) {
  if (dispositionName) return dispositionName;
  const s = pathAndSearch(url);
  const all = s.match(new RegExp("[^/?&=#]+\\.(?:" + EXT_ALT + "|" + ARCH_ALT + ")(?=$|[?#&;])", "ig"));
  let name = all ? all[all.length - 1] : (s.split("?")[0].split("/").filter(Boolean).pop() || "model");
  if (kind && kind !== "model" && kind !== "zip" && !name.toLowerCase().endsWith("." + kind)) name += "." + kind;
  return name;
}
