// Mundo isolado: repassa as detecções do hook.js (MAIN) para a extensão.
(() => {
  if (window.__m3dRelay) return;
  window.__m3dRelay = true;
  window.addEventListener("message", (e) => {
    const d = e.data;
    if (e.source !== window || !d || d.__m3d !== 1) return;
    try { chrome.runtime.sendMessage({ type: "add", items: [d.item] }); } catch {}
  });
})();
