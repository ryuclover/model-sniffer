async function decodeMeshy(buffer) {
  const view = new DataView(buffer);
  const text = new TextDecoder();
  if (buffer.byteLength < 8240 || text.decode(buffer.slice(0, 8)) !== "MESHY.AI") {
    throw new Error("Arquivo .meshy inválido.");
  }
  if (view.getUint16(8, true) !== 1) {
    throw new Error("Apenas .meshy versão 1 é compatível.");
  }

  // Layout v1 documentado pelo projeto meshy2glb.
  const counter = new Uint8Array(16);
  counter.set(new Uint8Array(buffer, 10, 12));
  counter[15] = 2;
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode('JSON{"accessors":[{"bufferView":'),
    "AES-CTR", false, ["decrypt"]
  );
  const prefix = await crypto.subtle.decrypt(
    { name: "AES-CTR", counter, length: 32 }, key, new Uint8Array(buffer, 32, 8192)
  );
  const glb = new Uint8Array(buffer.byteLength - 48);
  glb.set(new Uint8Array(prefix));
  glb.set(new Uint8Array(buffer, 8240), 8192);
  const result = new DataView(glb.buffer);
  if (result.getUint32(0, true) !== 0x46546c67 || result.getUint32(4, true) !== 2 ||
      result.getUint32(16, true) !== 0x4e4f534a) {
    throw new Error("O conteúdo extraído não é um GLB válido.");
  }
  const jsonSize = result.getUint32(12, true);
  const binOffset = 20 + jsonSize;
  if (binOffset + 8 > glb.length || binOffset % 4 ||
      result.getUint32(binOffset + 4, true) !== 0x004e4942 ||
      binOffset + 8 + result.getUint32(binOffset, true) !== glb.length) {
    throw new Error("O GLB está incompleto ou corrompido.");
  }
  result.setUint32(8, glb.length, true);
  return makeCompatibleGlb(glb, binOffset, JSON.parse(text.decode(glb.subarray(20, binOffset))));
}
