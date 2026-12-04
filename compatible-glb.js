function makeCompatibleGlb(glb, binOffset, json) {
  const compression = "EXT_meshopt_compression";
  const quantization = "KHR_mesh_quantization";
  const bin = glb.subarray(binOffset + 8);
  const chunks = [];
  let byteLength = 0;
  function append(bytes) {
    const offset = byteLength;
    chunks.push({ offset, bytes });
    byteLength += Math.ceil(bytes.length / 4) * 4;
    return offset;
  }

  const views = json.bufferViews.map((view) => {
    const encoded = view.extensions?.[compression];
    const source = encoded || view;
    const start = source.byteOffset || 0;
    if (source.buffer !== 0 || start + source.byteLength > bin.length) {
      throw new Error("O GLB referencia dados binários indisponíveis.");
    }
    const bytes = bin.subarray(start, start + source.byteLength);
    if (!encoded) return bytes;
    if (encoded.count * encoded.byteStride !== view.byteLength || view.byteLength > 256 * 1024 * 1024) {
      throw new Error("Tamanho Meshopt inválido ou acima do limite de conversão.");
    }
    const decoded = new Uint8Array(view.byteLength);
    globalThis.m3dMeshoptDecoder.decodeGltfBuffer(
      decoded, encoded.count, encoded.byteStride, bytes, encoded.mode, encoded.filter
    );
    delete view.extensions[compression];
    if (!Object.keys(view.extensions).length) delete view.extensions;
    return decoded;
  });

  json.bufferViews.forEach((view, i) => {
    view.buffer = 0;
    view.byteOffset = append(views[i]);
  });

  const floatAccessors = new Set();
  for (const mesh of json.meshes || []) {
    for (const primitive of mesh.primitives) {
      for (const attributes of [primitive.attributes, ...(primitive.targets || [])]) {
        for (const [semantic, index] of Object.entries(attributes)) {
          if (/^(POSITION|NORMAL|TANGENT|TEXCOORD_\d+)$/.test(semantic)) floatAccessors.add(index);
        }
      }
    }
  }

  if (json.extensionsUsed?.includes(quantization) || json.extensionsRequired?.includes(quantization)) {
    for (const index of floatAccessors) {
      const accessor = json.accessors[index];
      if (accessor.componentType === 5126) continue;
      if (accessor.sparse || accessor.bufferView === undefined) {
        throw new Error("Atributo quantizado esparso não suportado.");
      }
      const components = { VEC2: 2, VEC3: 3, VEC4: 4 }[accessor.type];
      const format = {
        5120: [1, "getInt8", 127],
        5121: [1, "getUint8", 255],
        5122: [2, "getInt16", 32767],
        5123: [2, "getUint16", 65535]
      }[accessor.componentType];
      if (!components || !format) throw new Error("Formato de atributo quantizado inválido.");
      const [size, read, divisor] = format;
      const bytes = views[accessor.bufferView];
      const source = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const stride = json.bufferViews[accessor.bufferView].byteStride || components * size;
      const start = accessor.byteOffset || 0;
      if (start + (accessor.count - 1) * stride + components * size > source.byteLength) {
        throw new Error("Atributo quantizado fora dos limites do GLB.");
      }
      const floats = new Float32Array(accessor.count * components);
      const normalize = (value) => accessor.normalized ? Math.max(-1, value / divisor) : value;
      for (let row = 0; row < accessor.count; row++) {
        for (let component = 0; component < components; component++) {
          floats[row * components + component] = normalize(source[read](start + row * stride + component * size, true));
        }
      }
      if (accessor.min) accessor.min = accessor.min.map((x) => Math.fround(normalize(x)));
      if (accessor.max) accessor.max = accessor.max.map((x) => Math.fround(normalize(x)));
      accessor.componentType = 5126;
      delete accessor.normalized;
      delete accessor.byteOffset;
      accessor.bufferView = json.bufferViews.length;
      json.bufferViews.push({
        buffer: 0, byteOffset: append(new Uint8Array(floats.buffer)), byteLength: floats.byteLength, target: 34962
      });
    }
  }

  for (const field of ["extensionsUsed", "extensionsRequired"]) {
    if (!json[field]) continue;
    json[field] = json[field].filter((name) => name !== compression && name !== quantization);
    if (!json[field].length) delete json[field];
  }
  json.buffers = [{ byteLength }];
  const metadata = new TextEncoder().encode(JSON.stringify(json));
  const jsonSize = Math.ceil(metadata.length / 4) * 4;
  const header = new Uint8Array(28 + jsonSize);
  header.fill(32, 20, 20 + jsonSize);
  header.set(metadata, 20);
  const view = new DataView(header.buffer);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, header.byteLength + byteLength, true);
  view.setUint32(12, jsonSize, true);
  view.setUint32(16, 0x4e4f534a, true);
  view.setUint32(20 + jsonSize, byteLength, true);
  view.setUint32(24 + jsonSize, 0x004e4942, true);
  const parts = [header];
  for (const { bytes } of chunks) {
    parts.push(bytes);
    if (bytes.length % 4) parts.push(new Uint8Array(4 - bytes.length % 4));
  }
  return new Blob(parts, { type: "model/gltf-binary" });
}
