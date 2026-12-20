'use strict';

const fs = require('fs');
const vm = require('vm');
const zlib = require('zlib');
const { readBbmodelFile, buildOutlinerTree, parseAnimations } = require('../src/bbmodel_reader');
const { evalMolang } = require('../src/molang');
const { crc32 } = require('../src/png_validator');
const { readZipEntries } = require('./zip_reader');

function decodePngPixels(buf) {
  let off = 8;
  let width = 0, height = 0, colorType = 6;
  const idats = [];
  while (off < buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.subarray(off + 4, off + 8).toString('ascii');
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      colorType = data[9];
    } else if (type === 'IDAT') {
      idats.push(data);
    } else if (type === 'IEND') break;
    off += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idats));
  const bpp = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 4 ? 2 : 1;
  const stride = width * bpp;
  const pixels = new Uint8ClampedArray(width * height * 4);
  const prev = new Uint8Array(stride);
  const cur = new Uint8Array(stride);
  let rOff = 0;
  for (let y = 0; y < height; y++) {
    const ftype = raw[rOff++];
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? cur[x - bpp] : 0;
      const b = prev[x];
      const c = x >= bpp ? prev[x - bpp] : 0;
      let v = raw[rOff++];
      if (ftype === 1) v = (v + a) & 0xff;
      else if (ftype === 2) v = (v + b) & 0xff;
      else if (ftype === 3) v = (v + ((a + b) >> 1)) & 0xff;
      else if (ftype === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        const pr = (pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c);
        v = (v + pr) & 0xff;
      }
      cur[x] = v;
    }
    for (let x = 0; x < width; x++) {
      const dst = (y * width + x) * 4;
      if (colorType === 6) {
        pixels[dst] = cur[x * 4];
        pixels[dst + 1] = cur[x * 4 + 1];
        pixels[dst + 2] = cur[x * 4 + 2];
        pixels[dst + 3] = cur[x * 4 + 3];
      } else if (colorType === 2) {
        pixels[dst] = cur[x * 3];
        pixels[dst + 1] = cur[x * 3 + 1];
        pixels[dst + 2] = cur[x * 3 + 2];
        pixels[dst + 3] = 255;
      } else {
        const g = cur[x * bpp];
        pixels[dst] = pixels[dst + 1] = pixels[dst + 2] = g;
        pixels[dst + 3] = colorType === 4 ? cur[x * 2 + 1] : 255;
      }
    }
    prev.set(cur);
  }
  return { width, height, data: pixels };
}

function makeSimpleZip(entriesMap) {
  const parts = [];
  const cd = [];
  let offset = 0;
  for (const [name, content] of entriesMap.entries()) {
    const buf = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
    const nameBuf = Buffer.from(name, 'utf8');
    const crc = crc32(buf);
    const comp = zlib.deflateRawSync(buf, { level: 9 });
    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(0x0800, 6);
    lfh.writeUInt16LE(8, 8);
    lfh.writeUInt32LE(crc >>> 0, 14);
    lfh.writeUInt32LE(comp.length, 18);
    lfh.writeUInt32LE(buf.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    parts.push(lfh, nameBuf, comp);

    const cdfh = Buffer.alloc(46);
    cdfh.writeUInt32LE(0x02014b50, 0);
    cdfh.writeUInt16LE(20, 4);
    cdfh.writeUInt16LE(20, 6);
    cdfh.writeUInt16LE(0x0800, 8);
    cdfh.writeUInt16LE(8, 10);
    cdfh.writeUInt32LE(crc >>> 0, 16);
    cdfh.writeUInt32LE(comp.length, 20);
    cdfh.writeUInt32LE(buf.length, 24);
    cdfh.writeUInt16LE(nameBuf.length, 28);
    cdfh.writeUInt32LE(offset, 42);
    cd.push(cdfh, nameBuf);
    offset += 30 + nameBuf.length + comp.length;
  }
  const cdStart = offset;
  let cdLen = 0;
  for (const b of cd) { parts.push(b); cdLen += b.length; }
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entriesMap.size, 8);
  eocd.writeUInt16LE(entriesMap.size, 10);
  eocd.writeUInt32LE(cdLen, 12);
  eocd.writeUInt32LE(cdStart, 16);
  parts.push(eocd);
  return Buffer.concat(parts);
}

/**
 * Executa o plugin oficial `cpm_plugin.js` dentro de uma VM Node com mocks do Blockbench
 * sobre um `.bbmodel`, retornando o Map de entradas do `.cpmproject` gerado por ele.
 */
async function exportWithOfficialPlugin(cpmPluginPath, bbmodelPath) {
  const { model } = await readBbmodelFile(bbmodelPath);
  const warnings = [];
  const texturesMeta = (model.textures || []).map((t, i) => ({
    uuid: t.uuid || `tex_${i}`,
    id: String(t.id ?? i),
    name: t.name || `tex_${i}`,
    uv_width: t.uv_width !== undefined ? t.uv_width : (model.resolution?.width || 16),
    uv_height: t.uv_height !== undefined ? t.uv_height : (model.resolution?.height || 16),
    source: t.source || '',
  }));
  const { allGroups, cubes } = buildOutlinerTree(model, texturesMeta, warnings);
  const parsedAnims = parseAnimations(model, allGroups, warnings);

  let registeredPlugin = null;
  let registeredCodec = null;
  let exportPromiseResolve = null;

  class FakeWindow {
    static [Symbol.hasInstance](inst) { return inst && typeof inst === 'object' && 'localStorage' in inst; }
  }
  class FakeStorage {
    constructor() { this._m = new Map(); }
    getItem(k) { return this._m.has(k) ? this._m.get(k) : null; }
    setItem(k, v) { this._m.set(k, String(v)); }
  }
  class FakeResponse {
    constructor(buf) { this._buf = buf; }
    async arrayBuffer() { return this._buf.buffer.slice(this._buf.byteOffset, this._buf.byteOffset + this._buf.byteLength); }
    async blob() { return new FakeBlob([this._buf]); }
    async text() { return this._buf.toString('utf8'); }
  }
  class FakeCanvasRenderingContext2D {}
  class FakeHTMLCanvasElement {}
  class FakeBlob {
    constructor(parts) { this._buf = Buffer.concat(parts.map(p => Buffer.isBuffer(p) ? p : Buffer.from(p))); }
    async arrayBuffer() { return this._buf.buffer.slice(this._buf.byteOffset, this._buf.byteOffset + this._buf.byteLength); }
  }
  class FakeFileReader {
    readAsDataURL(blob) {
      queueMicrotask(() => {
        this.result = 'data:application/octet-stream;base64,' + blob._buf.toString('base64');
        if (this.onload) this.onload();
        if (this.onloadend) this.onloadend();
      });
    }
  }
  class FakeJSZip {
    constructor() { this._entries = new Map(); }
    folder(name) {
      const prefix = name + '/';
      const self = this;
      return {
        folder(sub) { return self.folder(prefix + sub); },
        file(n, data, opts) {
          const buf = (opts && opts.base64) ? Buffer.from(data, 'base64') : Buffer.from(data);
          self._entries.set(prefix + n, buf);
        },
      };
    }
    file(name, data, opts) {
      if (data === undefined) {
        if (this._loaded && this._loaded.has(name)) return this._loaded.get(name);
        if (name === 'map') return { async: async () => '{"version":3,"sources":[],"names":[],"mappings":""}' };
        return null;
      }
      const buf = (opts && opts.base64) ? Buffer.from(data, 'base64') : Buffer.from(data);
      this._entries.set(name, buf);
      return this;
    }
    async loadAsync(ab) {
      const buf = Buffer.from(ab);
      this.files = {};
      this._loaded = new Map();
      let eocdOff = -1;
      for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
        if (buf.readUInt32LE(i) === 0x06054b50) { eocdOff = i; break; }
      }
      if (eocdOff !== -1) {
        const total = buf.readUInt16LE(eocdOff + 10);
        let cdOff = buf.readUInt32LE(eocdOff + 16);
        for (let idx = 0; idx < total; idx++) {
          if (buf.readUInt32LE(cdOff) !== 0x02014b50) break;
          const compMethod = buf.readUInt16LE(cdOff + 10);
          const compSize = buf.readUInt32LE(cdOff + 20);
          const nameLen = buf.readUInt16LE(cdOff + 28);
          const extraLen = buf.readUInt16LE(cdOff + 30);
          const commentLen = buf.readUInt16LE(cdOff + 32);
          const localOff = buf.readUInt32LE(cdOff + 42);
          const name = buf.subarray(cdOff + 46, cdOff + 46 + nameLen).toString('utf8');
          cdOff += 46 + nameLen + extraLen + commentLen;
          if (name.endsWith('/')) continue;
          const lNameLen = buf.readUInt16LE(localOff + 26);
          const lExtraLen = buf.readUInt16LE(localOff + 28);
          const dataStart = localOff + 30 + lNameLen + lExtraLen;
          const compData = buf.subarray(dataStart, dataStart + compSize);
          const raw = compMethod === 8 ? zlib.inflateRawSync(compData) : compData;
          const entryObj = {
            async: async (type) => type === 'base64' ? raw.toString('base64') : raw.toString('utf8'),
          };
          this.files[name] = entryObj;
          this._loaded.set(name, entryObj);
        }
      }
      return this;
    }
    async generateAsync() {
      return new FakeBlob([makeSimpleZip(this._entries)]);
    }
  }

  const safeConsoleFn = (fn) => {
    const f = (...args) => fn(...args);
    f.apply = (thisArg, args) => fn(...(Array.isArray(args) ? args : [args]));
    return f;
  };
  const silentConsole = {
    log: safeConsoleFn(() => {}),
    info: safeConsoleFn(() => {}),
    warn: safeConsoleFn(() => {}),
    error: safeConsoleFn(() => {}),
  };

  class OutlinerNode {}
  class OutlinerElement extends OutlinerNode {}
  class Group extends OutlinerNode {
    constructor(pr) {
      super();
      this.export = true;
      this.visibility = true;
      Object.assign(this, pr);
      this.children = [];
      if (!this.origin) this.origin = [0, 0, 0];
      if (!this.rotation) this.rotation = [0, 0, 0];
    }
    init() { return this; }
    extend(pr) { Object.assign(this, pr); }
    createUniqueName(all) {
      const base = this.name.replace(/\d+$/, '');
      if (!all.some((g) => g !== this && g.name === this.name)) return;
      for (let i = 2; i < 8000; i++) {
        if (!all.some((g) => g !== this && g.name === base + i)) { this.name = base + i; return; }
      }
    }
  }
  class Cube extends OutlinerElement {
    constructor(pr) { super(); Object.assign(this, pr); }
  }
  class Texture {
    constructor(pr) { Object.assign(this, pr); }
  }
  class Animation {
    constructor() {}
  }
  class GeneralAnimator {}
  class BoneAnimator extends GeneralAnimator {}

  // Helper vetores usados pelo plugin
  function attachVecHelpers(v) {
    v.V3_add = (o) => { v[0] += o[0]; v[1] += o[1]; v[2] += o[2]; };
    v.allEqual = (val) => v[0] === val && v[1] === val && v[2] === val;
    return v;
  }

  // Converte estruturas carregadas do .bbmodel para instâncias das classes esperadas pelo plugin oficial
  const groupInstanceMap = new Map();
  const bbGroups = allGroups.map((g) => {
    const inst = new Group({
      uuid: g.uuid,
      name: g.name,
      origin: attachVecHelpers([...g.origin]),
      rotation: attachVecHelpers([...g.rotation]),
      parent: g.parent === 'root' ? 'root' : null,
      export: g.export,
      visibility: g.visibility,
      isOpen: g.isOpen,
      is_rotation_subgroup: g.is_rotation_subgroup,
      is_catch_bone: g.is_catch_bone,
      cpm_hidden: g.cpm_hidden,
      cpm_dva: g.cpm_dva,
      cpm_copy_transform: g.cpm_copy_transform,
      cpm_data: g.cpm_data,
    });
    groupInstanceMap.set(g, inst);
    return inst;
  });

  const cubeInstances = cubes.map((c) => {
    const inst = new Cube({
      uuid: c.uuid,
      name: c.name,
      from: attachVecHelpers([...c.from]),
      to: attachVecHelpers([...c.to]),
      origin: attachVecHelpers([...c.origin]),
      rotation: attachVecHelpers([...c.rotation]),
      uv_offset: [...c.uv_offset],
      inflate: c.inflate,
      mirror_uv: c.mirror_uv,
      visibility: c.visibility,
      export: c.export,
      box_uv: c.box_uv,
      autouv: c.autouv,
      cpm_glow: c.cpm_glow,
      cpm_recolor: c.cpm_recolor === -1 ? undefined : c.cpm_recolor,
      cpm_extrude: c.cpm_extrude,
      cpm_data: c.cpm_data,
      parent: c.parent === 'root' ? 'root' : groupInstanceMap.get(c.parent),
      faces: c.faces,
    });
    return inst;
  });

  // Liga parent e children dos grupos
  for (const g of allGroups) {
    const inst = groupInstanceMap.get(g);
    inst.parent = g.parent === 'root' ? 'root' : groupInstanceMap.get(g.parent);
    inst.children = g.children.map((ch) => (ch.isGroup ? groupInstanceMap.get(ch) : cubeInstances[cubes.indexOf(ch)])).filter(Boolean);
  }

  const bbTextures = texturesMeta.map((t) => new Texture({
    uuid: t.uuid,
    name: t.name,
    uv_width: t.uv_width,
    uv_height: t.uv_height,
    source: t.source,
  }));

  function catmullRom1D(t, p0, p1, p2, p3) {
    const v0 = (p2 - p0) * 0.5;
    const v1 = (p3 - p1) * 0.5;
    const t2 = t * t;
    const t3 = t * t2;
    return (2 * p1 - 2 * p2 + v0 + v1) * t3 + (-3 * p1 + 3 * p2 - 2 * v0 - v1) * t2 + v0 * t + p1;
  }
  function splineGetPointY(vectors, t) {
    const n = vectors.length;
    if (n === 0) return 0;
    if (n === 1) return vectors[0].y;
    const p = (n - 1) * t;
    let intPoint = Math.floor(p);
    let weight = p - intPoint;
    if (weight === 0 && intPoint === n - 1) { intPoint = n - 2; weight = 1; }
    const p0 = vectors[intPoint === 0 ? intPoint : intPoint - 1];
    const p1 = vectors[intPoint];
    const p2 = vectors[intPoint > n - 2 ? n - 1 : intPoint + 1];
    const p3 = vectors[intPoint > n - 3 ? n - 1 : intPoint + 2];
    return catmullRom1D(weight, p0.y, p1.y, p2.y, p3.y);
  }
  function cubicBezier1D(t, p0, p1, p2, p3) {
    const inv = 1 - t;
    return inv * inv * inv * p0 + 3 * inv * inv * t * p1 + 3 * inv * t * t * p2 + t * t * t * p3;
  }
  function clamp(v, min, max) { return Math.min(Math.max(v, min), max); }

  class KeyframeDataPoint {
    constructor(d) { Object.assign(this, d); }
  }
  class Keyframe {
    constructor(kfData, animObj) {
      Object.assign(this, kfData);
      this.data_points = (kfData.data_points || []).map((dp) => new KeyframeDataPoint(dp));
      this._animObj = animObj;
    }
    calc(axis, dpIndex = 0) {
      const idx = Math.min(Math.max(dpIndex, 0), this.data_points.length - 1);
      const dp = this.data_points[idx];
      const raw = dp ? dp[axis] : undefined;
      if (raw === undefined || raw === null || raw === '') return this.channel === 'scale' ? 1 : 0;
      return evalMolang(raw, { animTime: this._animObj._ftime ?? 0, lastValue: 0 });
    }
    getLerp(after, axis, alpha) {
      const thisDp = (this.data_points.length > 1 && this.time < after.time) ? 1 : 0;
      const otherDp = (after.data_points.length > 1 && this.time > after.time) ? 1 : 0;
      const c = this.calc(axis, thisDp);
      return c + (after.calc(axis, otherDp) - c) * alpha;
    }
    getCatmullromLerp(beforePlus, before, after, afterPlus, axis, alpha) {
      const vectors = [];
      if (beforePlus && before.data_points.length === 1) vectors.push({ x: beforePlus.time, y: beforePlus.calc(axis, 1) });
      if (before) vectors.push({ x: before.time, y: before.calc(axis, 1) });
      if (after) vectors.push({ x: after.time, y: after.calc(axis, 0) });
      if (afterPlus && after.data_points.length === 1) vectors.push({ x: afterPlus.time, y: afterPlus.calc(axis, 0) });
      const t = (alpha + (beforePlus ? 1 : 0)) / (vectors.length - 1);
      return splineGetPointY(vectors, t);
    }
    getBezierLerp(before, after, axis, alpha) {
      const ai = { x: 0, y: 1, z: 2 }[axis];
      const getHandle = (kf, vec) => (kf.interpolation === 'bezier' && Array.isArray(vec) ? (Number(vec[ai]) || 0) : 0);
      const vb = before.calc(axis, 1);
      const va = after.calc(axis, 0);
      const gap = after.time - before.time;
      const thb = clamp(getHandle(before, before.bezier_right_time), 0, gap);
      const tha = clamp(getHandle(after, after.bezier_left_time), -gap, 0);
      const pts = [];
      for (let i = 0; i <= 200; i++) {
        const t = i / 200;
        pts.push({
          x: cubicBezier1D(t, before.time, before.time + thb, after.time + tha, after.time),
          y: cubicBezier1D(t, vb, vb + getHandle(before, before.bezier_right_value), va + getHandle(after, after.bezier_left_value), va),
        });
      }
      const targetTime = before.time + gap * alpha;
      let closest = null, best = Infinity;
      for (const p of pts) { const d = Math.abs(p.x - targetTime); if (d < best) { best = d; closest = p; } }
      let second = null; best = Infinity;
      for (const p of pts) { if (p === closest) continue; const d = Math.abs(p.x - targetTime); if (d < best) { best = d; second = p; } }
      const lerpT = clamp((targetTime - closest.x) / (second.x - closest.x || 1), 0, 1);
      return closest.y + (second.y - closest.y) * lerpT;
    }
  }

  const bbAnimations = parsedAnims.map((pa) => {
    const animObj = new Animation();
    Object.assign(animObj, {
      name: pa.name,
      uuid: pa.uuid,
      loop: pa.loop,
      length: pa.length,
      snapping: pa.snapping,
      cpm_type: pa.cpm_type,
      cpm_additive: pa.cpm_additive,
      cpm_layerCtrl: pa.cpm_layerCtrl,
      cpm_commandCtrl: pa.cpm_commandCtrl,
      cpm_priority: pa.cpm_priority,
      cpm_order: pa.cpm_order,
      cpm_isProperty: pa.cpm_isProperty,
      cpm_group: pa.cpm_group,
      cpm_layerDefault: pa.cpm_layerDefault,
      animators: {},
      _ftime: 0,
    });
    for (const [uuid, ba] of pa.animators.entries()) {
      const baInst = new BoneAnimator();
      Object.assign(baInst, {
        uuid,
        animation: animObj,
        rotation_global: ba.rotation_global,
        position: ba.position.map((k) => new Keyframe(k, animObj)),
        rotation: ba.rotation.map((k) => new Keyframe(k, animObj)),
        scale: ba.scale.map((k) => new Keyframe(k, animObj)),
        cpm_visibility: ba.cpm_visibility.map((k) => new Keyframe(k, animObj)),
        cpm_color: ba.cpm_color.map((k) => new Keyframe(k, animObj)),
      });
      animObj.animators[uuid] = baInst;
    }
    return animObj;
  });

  // Nota: BlockbenchExport chama Animation.interpolate(..., ftime) sem atualizar anim._ftime;
  // para Molang query.anim_time precisamos de um proxy se o teste usar anim_time, ou deixar 0 se estático.
  // Para fidelidade, mantemos o que o Keyframe.calc do Blockbench faz com Timeline.time/anim.time!

  const sandbox = {
    console: silentConsole,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    Promise,
    Uint8Array,
    Uint16Array,
    Uint32Array,
    Int32Array,
    Float32Array,
    Float64Array,
    ArrayBuffer,
    DataView,
    TextDecoder,
    TextEncoder,
    Math,
    Date,
    RegExp,
    JSON,
    Error,
    TypeError,
    RangeError,
    Map,
    Set,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Blob: FakeBlob,
    FileReader: FakeFileReader,
    JSZip: FakeJSZip,
    Response: FakeResponse,
    Image: class Image {},
    CanvasRenderingContext2D: FakeCanvasRenderingContext2D,
    HTMLCanvasElement: FakeHTMLCanvasElement,
    atob: (b) => Buffer.from(b, 'base64').toString('binary'),
    btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
    localStorage: new FakeStorage(),
    sessionStorage: new FakeStorage(),
    Window: FakeWindow,
    Storage: FakeStorage,
    navigator: { userAgent: 'NodeTest', language: 'en-US' },
    location: { protocol: 'https:', href: 'https://localhost/' },
    isApp: false,
    WebGLRenderingContext: {
      ARRAY_BUFFER: 34962, BLEND: 3042, COLOR_BUFFER_BIT: 16384, COMPILE_STATUS: 35713,
      DEPTH_BUFFER_BIT: 256, DEPTH_TEST: 2929, DYNAMIC_DRAW: 35048, ELEMENT_ARRAY_BUFFER: 34963,
      FLOAT: 5126, FRAGMENT_SHADER: 35632, LEQUAL: 515, LINES: 1, NEAREST: 9728,
      ONE: 1, ONE_MINUS_SRC_ALPHA: 771, REPEAT: 10497, RGBA: 6408, SCISSOR_TEST: 3089,
      SRC_ALPHA: 770, STATIC_DRAW: 35044, TEXTURE0: 33984, TEXTURE_2D: 3553,
      TEXTURE_MAG_FILTER: 10240, TEXTURE_MIN_FILTER: 10241, TEXTURE_WRAP_S: 10242,
      TEXTURE_WRAP_T: 10243, TRIANGLES: 4, UNSIGNED_BYTE: 5121, UNSIGNED_SHORT: 5123,
      VERTEX_SHADER: 35633, ZERO: 0,
    },
    Language: { data: {} },
    tl: (k) => k,
    Formats: { delete: () => {} },
    Format: null,
    BarItems: {},
    BarMenu: class BarMenu { constructor() {} },
    Toolbars: { animations: { children: [], add: () => {} } },
    MenuBar: { addAction: () => {}, menus: { delete: () => {} } },
    Interface: { updateInterface: () => {} },
    updateInterface: () => {},
    Modes: {},
    Timeline: { selected: [], time: 0 },
    Outliner: { selected: [] },
    Canvas: { updateVisibility: () => {}, updateAllBones: () => {} },
    Undo: { initEdit: () => {}, finishEdit: () => {} },
    TextureGenerator: {},
    ModelProject: { all: [] },
    Codecs: { project: { on: () => {}, removeListener: () => {} } },
    Plugin: { register: (id, pr) => { registeredPlugin = pr; } },
    Plugins: { all: [] },
    Blockbench: {
      version: '5.2.4',
      on: () => {},
      removeListener: () => {},
      hasFlag: () => false,
      export: (pr, cb) => {
        if (exportPromiseResolve) exportPromiseResolve(pr.content);
        if (cb) cb('out.cpmproject');
      },
      writeFile: () => {},
    },
    Codec: class Codec {
      constructor(id, pr) { this.id = id; Object.assign(this, pr); registeredCodec = this; }
      dispatchEvent() {}
      fileName() { return 'test'; }
      startPath() { return ''; }
      afterDownload() {}
      afterSave() {}
      on() {}
    },
    ModelFormat: class ModelFormat {
      constructor(pr) { Object.assign(this, pr); }
    },
    Property: class Property {
      constructor() { this.condition = {}; }
      delete() {}
    },
    Action: class Action { constructor() {} delete() {} },
    Toggle: class Toggle { constructor() {} delete() {} updateEnabledState() {} },
    Dialog: class Dialog {
      constructor(pr) { this.pr = pr; }
      show() {
        if (this.pr.id === 'cpm_error') {
          const msg = this.pr.component?._dataConst?.error || this.pr.component?.template || 'cpm_error';
          throw new Error('CPM Plugin Error Dialog: ' + msg);
        }
        // Confirma avisos para prosseguir com a exportação; em diálogos informativos (só onCancel), fecha continuando
        const onConfirm = this.onConfirm || this.pr.onConfirm;
        const onCancel = this.onCancel || this.pr.onCancel;
        if (onConfirm) onConfirm();
        else if (onCancel) onCancel();
      }
      hide() {}
      static link() {}
    },
    Vue: { component: () => {} },
    jQuery: () => ({ spectrum: () => {}, find: () => ({ length: 0 }) }),
    $: () => ({ spectrum: () => {}, find: () => ({ length: 0 }) }),
    THREE: { Color: class {} },
    Locator: class Locator {},
    Face: class Face {},
    Group,
    Cube,
    Texture,
    Animation,
    GeneralAnimator,
    BoneAnimator,
    Keyframe,
    KeyframeDataPoint,
    OutlinerNode,
    OutlinerElement,
    NodePreviewController: class NodePreviewController {},
    Project: {
      name: model.name || 'test',
      geometry_name: model.geometry_name || '',
      texture_width: model.resolution?.width || 64,
      texture_height: model.resolution?.height || 64,
      box_uv: model.meta.box_uv !== undefined ? model.meta.box_uv : true,
      animations: bbAnimations,
      selected_groups: [],
      cpm_data: model.cpm_data,
      cpm_hideHeadIfSkull: model.cpm_hideHeadIfSkull !== undefined ? model.cpm_hideHeadIfSkull : true,
      cpm_removeBedOffset: model.cpm_removeBedOffset !== undefined ? model.cpm_removeBedOffset : false,
      cpm_invisGlow: model.cpm_invisGlow !== undefined ? model.cpm_invisGlow : false,
    },
    getAllGroups: () => bbGroups,
    fetch: async (url) => {
      if (url.startsWith('data:')) {
        const b64 = url.slice(url.indexOf(',') + 1);
        return new FakeResponse(Buffer.from(b64, 'base64'));
      }
      return new FakeResponse(Buffer.from('{}'));
    },
    createImageBitmap: async (blob) => decodePngPixels(blob._buf),
    document: {
      createElement: (tag) => {
        if (tag === 'canvas') {
          let w = 1, h = 1, lastImg = null;
          const el = new FakeHTMLCanvasElement();
          const ctx = new FakeCanvasRenderingContext2D();
          ctx.globalCompositeOperation = 'copy';
          ctx.drawImage = (img) => { lastImg = img; };
          ctx.getImageData = () => ({ data: { buffer: lastImg ? lastImg.data.buffer : new ArrayBuffer(w * h * 4) } });
          Object.defineProperty(el, 'width', { get: () => w, set: (v) => { w = v; } });
          Object.defineProperty(el, 'height', { get: () => h, set: (v) => { h = v; } });
          el.getContext = () => ctx;
          return el;
        }
        return { style: {}, addEventListener: () => {} };
      },
    },
  };

  Animation.prototype.menu = { structure: [] };
  BoneAnimator.prototype.channels = new Map();
  Cube.all = cubeInstances;
  Cube.preview_controller = { on: () => {}, removeListener: () => {} };
  Group.all = bbGroups;
  Texture.all = bbTextures;
  Animation.all = bbAnimations;
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;

  const code = fs.readFileSync(cpmPluginPath, 'utf8');
  const prevHandler = process.listeners('unhandledRejection');
  process.removeAllListeners('unhandledRejection');
  process.on('unhandledRejection', () => {});

  vm.createContext(sandbox);
  vm.runInContext('Array.prototype.forEachReverse = function(cb) { for (let i = this.length - 1; i >= 0; i--) cb(this[i], i, this); };', sandbox);
  vm.runInContext(code, sandbox);

  // Aguarda preload assíncrono do plugin
  for (let i = 0; i < 40 && !registeredPlugin; i++) {
    await new Promise((r) => setTimeout(r, 25));
  }
  if (!registeredPlugin) {
    throw new Error('Plugin oficial não registrou a tempo.');
  }
  registeredPlugin.onload();
  sandbox.Format = registeredCodec.format;
  sandbox.Project.format = registeredCodec.format;

  const blobPromise = new Promise((resolve, reject) => {
    exportPromiseResolve = resolve;
    setTimeout(() => reject(new Error('Timeout na exportação pelo plugin oficial.')), 5000);
  });
  registeredCodec.export();
  const blob = await blobPromise;

  process.removeAllListeners('unhandledRejection');
  for (const h of prevHandler) process.on('unhandledRejection', h);

  const ab = await blob.arrayBuffer();
  return readZipEntries(Buffer.from(ab));
}

module.exports = {
  exportWithOfficialPlugin,
};
