'use strict';

/**
 * Camada mínima (shim) das APIs do Blockbench usadas por BlockbenchExport / ProjectConvert.
 * Reproduz fielmente o comportamento de:
 * - js/formats/bbmodel.js (processCompatibility)
 * - js/outliner/outliner.js (Outliner.loadJSON)
 * - js/outliner/types/group.js (Group, getAllGroups)
 * - js/outliner/types/cube.js (Cube, CubeFace)
 * - js/animations/animation.js & js/animations/keyframe.js & Animation.java (interpolação)
 * - js/util/version_util.ts (VersionUtil.compare)
 */

const { invertMolang, evalMolang } = require('./molang');
const { ANIMATION_TYPES, VANILLA_POSES } = require('./cpm_constants');

function compareVersions(versionA, operator, versionB) {
  const parse = (vs) => {
    const m = String(vs || '0.0').match(/^([\d.]+)(?:-beta\.([\d.]+))?$/);
    if (!m) return { version: [0], beta: null };
    return {
      version: m[1].split('.').map((n) => parseInt(n, 10) || 0),
      beta: m[2] ? m[2].split('.').map((n) => parseInt(n, 10) || 0) : null,
    };
  };
  let result = 0;
  if (versionA !== versionB) {
    const a = parse(versionA);
    const b = parse(versionB);
    const maxLen = Math.max(a.version.length, b.version.length);
    for (let i = 0; i < maxLen; i++) {
      const av = a.version[i] ?? 0;
      const bv = b.version[i] ?? 0;
      if (av > bv) { result = 1; break; }
      if (av < bv) { result = -1; break; }
    }
    if (result === 0) {
      if (a.beta && !b.beta) result = -1;
      else if (!a.beta && b.beta) result = 1;
      else if (a.beta && b.beta) {
        result = compareVersions(a.beta.join('.'), undefined, b.beta.join('.'));
      }
    }
  }
  switch (operator) {
    case '==': return result === 0;
    case '<=': return result <= 0;
    case '>=': return result >= 0;
    case '<': return result === -1;
    case '>': return result === 1;
    case undefined: return result;
    default: throw new Error(`Operador inválido: ${operator}`);
  }
}

function makeVec3(arr) {
  if (!Array.isArray(arr)) return [0, 0, 0];
  return [Number(arr[0]) || 0, Number(arr[1]) || 0, Number(arr[2]) || 0];
}

function vec3Equal(a, b) {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
}

function vec3AllEqual(a, val) {
  return a[0] === val && a[1] === val && a[2] === val;
}

function vec3HasMoreThan(a, count) {
  let n = 0;
  if (a[0] !== 0) n++;
  if (a[1] !== 0) n++;
  if (a[2] !== 0) n++;
  return n > count;
}

function makeVec2(arr) {
  if (!Array.isArray(arr)) return [0, 0];
  return [Number(arr[0]) || 0, Number(arr[1]) || 0];
}

class BBGroup {
  constructor(data = {}) {
    this.isGroup = true;
    this.uuid = data.uuid || '';
    this.name = data.name !== undefined ? String(data.name) : 'bone';
    this.origin = makeVec3(data.origin);
    this.rotation = makeVec3(data.rotation);
    this.parent = 'root';
    this.children = [];
    this.isOpen = Boolean(data.isOpen);
    this.export = data.export !== undefined ? Boolean(data.export) : true;
    this.visibility = data.visibility !== undefined ? Boolean(data.visibility) : true;
    this.is_rotation_subgroup = Boolean(data.is_rotation_subgroup);
    this.is_catch_bone = Boolean(data.is_catch_bone);
    // Propriedades CPM (CPMCodec.java)
    this.cpm_hidden = Boolean(data.cpm_hidden);
    this.cpm_dva = Boolean(data.cpm_dva);
    this.cpm_copy_transform = data.cpm_copy_transform !== undefined ? data.cpm_copy_transform : undefined;
    this.cpm_data = data.cpm_data !== undefined ? data.cpm_data : undefined;
  }

  extend(data) {
    if (!data || typeof data !== 'object') return this;
    if (typeof data.name === 'string') this.name = data.name;
    if (Array.isArray(data.origin)) this.origin = makeVec3(data.origin);
    if (Array.isArray(data.rotation)) this.rotation = makeVec3(data.rotation);
    if (typeof data.export === 'boolean') this.export = data.export;
    if (typeof data.visibility === 'boolean') this.visibility = data.visibility;
    if (typeof data.isOpen === 'boolean') this.isOpen = data.isOpen;
    if (typeof data.cpm_hidden === 'boolean') this.cpm_hidden = data.cpm_hidden;
    if (typeof data.cpm_dva === 'boolean') this.cpm_dva = data.cpm_dva;
    if (data.cpm_copy_transform !== undefined) this.cpm_copy_transform = data.cpm_copy_transform;
    if (data.cpm_data !== undefined) this.cpm_data = data.cpm_data;
    return this;
  }

  createUniqueName(allGroups) {
    const base = this.name.replace(/\d+$/, '');
    const exists = (n) => allGroups.some((g) => g !== this && g.name === n);
    if (!exists(this.name)) return this.name;
    for (let i = 2; i < 8000; i++) {
      if (!exists(base + i)) {
        this.name = base + i;
        return this.name;
      }
    }
    return this.name;
  }
}

class BBCube {
  constructor(data = {}, defaultBoxUv = false, textures = []) {
    this.isCube = true;
    this.uuid = data.uuid || '';
    this.name = data.name !== undefined ? String(data.name) : 'cube';
    this.from = makeVec3(data.from);
    this.to = makeVec3(data.to);
    if (Array.isArray(data.size)) {
      if (typeof data.size[0] === 'number' && !Number.isNaN(data.size[0])) this.to[0] = this.from[0] + data.size[0];
      if (typeof data.size[1] === 'number' && !Number.isNaN(data.size[1])) this.to[1] = this.from[1] + data.size[1];
      if (typeof data.size[2] === 'number' && !Number.isNaN(data.size[2])) this.to[2] = this.from[2] + data.size[2];
    }
    this.origin = makeVec3(data.origin);
    this.rotation = makeVec3(data.rotation || data.rotated);
    this.uv_offset = makeVec2(data.uv_offset);
    this.inflate = typeof data.inflate === 'number' ? data.inflate : 0;
    this.mirror_uv = Boolean(data.mirror_uv);
    this.visibility = data.visibility !== undefined ? Boolean(data.visibility) : true;
    this.export = data.export !== undefined ? Boolean(data.export) : true;
    this.box_uv = data.box_uv !== undefined ? Boolean(data.box_uv) : Boolean(defaultBoxUv);
    this.autouv = typeof data.autouv === 'number' ? data.autouv : 0;
    this.parent = 'root';

    // Propriedades CPM (CPMCodec.java)
    this.cpm_glow = Boolean(data.cpm_glow);
    this.cpm_recolor = data.cpm_recolor !== undefined && data.cpm_recolor !== null ? Number(data.cpm_recolor) : -1;
    this.cpm_extrude = Boolean(data.cpm_extrude);
    this.cpm_data = data.cpm_data !== undefined ? data.cpm_data : undefined;

    this.faces = {};
    const faceDirs = ['north', 'east', 'south', 'west', 'up', 'down'];
    const rawFaces = data.faces || {};
    for (const dir of faceDirs) {
      const rf = rawFaces[dir];
      let texUuid = false;
      if (rf && rf.texture !== null && rf.texture !== undefined && rf.texture !== false) {
        if (typeof rf.texture === 'number' && textures[rf.texture]) {
          texUuid = textures[rf.texture].uuid;
        } else if (typeof rf.texture === 'string') {
          const byId = textures.find((t) => t.uuid === rf.texture || t.id === rf.texture);
          texUuid = byId ? byId.uuid : rf.texture;
        }
      }
      this.faces[dir] = {
        uv: rf && Array.isArray(rf.uv) ? [Number(rf.uv[0]) || 0, Number(rf.uv[1]) || 0, Number(rf.uv[2]) || 0, Number(rf.uv[3]) || 0] : [0, 0, 0, 0],
        rotation: rf && typeof rf.rotation === 'number' ? rf.rotation : 0,
        texture: texUuid,
      };
    }
  }

  isColorCube() {
    if (this.box_uv) {
      for (const dir of Object.keys(this.faces)) {
        if (this.faces[dir].texture) return false;
      }
      return true;
    }
    return false;
  }
}

/**
 * Portado de THREE.SplineCurve / Interpolations.CatmullRom (usado em Keyframe.getCatmullromLerp).
 */
function catmullRom1D(t, p0, p1, p2, p3) {
  const v0 = (p2 - p0) * 0.5;
  const v1 = (p3 - p1) * 0.5;
  const t2 = t * t;
  const t3 = t * t2;
  return (2 * p1 - 2 * p2 + v0 + v1) * t3 + (-3 * p1 + 3 * p2 - 2 * v0 - v1) * t2 + v0 * t + p1;
}

function splineCurveGetPointY(vectors, t) {
  const n = vectors.length;
  if (n === 0) return 0;
  if (n === 1) return vectors[0].y;
  const p = (n - 1) * t;
  let intPoint = Math.floor(p);
  let weight = p - intPoint;
  if (weight === 0 && intPoint === n - 1) {
    intPoint = n - 2;
    weight = 1;
  }
  const p0 = vectors[intPoint === 0 ? intPoint : intPoint - 1];
  const p1 = vectors[intPoint];
  const p2 = vectors[intPoint > n - 2 ? n - 1 : intPoint + 1];
  const p3 = vectors[intPoint > n - 3 ? n - 1 : intPoint + 2];
  return catmullRom1D(weight, p0.y, p1.y, p2.y, p3.y);
}

/**
 * Portado de THREE.CubicBezierCurve + Keyframe.getBezierLerp (keyframe.js linhas 241-286).
 */
function cubicBezier1D(t, p0, p1, p2, p3) {
  const inv = 1 - t;
  return (
    inv * inv * inv * p0 +
    3 * inv * inv * t * p1 +
    3 * inv * t * t * p2 +
    t * t * t * p3
  );
}

function clamp(v, min, max) {
  return Math.min(Math.max(v, min), max);
}

function getLerp(a, b, m) {
  if (b === a) return 0;
  return (m - a) / (b - a);
}

function epsilon(a, b, eps) {
  return Math.abs(b - a) < eps;
}

/**
 * Avalia um canal de keyframe no instante `time` (Animation.java + keyframe.js).
 */
function interpolateChannel(keyframes, channel, time, evalCtx, onUnsupportedMolang) {
  if (!keyframes || keyframes.length === 0) return null;
  let before = null;
  let after = null;
  let result = null;
  const eps = 1 / 1200;

  for (const kf of keyframes) {
    if (kf.time < time) {
      if (!before || kf.time > before.time) before = kf;
    } else {
      if (!after || kf.time < after.time) after = kf;
    }
  }

  const calcAxis = (kf, axis, dpIndex) => {
    const idx = Math.min(Math.max(dpIndex, 0), kf.data_points.length - 1);
    const dp = kf.data_points[idx];
    const raw = dp ? dp[axis] : undefined;
    const defaultVal = channel === 'scale' ? 1 : 0;
    if (raw === undefined || raw === null || raw === '') return defaultVal;
    const lastVal = evalCtx.lastValues[channel]?.[axis] ?? 0;
    const val = evalMolang(
      raw,
      { animTime: evalCtx.animTime, lastValue: lastVal },
      (expr, reason) => onUnsupportedMolang && onUnsupportedMolang(kf, axis, expr, reason)
    );
    if (!evalCtx.lastValues[channel]) evalCtx.lastValues[channel] = { x: 0, y: 0, z: 0 };
    evalCtx.lastValues[channel][axis] = val;
    return val;
  };

  if (before && epsilon(before.time, time, eps)) {
    result = before;
  } else if (after && epsilon(after.time, time, eps)) {
    result = after;
  } else if (before && before.interpolation === 'step') {
    result = before;
  } else if (before && !after) {
    result = before;
  } else if (after && !before) {
    result = after;
  } else if (before && after) {
    const alpha = getLerp(before.time, after.time, time);
    if (
      before.interpolation === 'linear' &&
      (after.interpolation === 'linear' || after.interpolation === 'step')
    ) {
      const bDp = (before.data_points.length > 1 && before.time < after.time) ? 1 : 0;
      const aDp = (after.data_points.length > 1 && before.time > after.time) ? 1 : 0;
      return {
        x: (() => { const c = calcAxis(before, 'x', bDp); return c + (calcAxis(after, 'x', aDp) - c) * alpha; })(),
        y: (() => { const c = calcAxis(before, 'y', bDp); return c + (calcAxis(after, 'y', aDp) - c) * alpha; })(),
        z: (() => { const c = calcAxis(before, 'z', bDp); return c + (calcAxis(after, 'z', aDp) - c) * alpha; })(),
      };
    } else if (before.interpolation === 'catmullrom' || after.interpolation === 'catmullrom') {
      const sorted = keyframes.slice().sort((k1, k2) => k1.time - k2.time);
      const beforeIdx = sorted.indexOf(before);
      const beforePlus = sorted[beforeIdx - 1];
      const afterPlus = sorted[beforeIdx + 2];
      const evalCatmull = (axis) => {
        const vectors = [];
        if (beforePlus && before.data_points.length === 1) {
          vectors.push({ x: beforePlus.time, y: calcAxis(beforePlus, axis, 1) });
        }
        if (before) vectors.push({ x: before.time, y: calcAxis(before, axis, 1) });
        if (after) vectors.push({ x: after.time, y: calcAxis(after, axis, 0) });
        if (afterPlus && after.data_points.length === 1) {
          vectors.push({ x: afterPlus.time, y: calcAxis(afterPlus, axis, 0) });
        }
        const t = (alpha + (beforePlus ? 1 : 0)) / (vectors.length - 1);
        return splineCurveGetPointY(vectors, t);
      };
      return {
        x: evalCatmull('x'),
        y: evalCatmull('y'),
        z: evalCatmull('z'),
      };
    } else if (before.interpolation === 'bezier' || after.interpolation === 'bezier') {
      const axisIdx = { x: 0, y: 1, z: 2 };
      const getHandle = (kf, vec, idx) => (kf.interpolation === 'bezier' && Array.isArray(vec) ? (Number(vec[idx]) || 0) : 0);
      const evalBezier = (axis) => {
        const ai = axisIdx[axis];
        const valBefore = calcAxis(before, axis, 1);
        const valAfter = calcAxis(after, axis, 0);
        const timeGap = after.time - before.time;
        const tHandleBefore = clamp(getHandle(before, before.bezier_right_time, ai), 0, timeGap);
        const tHandleAfter = clamp(getHandle(after, after.bezier_left_time, ai), -timeGap, 0);

        const p0x = before.time;
        const p0y = valBefore;
        const p1x = before.time + tHandleBefore;
        const p1y = valBefore + getHandle(before, before.bezier_right_value, ai);
        const p2x = after.time + tHandleAfter;
        const p2y = valAfter + getHandle(after, after.bezier_left_value, ai);
        const p3x = after.time;
        const p3y = valAfter;

        const targetTime = before.time + (after.time - before.time) * alpha;
        // 200 divisões -> 201 pontos exatamente como THREE.CubicBezierCurve.getPoints(200)
        const points = new Array(201);
        for (let i = 0; i <= 200; i++) {
          const t = i / 200;
          points[i] = {
            x: cubicBezier1D(t, p0x, p1x, p2x, p3x),
            y: cubicBezier1D(t, p0y, p1y, p2y, p3y),
          };
        }
        let closest = null;
        let closestDiff = Infinity;
        for (const pt of points) {
          const diff = Math.abs(pt.x - targetTime);
          if (diff < closestDiff) {
            closestDiff = diff;
            closest = pt;
          }
        }
        let secondClosest = null;
        closestDiff = Infinity;
        for (const pt of points) {
          if (pt === closest) continue;
          const diff = Math.abs(pt.x - targetTime);
          if (diff < closestDiff) {
            closestDiff = diff;
            secondClosest = pt;
          }
        }
        const tLerp = clamp(getLerp(closest.x, secondClosest.x, targetTime), 0, 1);
        return closest.y + (secondClosest.y - closest.y) * tLerp;
      };
      return {
        x: evalBezier('x'),
        y: evalBezier('y'),
        z: evalBezier('z'),
      };
    }
  }

  if (result) {
    const dpIndex = (result.time > time || epsilon(result.time, time, eps)) ? 0 : result.data_points.length - 1;
    return {
      x: calcAxis(result, 'x', dpIndex),
      y: calcAxis(result, 'y', dpIndex),
      z: calcAxis(result, 'z', dpIndex),
    };
  }
  return null;
}

/**
 * Animation.interpolateVisible (Animation.java)
 */
function interpolateVisible(anim, time, def) {
  if (!anim || !anim.cpm_visibility || anim.cpm_visibility.length === 0) return def;
  let before = null;
  for (const kf of anim.cpm_visibility) {
    if (kf.time < time) {
      if (!before || kf.time > before.time) before = kf;
    }
  }
  if (!before) return def;
  const dp = before.data_points[0];
  if (!dp) return def;
  if (typeof dp.cpm_visible === 'string') return dp.cpm_visible === 'true';
  if (dp.cpm_visible === undefined) return true;
  return Boolean(dp.cpm_visible);
}

/**
 * Animation.parseType (Animation.java)
 */
function parseAnimationType(typeIn) {
  if (typeof typeIn !== 'string') return null;
  const upper = typeIn.toUpperCase();
  if (ANIMATION_TYPES[upper]) {
    return { type: upper, pose: 'global' };
  }
  const lower = typeIn.toLowerCase();
  const pose = VANILLA_POSES.includes(lower) ? lower : 'global';
  return { type: 'POSE', pose };
}

/**
 * Pré-processamento compatível com js/formats/bbmodel.js (processCompatibility).
 */
function applyBbmodelCompatibility(model) {
  const formatVersion = String(model.meta.format_version || model.meta.format || '0.0');
  if (!model.meta.model_format) {
    model.meta.model_format = model.meta.bone_rig ? 'bedrock_old' : 'java_block';
  }
  if (model.cubes && !model.elements) {
    model.elements = model.cubes;
  }
  if (model.geometry_name) {
    model.model_identifier = model.geometry_name;
  }

  // Pré-4.5: shade === false -> mirror_uv = true
  if (model.elements && model.meta.box_uv && compareVersions(formatVersion, '<', '4.5')) {
    for (const el of model.elements) {
      if (el && el.shade === false) el.mirror_uv = true;
    }
  }

  // Pré-3.2: inversão de rotação Z em grupos inline
  if (Array.isArray(model.outliner) && compareVersions(formatVersion, '<', '3.2')) {
    const iterate = (list) => {
      for (const child of list) {
        if (child && typeof child === 'object') {
          if (Array.isArray(child.children)) iterate(child.children);
          if (Array.isArray(child.rotation)) child.rotation[2] *= -1;
        }
      }
    };
    iterate(model.outliner);
  }

  // Pré-5.0: keyframes de position.x e rotation.x/y eram invertidos no .bbmodel
  if (Array.isArray(model.animations) && compareVersions(formatVersion, '<', '5.0')) {
    for (const anim of model.animations) {
      if (!anim || !anim.animators) continue;
      for (const uuid of Object.keys(anim.animators)) {
        const animator = anim.animators[uuid];
        for (const kf of (animator.keyframes || [])) {
          for (const dp of (kf.data_points || [])) {
            if ((kf.channel === 'position' || kf.channel === 'rotation') && dp.x !== undefined && dp.x !== null && dp.x !== '') {
              dp.x = invertMolang(dp.x);
            }
            if (kf.channel === 'rotation' && dp.y !== undefined && dp.y !== null && dp.y !== '') {
              dp.y = invertMolang(dp.y);
            }
          }
          if (kf.interpolation === 'bezier' && Array.isArray(kf.bezier_left_value) && Array.isArray(kf.bezier_right_value)) {
            if (kf.channel === 'position' || kf.channel === 'rotation') {
              kf.bezier_left_value[0] *= -1;
              kf.bezier_right_value[0] *= -1;
            }
            if (kf.channel === 'rotation') {
              kf.bezier_left_value[1] *= -1;
              kf.bezier_right_value[1] *= -1;
            }
          }
        }
      }
    }
  }

  return formatVersion;
}

module.exports = {
  compareVersions,
  makeVec3,
  vec3Equal,
  vec3AllEqual,
  vec3HasMoreThan,
  makeVec2,
  BBGroup,
  BBCube,
  interpolateChannel,
  interpolateVisible,
  parseAnimationType,
  applyBbmodelCompatibility,
};
