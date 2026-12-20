'use strict';

const crypto = require('crypto');
const {
  DIRECTIONS,
  TEXTURE_SHEET_TYPES,
  ITEM_SLOTS,
  SCALING_OPTIONS,
  ANIMATION_TYPES,
  VANILLA_POSES,
  VANILLA_POSES_WITH_STATE_GETTER,
  PLAYER_SKIN_LAYERS,
  COPY_PROTECTION_VALUES,
  getBlockbenchFaceKey,
  cpmCeil,
  roundHalfUp,
  limitVec,
  getPartOverrides,
  resolveVanillaModelPart,
} = require('./cpm_constants');
const {
  BBGroup,
  vec3Equal,
  vec3AllEqual,
  vec3HasMoreThan,
  interpolateChannel,
  interpolateVisible,
  parseAnimationType,
} = require('./bb_shim');

function vec3(x = 0, y = 0, z = 0) {
  return { x: Number(x) || 0, y: Number(y) || 0, z: Number(z) || 0 };
}

function subVec3(a, b) {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

function addVec3(a, b) {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

function cloneVec3(v) {
  return { x: v.x, y: v.y, z: v.z };
}

function fixDecimalsVec3(v, dp) {
  if (!v) return null;
  return {
    x: roundHalfUp(v.x, dp),
    y: roundHalfUp(v.y, dp),
    z: roundHalfUp(v.z, dp),
  };
}

function fixDecimalsElem(me) {
  me.size = fixDecimalsVec3(me.size, 1);
  me.pos = fixDecimalsVec3(me.pos, 2);
  me.rotation = fixDecimalsVec3(me.rotation, 1);
  me.offset = fixDecimalsVec3(me.offset, 2);
}

function isDecimal(v) {
  return Math.abs(v - Math.floor(v)) > 0.01;
}

function intToRot(r) {
  const norm = ((r % 360) + 360) % 360;
  switch (norm) {
    case 0: return '0';
    case 90: return '90';
    case 180: return '180';
    case 270: return '270';
    default: throw new Error(`Rotação de face UV inválida: ${r} (esperado 0, 90, 180 ou 270).`);
  }
}

function parseJsonSafe(str, label, warnings) {
  if (typeof str !== 'string' || !str.trim()) return null;
  try {
    return JSON.parse(str);
  } catch (err) {
    warnings.push(`JSON inválido em ${label}: ${err.message}`);
    return null;
  }
}

function createModelElement(opts = {}) {
  return {
    type: opts.type || 'NORMAL', // 'ROOT_PART' | 'NORMAL'
    partKind: opts.partKind || null, // 'player' | 'root'
    partName: opts.partName || null,
    texSheet: opts.texSheet || 'SKIN',
    copyFrom: opts.copyFrom || null,
    name: opts.name !== undefined ? opts.name : 'Cube',
    parent: opts.parent || null,
    children: [],
    showInEditor: opts.showInEditor !== undefined ? opts.showInEditor : true,
    texture: opts.texture !== undefined ? opts.texture : false,
    textureSize: opts.textureSize !== undefined ? opts.textureSize : 1,
    offset: opts.offset || vec3(),
    pos: opts.pos || vec3(),
    rotation: opts.rotation || vec3(),
    size: opts.size || vec3(1, 1, 1),
    scale: opts.scale || vec3(1, 1, 1),
    meshScale: opts.meshScale || vec3(1, 1, 1),
    u: opts.u || 0,
    v: opts.v || 0,
    rgb: opts.rgb || 0,
    mirror: opts.mirror || false,
    mcScale: opts.mcScale || 0,
    glow: opts.glow || false,
    recolor: opts.recolor || false,
    hidden: opts.hidden || false,
    singleTex: opts.singleTex || false,
    extrude: opts.extrude || false,
    locked: opts.locked || false,
    partNameColor: opts.partNameColor || 0,
    duplicated: opts.duplicated || false,
    disableVanillaAnim: opts.disableVanillaAnim || false,
    storeID: opts.storeID || 0,
    faceUV: null,
    itemRenderer: null,
    copyTransform: null,
  };
}

function getRootElement(me) {
  let cur = me;
  while (cur) {
    if (cur.type === 'ROOT_PART') return cur;
    cur = cur.parent;
  }
  return null;
}

function createAnimFileName(poseType, poseName, displayName) {
  const uuid = crypto.randomUUID();
  const sanitize = (s) => String(s || '').replace(/[^a-zA-Z0-9.-]/g, '');
  if (poseType === 'POSE') {
    return `v_${poseName.toLowerCase()}_${sanitize(displayName)}_${uuid}.json`;
  }
  if (poseType === 'CUSTOM_POSE') {
    return `c_${sanitize(displayName)}_${uuid}.json`;
  }
  return `g_${sanitize(displayName)}_${uuid}.json`;
}

function encodeTypeInName(displayName, type) {
  if (type === 'LAYER') return '$layer$' + displayName;
  if (type === 'VALUE_LAYER') return '$value$' + displayName;
  if (type === 'SETUP') return '$pre$' + displayName;
  if (type === 'FINISH') return '$post$' + displayName;
  return displayName;
}

function loadPartPos(map, key) {
  const p = {
    position: { x: 0, y: 0, z: 0 },
    rotation: { x: 0, y: 0, z: 0 },
    scale: { x: 0, y: 0, z: 0 },
  };
  const sub = map && map[key];
  if (sub && typeof sub === 'object') {
    if (sub.position) p.position = { x: Number(sub.position.x) || 0, y: Number(sub.position.y) || 0, z: Number(sub.position.z) || 0 };
    if (sub.rotation) p.rotation = { x: Number(sub.rotation.x) || 0, y: Number(sub.rotation.y) || 0, z: Number(sub.rotation.z) || 0 };
    if (sub.scale) p.scale = { x: Number(sub.scale.x) || 0, y: Number(sub.scale.y) || 0, z: Number(sub.scale.z) || 0 };
  }
  return p;
}

/**
 * Converte um projeto Blockbench parseado para os arquivos internos do .cpmproject.
 * Reproduz fielmente BlockbenchExport.java, ProjectConvert.java, StoreIDGen.java e ProjectIO.java.
 */
function convertBbmodelToCpm(input) {
  const {
    model,
    allGroups,
    cubes,
    animations,
    sheetByUuid,
    warnings,
    verbose = false,
  } = input;

  const skinType = 'default';
  const editorElements = [];
  const editorAnimations = [];
  const modelTree = new Map();
  const uuidLookup = new Map();
  const postConvert = [];
  const uvMul = new Map();
  const seenMolangWarnings = new Set();

  // Inicializa UVMul por textura detectada (sempre há SKIN padrão como no Editor.loadDefaultPlayerModel)
  const skinMeta = sheetByUuid.get('SKIN');
  uvMul.set('SKIN', {
    baseMul: 1,
    x: 1,
    y: 1,
    elems: [],
    texId: skinMeta ? skinMeta.texId : null,
    size: skinMeta ? { x: skinMeta.uv_width, y: skinMeta.uv_height } : { x: 64, y: 64 },
    edited: Boolean(skinMeta),
    editable: true,
    animatedTexs: [],
  });

  for (const [key, meta] of sheetByUuid.entries()) {
    if (key === 'SKIN') continue;
    uvMul.set(key, {
      baseMul: 1,
      x: 1,
      y: 1,
      elems: [],
      texId: meta.texId,
      size: meta.sheet.editable
        ? { x: meta.uv_width, y: meta.uv_height }
        : { x: meta.sheet.defSize[0], y: meta.sheet.defSize[1] },
      edited: meta.sheet.editable,
      editable: meta.sheet.editable,
      animatedTexs: [],
    });
  }

  // Cria os 6 elementos raiz padrão (PlayerModelParts exceto CUSTOM_PART)
  const vanillaRoots = ['head', 'body', 'left_arm', 'right_arm', 'left_leg', 'right_leg'];
  for (let ord = 0; ord < vanillaRoots.length; ord++) {
    editorElements.push(createModelElement({
      type: 'ROOT_PART',
      partKind: 'player',
      partName: vanillaRoots[ord],
      texSheet: 'SKIN',
      storeID: ord,
      name: '',
      pos: vec3(),
      rotation: vec3(),
      hidden: false,
      showInEditor: true,
    }));
  }

  function getPart(part) {
    for (const e of editorElements) {
      if (e.partName === part.name && !e.duplicated) return e;
    }
    const created = createModelElement({
      type: 'ROOT_PART',
      partKind: part.kind,
      partName: part.name,
      texSheet: part.texSheet,
      copyFrom: part.copyFrom,
      storeID: part.ordinal >= 0 ? part.ordinal : 0,
      name: '',
      pos: vec3(),
      rotation: vec3(),
      hidden: false,
      showInEditor: true,
    });
    editorElements.push(created);
    return created;
  }

  function getPartByName(name) {
    const resolved = resolveVanillaModelPart(name);
    return resolved ? getPart(resolved) : null;
  }

  function addChild(parent, child) {
    parent.children.push(child);
    child.parent = parent;
  }

  function convertUV(elem, cube) {
    const root = getRootElement(elem);
    const tstKey = root ? root.texSheet : 'SKIN';
    const m = uvMul.get(tstKey);
    if (!m) {
      warnings.push(`Textura não configurada para a folha "${tstKey}" (cubo "${cube.name}").`);
      return;
    }

    if (cube.box_uv && !isDecimal(elem.size.x) && !isDecimal(elem.size.y) && !isDecimal(elem.size.z)) {
      m.elems.push({ cubeName: cube.name, face: null, val: cube.uv_offset[0], mode: 0, mul: m, apply: (a) => { elem.u = a; } });
      m.elems.push({ cubeName: cube.name, face: null, val: cube.uv_offset[1], mode: 1, mul: m, apply: (a) => { elem.v = a; } });
      m.elems.push({ cubeName: cube.name, face: null, val: 1, mode: 4, mul: m, apply: (a) => { elem.textureSize = a; } });
      elem.mirror = cube.mirror_uv;
    } else {
      elem.faceUV = {};
      for (const dir of DIRECTIONS) {
        const bbKey = getBlockbenchFaceKey(dir);
        const cf = cube.faces[bbKey];
        if (!cf || (cf.uv[0] === 0 && cf.uv[1] === 0 && cf.uv[2] === 0 && cf.uv[3] === 0)) {
          delete elem.faceUV[dir];
          continue;
        }
        const f = {
          sx: 0,
          sy: 0,
          ex: 0,
          ey: 0,
          rot: (dir === 'up' || dir === 'down') ? intToRot((cf.rotation + 180) % 360) : intToRot(cf.rotation),
          autoUV: Boolean(cube.autouv),
        };
        elem.faceUV[dir] = f;
        m.elems.push({ cubeName: cube.name, face: dir, val: cf.uv[0], mode: 2, mul: m, apply: (a) => { f.sx = a; } });
        m.elems.push({ cubeName: cube.name, face: dir, val: cf.uv[1], mode: 3, mul: m, apply: (a) => { f.sy = a; } });
        m.elems.push({ cubeName: cube.name, face: dir, val: cf.uv[2], mode: 2, mul: m, apply: (a) => { f.ex = a; } });
        m.elems.push({ cubeName: cube.name, face: dir, val: cf.uv[3], mode: 3, mul: m, apply: (a) => { f.ey = a; } });
      }
    }

    if (cube.isColorCube() && cube.cpm_recolor !== -1) {
      elem.texture = false;
    } else {
      let badTexture = false;
      for (const dir of DIRECTIONS) {
        const cf = cube.faces[getBlockbenchFaceKey(dir)];
        if (!cf) continue;
        const isEmpty = cf.uv[0] === 0 && cf.uv[1] === 0 && cf.uv[2] === 0 && cf.uv[3] === 0;
        if (!isEmpty && (!m.texId || m.texId !== cf.texture)) {
          badTexture = true;
          break;
        }
      }
      if (badTexture) {
        warnings.push(`Cubo "${cube.name}" usa textura incompatível ou ausente na folha ${tstKey}.`);
      }
    }
  }

  function convertCube(elem, group, cube) {
    elem.name = cube.name;
    elem.mcScale = cube.inflate;
    elem.size = vec3(
      cube.to[0] - cube.from[0],
      cube.to[1] - cube.from[1],
      cube.to[2] - cube.from[2]
    );
    elem.offset = vec3(
      group.origin[0] - cube.to[0],
      -cube.from[1] - elem.size.y + group.origin[1],
      cube.from[2] - group.origin[2]
    );
    elem.glow = cube.cpm_glow;
    const rc = cube.cpm_recolor;
    elem.recolor = rc !== -1;
    if (rc !== -1) elem.rgb = rc;
    elem.extrude = cube.cpm_extrude;
    convertUV(elem, cube);

    if (cube.cpm_data) {
      const cd = parseJsonSafe(cube.cpm_data, `cube("${cube.name}").cpm_data`, warnings);
      if (cd && cd.extrude !== undefined) {
        elem.extrude = true;
        elem.u = Number(cd.u) || 0;
        elem.v = Number(cd.v) || 0;
        elem.textureSize = Number(cd.ts) || 0;
        elem.faceUV = null;
      }
    }
  }

  function convertGroup(elem, group) {
    if (group.uuid) uuidLookup.set(group.uuid, elem);
    elem.hidden = group.cpm_hidden;
    if (group.cpm_copy_transform) {
      const rawCt = group.cpm_copy_transform;
      postConvert.push(() => {
        const s = parseJsonSafe(rawCt, `group("${group.name}").cpm_copy_transform`, warnings);
        if (s && s.uuid) {
          const target = uuidLookup.get(s.uuid);
          if (target) {
            elem.copyTransform = {
              fromElem: target,
              px: Boolean(s.px),
              py: Boolean(s.py),
              pz: Boolean(s.pz),
              rx: Boolean(s.rx),
              ry: Boolean(s.ry),
              rz: Boolean(s.rz),
              sx: Boolean(s.sx),
              sy: Boolean(s.sy),
              sz: Boolean(s.sz),
              cv: Boolean(s.cv),
              color: Boolean(s.r),
              additive: Boolean(s.additive),
              multiply: s.multiply !== undefined ? Number(s.multiply) : 1,
            };
          }
        }
      });
    }
    if (group.cpm_data) {
      const gd = parseJsonSafe(group.cpm_data, `group("${group.name}").cpm_data`, warnings);
      if (gd && typeof gd.item === 'string') {
        const lower = gd.item.toLowerCase();
        if (ITEM_SLOTS.includes(lower)) {
          elem.itemRenderer = lower;
          elem.size = vec3(0, 0, 0);
          elem.faceUV = null;
        }
      }
    }
  }

  // Etapa 2: cubos soltos na raiz -> body (BlockbenchExport.java linhas 159-185)
  const body = getPartByName('body');
  for (const cube of cubes) {
    if (cube.parent === 'root') {
      const pos = vec3(cube.origin[0], cube.origin[1] + 24, cube.origin[2]);
      const me = createModelElement({
        pos,
        texture: true,
        showInEditor: cube.visibility,
        mirror: cube.mirror_uv,
        rotation: vec3(-cube.rotation[0], -cube.rotation[1], cube.rotation[2]),
        size: vec3(cube.to[0] - cube.from[0], cube.to[1] - cube.from[1], cube.to[2] - cube.from[2]),
        name: cube.name,
      });
      addChild(body, me);
      me.offset = vec3(
        cube.origin[0] - me.size.x - cube.from[0],
        cube.origin[1] - me.size.y - cube.from[1],
        cube.from[2] - cube.origin[2]
      );
      convertUV(me, cube);
      fixDecimalsElem(me);
    }
  }

  // Etapa 3: subgrupos de rotação para cubos rotacionados (BlockbenchExport.java linhas 188-222)
  for (const group of allGroups.slice()) {
    const subgroups = [];
    let groupI = allGroups.indexOf(group);
    for (let idx = group.children.length - 1; idx >= 0; idx--) {
      const child = group.children[idx];
      if (!child.isCube || !child.export) continue;
      if (!vec3AllEqual(child.rotation, 0)) {
        let sub = subgroups.find((s) => {
          if (!vec3Equal(s.rotation, child.rotation)) return false;
          if (vec3HasMoreThan(s.rotation, 1)) {
            return vec3Equal(s.origin, child.origin);
          }
          if (s.rotation[0] === 0 && s.origin[0] !== child.origin[0]) return false;
          if (s.rotation[1] === 0 && s.origin[1] !== child.origin[1]) return false;
          if (s.rotation[2] === 0 && s.origin[2] !== child.origin[2]) return false;
          return true;
        });
        if (!sub) {
          sub = new BBGroup({
            rotation: child.rotation,
            origin: child.origin,
            name: `${child.name}_r1`,
            is_rotation_subgroup: true,
          });
          sub.parent = group;
          sub.createUniqueName(allGroups);
          subgroups.push(sub);
          groupI++;
          allGroups.splice(groupI, 0, sub);
        }
        sub.children.push(child);
      }
    }
  }

  // Etapa 4: grupos raiz (BlockbenchExport.java linhas 226-284)
  for (const group of allGroups) {
    if ((!group.isGroup && !group.is_catch_bone) || !group.export) continue;
    if (group.parent !== 'root') continue;

    let groupName = group.name;
    let part;
    let me;
    if (groupName.endsWith('_dup')) {
      groupName = groupName.slice(0, -4);
      part = resolveVanillaModelPart(groupName);
      if (!part) {
        warnings.push(`Grupo raiz desconhecido ignorado: "${group.name}".`);
        continue;
      }
      me = createModelElement({
        type: 'ROOT_PART',
        partKind: part.kind,
        partName: part.name,
        texSheet: part.texSheet,
        copyFrom: part.copyFrom,
        duplicated: true,
        name: '',
        pos: vec3(),
        rotation: vec3(),
      });
      editorElements.push(me);
    } else {
      part = resolveVanillaModelPart(groupName);
      if (!part) {
        warnings.push(`Grupo raiz desconhecido ignorado: "${group.name}".`);
        continue;
      }
      me = getPart(part);
    }

    me.hidden = true;
    me.disableVanillaAnim = group.cpm_dva;
    if (group.uuid) uuidLookup.set(group.uuid, me);

    let o = vec3(-group.origin[0], -group.origin[1] + 24, group.origin[2]);
    me.rotation = vec3(-group.rotation[0], -group.rotation[1], group.rotation[2]);

    const pv = getPartOverrides(part.name, skinType);
    if (pv) {
      o = subVec3(o, vec3(pv.pos[0], pv.pos[1], pv.pos[2]));
      if (part.copyFrom) {
        const basePart = getPartByName(part.copyFrom);
        me.rotation = subVec3(me.rotation, basePart.rotation);
        o = subVec3(o, basePart.pos);
      } else if (pv.isDirect && pv.rot) {
        me.rotation = subVec3(me.rotation, vec3(pv.rot[0], pv.rot[1], pv.rot[2]));
      }
    }
    me.pos = o;
    fixDecimalsElem(me);

    modelTree.set(group.uuid, { part: me, children: [] });

    for (const child of group.children) {
      if (!child.isCube) continue;
      if (!child.export || (!vec3AllEqual(child.rotation, 0) && !group.is_rotation_subgroup)) continue;
      const e = createModelElement({ texture: true });
      addChild(me, e);
      convertCube(e, group, child);
      fixDecimalsElem(e);
    }
  }

  // Etapa 5: subgrupos não-raiz (BlockbenchExport.java linhas 288-324)
  for (const group of allGroups) {
    if ((!group.isGroup && !group.is_catch_bone) || !group.export) continue;
    if (group.parent === 'root') continue;

    const rot = vec3(-group.rotation[0], -group.rotation[1], group.rotation[2]);
    const o = vec3(
      -(group.origin[0] - group.parent.origin[0]),
      -(group.origin[1] - group.parent.origin[1]),
      group.origin[2] - group.parent.origin[2]
    );
    const ch = modelTree.get(group.parent.uuid);
    const children = [];

    for (const child of group.children) {
      if (!child.isCube) continue;
      if (!child.export || (!vec3AllEqual(child.rotation, 0) && !group.is_rotation_subgroup)) continue;
      children.push({
        group,
        cube: child,
        rotation: cloneVec3(rot),
        pos: cloneVec3(o),
        reGrouped: false,
        part: null,
        children: [],
      });
    }

    if (children.length === 0) {
      children.push({ group, cube: null, rotation: cloneVec3(rot), pos: cloneVec3(o), reGrouped: false, part: null, children: [] });
    } else if (children.length > 1) {
      const parentNode = { group, cube: null, rotation: cloneVec3(rot), pos: cloneVec3(o), reGrouped: false, part: null, children: [] };
      for (const c of children) {
        c.rotation = vec3();
        c.pos = vec3();
        c.reGrouped = true;
        parentNode.children.push(c);
      }
      children.length = 0;
      children.push(parentNode);
    }

    if (!ch) {
      warnings.push(`Subgrupo "${group.name}" ignorado porque o grupo pai "${group.parent.name}" não foi exportado.`);
      continue;
    }
    ch.children.push(children[0]);
    if (group.uuid) modelTree.set(group.uuid, children[0]);
  }

  function finishTree(node) {
    for (const c of node.children) {
      if (!c.part) {
        const part = createModelElement({
          rotation: c.rotation,
          pos: c.pos,
          texture: true,
        });
        addChild(node.part, part);
        if (c.cube) {
          part.showInEditor = c.cube.visibility;
          convertCube(part, c.group, c.cube);
          if (!c.reGrouped) convertGroup(part, c.group);
        } else {
          part.name = c.group.name;
          part.size = vec3(0, 0, 0);
          convertGroup(part, c.group);
        }
        fixDecimalsElem(part);
        c.part = part;
      }
      finishTree(c);
    }
  }

  for (const node of modelTree.values()) {
    if (node.part) finishTree(node);
  }
  for (const fn of postConvert) fn();

  // Etapa 6a: UV Decimal Fixer (BlockbenchExport.java linhas 531-554)
  let decimalFixCount = 0;
  for (const [, m] of uvMul.entries()) {
    if (m.editable) {
      if (m.size.x * 16 < 16384 && m.size.y * 16 < 16384) {
        const needsFix = m.elems.some((op) => {
          if ((op.mode & 4) !== 0) return false;
          const val = op.val * m.baseMul * ((op.mode & 1) !== 0 ? m.y : m.x);
          return (val - Math.round(val)) > 0.05;
        });
        if (needsFix) {
          m.baseMul *= 16;
          m.size.x *= 16;
          m.size.y *= 16;
          decimalFixCount++;
        }
      }
    }
    for (const op of m.elems) {
      if ((op.mode & 4) !== 0) {
        op.apply(m.baseMul);
      } else if ((op.mode & 2) !== 0) {
        op.apply(Math.round(op.val * m.baseMul * ((op.mode & 1) !== 0 ? m.y : m.x)));
      } else {
        op.apply(Math.round(op.val * ((op.mode & 1) !== 0 ? m.y : m.x)));
      }
    }
  }
  if (decimalFixCount > 0 && verbose) {
    warnings.push(`UV Decimal Fixer aplicado em ${decimalFixCount} folha(s) de textura (escala 16x para preservar UVs decimais).`);
  }

  // Etapa 6b: ProjectData (Project.cpm_data)
  const pd = parseJsonSafe(model.cpm_data, 'Project.cpm_data', warnings) || {};
  const scalingOpt = {};
  let renderPos = vec3();
  let renderRot = vec3();
  let renderScl = vec3();
  if (pd.scaling && typeof pd.scaling === 'object') {
    for (const opt of SCALING_OPTIONS) {
      const v = Number(pd.scaling[opt]) || 0;
      if (v !== 0) scalingOpt[opt] = v;
    }
    if (pd.scaling.render_position) renderPos = vec3(pd.scaling.render_position.x, pd.scaling.render_position.y, pd.scaling.render_position.z);
    if (pd.scaling.render_rotation) renderRot = vec3(pd.scaling.render_rotation.x, pd.scaling.render_rotation.y, pd.scaling.render_rotation.z);
    if (pd.scaling.render_scale) renderScl = vec3(pd.scaling.render_scale.x, pd.scaling.render_scale.y, pd.scaling.render_scale.z);
  }
  const leftHandPos = loadPartPos(pd, 'left_hand');
  const rightHandPos = loadPartPos(pd, 'right_hand');
  const modelId = typeof pd.modelId === 'string' ? pd.modelId : null;
  const removeArmorOffset = pd.removeArmorOffset !== undefined ? Boolean(pd.removeArmorOffset) : true;

  if (pd.tex && typeof pd.tex === 'object') {
    for (const tst of TEXTURE_SHEET_TYPES) {
      if (!tst.editable) continue;
      const m = uvMul.get(tst.key);
      if (m && pd.tex[tst.name] && Array.isArray(pd.tex[tst.name].anim)) {
        for (const el of pd.tex[tst.name].anim) {
          m.animatedTexs.push({
            frameTime: Number(el.frameTime) || 0,
            frameCount: Number(el.frameCount) || 0,
            start: { x: Number(el.start?.x) || 0, y: Number(el.start?.y) || 0 },
            size: { x: Number(el.size?.x) || 0, y: Number(el.size?.y) || 0 },
            from: { x: Number(el.from?.x) || 0, y: Number(el.from?.y) || 0 },
            anX: Boolean(el.anX),
            interpolate: Boolean(el.interpolate),
          });
        }
      }
    }
  }

  let description = null;
  if (pd.desc && typeof pd.desc === 'object') {
    const cp = String(pd.desc.copyProt || 'normal').toLowerCase();
    description = {
      name: pd.desc.name || '',
      desc: pd.desc.desc || '',
      cam: {
        zoom: Number(pd.desc.zoom) || 0,
        look: pd.desc.look ? vec3(pd.desc.look.x, pd.desc.look.y, pd.desc.look.z) : vec3(),
        pos: pd.desc.pos ? vec3(pd.desc.pos.x, pd.desc.pos.y, pd.desc.pos.z) : vec3(),
        copyProt: COPY_PROTECTION_VALUES.has(cp) ? cp : 'normal',
      },
    };
  }

  let animEnc = null;
  if (pd.anims && typeof pd.anims === 'object') {
    if (pd.anims.anims && typeof pd.anims.anims === 'object') {
      for (const fname of Object.keys(pd.anims.anims)) {
        const aData = pd.anims.anims[fname];
        if (!aData || typeof aData !== 'object') continue;
        const frames = (aData.frames || []).map((frm) => {
          const components = [];
          for (const comp of (frm.components || [])) {
            const target = uuidLookup.get(comp.uuid);
            if (!target) continue;
            components.push({
              elem: target,
              pos: comp.pos ? vec3(comp.pos.x, comp.pos.y, comp.pos.z) : vec3(),
              rotation: comp.rotation ? vec3(comp.rotation.x, comp.rotation.y, comp.rotation.z) : vec3(),
              color: comp.color || '0',
              show: comp.show !== undefined ? Boolean(comp.show) : true,
              scale: comp.scale ? vec3(comp.scale.x, comp.scale.y, comp.scale.z) : vec3(1, 1, 1),
            });
          }
          return { components };
        });
        editorAnimations.push({
          rawPassThrough: true,
          filename: fname,
          data: {
            ...aData,
            frames,
          },
        });
      }
    }
    if (Array.isArray(pd.anims.free) && pd.anims.def && typeof pd.anims.def === 'object') {
      animEnc = {
        freeLayers: pd.anims.free.filter((v) => PLAYER_SKIN_LAYERS.has(v)),
        defaultValues: {},
      };
      for (const k of Object.keys(pd.anims.def)) {
        if (PLAYER_SKIN_LAYERS.has(k)) {
          animEnc.defaultValues[k] = Boolean(pd.anims.def[k]);
        }
      }
    }
  }

  const hideHeadIfSkull = model.cpm_hideHeadIfSkull !== undefined ? Boolean(model.cpm_hideHeadIfSkull) : true;
  const removeBedOffset = model.cpm_removeBedOffset !== undefined ? Boolean(model.cpm_removeBedOffset) : false;
  const invisGlow = model.cpm_invisGlow !== undefined ? Boolean(model.cpm_invisGlow) : false;

  // Etapa 6c: Conversão das animações (BlockbenchExport.convertAnimation & generateFrame)
  function createDefaultFrameData(me, additive) {
    let pos = vec3();
    let rot = vec3();
    if (!additive) {
      if (me.type === 'ROOT_PART') {
        const pv = getPartOverrides(me.partName, skinType);
        const basePos = pv ? vec3(pv.pos[0], pv.pos[1], pv.pos[2]) : vec3();
        pos = addVec3(basePos, me.pos);
        rot = cloneVec3(me.rotation);
      } else {
        pos = cloneVec3(me.pos);
        rot = cloneVec3(me.rotation);
      }
    }
    const r = (me.rgb & 0xff0000) >> 16;
    const g = (me.rgb & 0x00ff00) >> 8;
    const b = me.rgb & 0x0000ff;
    return {
      elem: me,
      pos,
      rotation: rot,
      color: vec3(r, g, b),
      show: !me.hidden,
      scale: vec3(1, 1, 1),
    };
  }

  function generateFrame(boneAnims, animMeta, ea, ftime, errorFlags) {
    const components = [];
    const evalCtx = { animTime: ftime, lastValues: {} };

    for (const a of boneAnims) {
      const me = uuidLookup.get(a.uuid);
      if (!me) continue;

      let addPos = cloneVec3(me.pos);
      let addRot = cloneVec3(me.rotation);
      if (!ea.add && me.type === 'ROOT_PART') {
        const pv = getPartOverrides(me.partName, skinType);
        if (pv) {
          if (pv.isDirect && pv.rot) {
            addRot = addVec3(addRot, vec3(pv.rot[0], pv.rot[1], pv.rot[2]));
          }
          addPos = addVec3(addPos, vec3(pv.pos[0], pv.pos[1], pv.pos[2]));
        }
      }

      const warnMolang = (kf, axis, expr, reason) => {
        const dedupeKey = `${animMeta.name}|${a.uuid || a.name}|${kf.time}|${kf.channel}|${axis}|${expr}`;
        if (seenMolangWarnings.has(dedupeKey)) return;
        seenMolangWarnings.add(dedupeKey);
        warnings.push(
          `Expressão Molang não suportada na animação "${animMeta.name}", osso "${a.name || a.uuid}", timestamp ${kf.time}s (canal ${kf.channel}.${axis}): "${expr}" (${reason}). Usando 0.`
        );
      };

      const pos = interpolateChannel(a.position, 'position', ftime, evalCtx, warnMolang);
      const rot = interpolateChannel(a.rotation, 'rotation', ftime, evalCtx, warnMolang);
      const scl = interpolateChannel(a.scale, 'scale', ftime, evalCtx, warnMolang);
      const color = me.recolor ? interpolateChannel(a.cpm_color, 'cpm_color', ftime, evalCtx, warnMolang) : null;
      const vis = interpolateVisible(a, ftime, !me.hidden);

      const dt = createDefaultFrameData(me, ea.add);

      if (pos !== null) {
        let v = vec3(-pos.x, -pos.y, pos.z);
        if (!ea.add) v = addVec3(v, addPos);
        dt.pos = v;
      }
      if (rot !== null) {
        let v = vec3(-rot.x, -rot.y, rot.z);
        if (!ea.add) v = addVec3(v, addRot);
        limitVec(v, 0, 360, true);
        dt.rotation = v;
        if (a.rotation_global) errorFlags.globalRotation = true;
      }
      if (scl !== null) {
        if (me.type === 'ROOT_PART') {
          errorFlags.rootScaling = true;
        } else {
          dt.scale = vec3(scl.x, scl.y, scl.z);
        }
      }
      dt.show = vis;
      if (color !== null) {
        dt.color = vec3(color.x, color.y, color.z);
      }

      components.push(dt);
    }
    return { components };
  }

  for (const anim of animations) {
    if (typeof anim.cpm_type !== 'string') {
      warnings.push(`Animação "${anim.name}" ignorada: propriedade "cpm_type" ausente ou inválida (não foi configurada pelo plugin CPM).`);
      continue;
    }

    const errorFlags = { rootScaling: false, globalRotation: false };
    const boneAnims = Array.from(anim.animators.values());
    const typeA = parseAnimationType(anim.cpm_type);
    let type = typeA.type;
    let poseName = typeA.pose;
    const typeInfo = ANIMATION_TYPES[type];

    let setupName = null;
    if (type === 'POSE') {
      setupName = `p:${type.toLowerCase()}`;
    } else if (type === 'CUSTOM_POSE') {
      setupName = `c:${anim.name}`;
    } else if (type === 'GESTURE' || type === 'LAYER') {
      setupName = `g:${anim.name}`;
    }

    let loop = false;
    let name = anim.name;

    if (typeInfo.isStaged) {
      if (anim.loop !== 'once') {
        warnings.push(`Animação staged "${anim.name}" (${type}) tem modo de loop "${anim.loop}" em vez de "once" e foi ignorada (mesmo comportamento do plugin).`);
        continue;
      }
      const colonIdx = anim.name.indexOf(':');
      const sp0 = colonIdx === -1 ? anim.name : anim.name.slice(0, colonIdx);
      const sp1 = colonIdx === -1 ? '' : anim.name.slice(colonIdx + 1);
      let err = false;
      if (colonIdx === -1) {
        err = true;
      } else if (sp0 === 'p') {
        const matchedPose = VANILLA_POSES.find((p) => p === sp1.toLowerCase());
        if (!matchedPose) {
          err = true;
        } else {
          const nm = `${sp1} Base`;
          editorAnimations.push({
            filename: createAnimFileName('POSE', matchedPose, nm),
            type: 'POSE',
            poseType: 'POSE',
            poseName: matchedPose,
            displayName: nm,
            add: true,
            loop: false,
            duration: 1000,
            priority: 0,
            order: 0,
            isProperty: false,
            group: '',
            command: false,
            layerControlled: true,
            layerDefault: 0,
            frames: [],
          });
        }
      } else if (sp0 !== 'c' && sp0 !== 'g') {
        err = true;
      }
      if (err) {
        warnings.push(`Animação staged "${anim.name}" com prefixo inválido (esperado "p:<pose>", "c:<nome>" ou "g:<nome>") foi ignorada.`);
        continue;
      }
    } else {
      if (anim.loop !== 'loop') {
        if (type === 'VALUE_LAYER' || (type === 'POSE' && VANILLA_POSES_WITH_STATE_GETTER.has(poseName))) {
          warnings.push(`Animação de valor "${anim.name}" não está em modo "loop" e foi ignorada (mesmo comportamento do plugin).`);
          continue;
        }
      }
      if (anim.loop === 'loop') {
        if (typeInfo.canLoop) loop = true;
      } else if (anim.loop === 'once') {
        if (!typeInfo.canLoop) {
          type = 'SETUP';
          poseName = null;
          name = setupName;
        }
      } else if (anim.loop === 'hold') {
        const holdPoseType = (type === 'CUSTOM_POSE' || type === 'POSE') ? type : null;
        const holdPoseName = type === 'POSE' ? poseName : (type === 'CUSTOM_POSE' ? anim.name : null);
        const holdAnim = {
          filename: createAnimFileName(holdPoseType, holdPoseName, name),
          type,
          poseType: holdPoseType,
          poseName: holdPoseName,
          displayName: name,
          add: anim.cpm_additive,
          loop: true,
          duration: 1000,
          priority: 0,
          order: 0,
          isProperty: false,
          group: '',
          command: false,
          layerControlled: true,
          layerDefault: 0,
          frames: [],
        };
        holdAnim.frames.push(generateFrame(boneAnims, anim, holdAnim, anim.length, errorFlags));
        editorAnimations.push(holdAnim);

        type = 'SETUP';
        poseName = null;
        name = setupName;
      } else {
        continue;
      }
    }

    const finalPoseType = (type === 'CUSTOM_POSE' || type === 'POSE') ? type : null;
    const finalPoseName = type === 'POSE' ? poseName : (type === 'CUSTOM_POSE' ? anim.name : null);

    const ea = {
      filename: createAnimFileName(finalPoseType, finalPoseName, name),
      type,
      poseType: finalPoseType,
      poseName: finalPoseName,
      displayName: name,
      add: anim.cpm_additive,
      command: anim.cpm_commandCtrl,
      layerControlled: anim.cpm_layerCtrl,
      priority: anim.cpm_priority,
      isProperty: anim.cpm_isProperty,
      order: anim.cpm_order,
      group: anim.cpm_group,
      layerDefault: anim.cpm_layerDefault,
      loop,
      duration: 1000,
      frames: [],
    };

    if (boneAnims.length > 0) {
      const time = anim.length;
      ea.duration = Math.trunc(time * 1000);
      const frameCount = cpmCeil(time * anim.snapping);
      for (let i = 0; i < frameCount; i++) {
        const ftime = i / anim.snapping;
        ea.frames.push(generateFrame(boneAnims, anim, ea, ftime, errorFlags));
      }
    }

    editorAnimations.push(ea);
    if (errorFlags.rootScaling) {
      warnings.push(`Animação "${anim.name}" tenta escalar uma parte raiz vanilla (não suportado no CPM; ignorado).`);
    }
    if (errorFlags.globalRotation) {
      warnings.push(`Animação "${anim.name}" usa "rotation_global" (não suportado no CPM; rotação exportada como local).`);
    }
  }

  // Etapa 7a: StoreIDGen (StoreIDGen.java)
  const usedIds = new Set();
  let nextSeqId = 100;
  function genStoreId() {
    let v;
    do {
      v = nextSeqId++;
    } while (usedIds.has(v));
    usedIds.add(v);
    return v;
  }

  function assignStoreIds(list) {
    for (const elem of list) {
      if (elem.type !== 'ROOT_PART' || elem.duplicated || elem.partKind === 'root') {
        if (elem.storeID !== 0) {
          if (usedIds.has(elem.storeID)) {
            elem.storeID = 0;
          } else {
            usedIds.add(elem.storeID);
          }
        }
        if (elem.storeID === 0) {
          elem.storeID = genStoreId();
        }
      }
      assignStoreIds(elem.children);
    }
  }
  assignStoreIds(editorElements);

  // Etapa 7b: Serialização no formato exato dos Loaders V1 (ProjectIO.saveProject)
  function serializeElement(elem) {
    const map = {
      name: elem.name,
      show: elem.showInEditor,
      texture: elem.texture,
      textureSize: elem.textureSize,
      offset: elem.offset,
      pos: elem.pos,
      rotation: elem.rotation,
      size: elem.size,
      rscale: elem.scale,
      scale: elem.meshScale,
      u: elem.u,
      v: elem.v,
      color: (elem.rgb >>> 0).toString(16),
      mirror: elem.mirror,
      mcScale: elem.mcScale,
      glow: elem.glow,
      recolor: elem.recolor,
      hidden: elem.hidden,
      singleTex: elem.singleTex,
      extrude: elem.extrude,
      locked: elem.locked,
      nameColor: elem.partNameColor,
      storeID: elem.storeID,
    };
    if (elem.faceUV) map.faceUV = elem.faceUV;
    if (elem.itemRenderer) map.itemRenderer = elem.itemRenderer;
    if (elem.copyTransform) {
      const ct = elem.copyTransform;
      const ctMap = {};
      if (ct.fromElem) ctMap.storeID = ct.fromElem.storeID;
      ctMap.px = ct.px;
      ctMap.py = ct.py;
      ctMap.pz = ct.pz;
      ctMap.rx = ct.rx;
      ctMap.ry = ct.ry;
      ctMap.rz = ct.rz;
      ctMap.sx = ct.sx;
      ctMap.sy = ct.sy;
      ctMap.sz = ct.sz;
      ctMap.cv = ct.cv;
      ctMap.color = ct.color;
      ctMap.additive = ct.additive;
      ctMap.multiply = ct.multiply;
      map.copyTransform = ctMap;
    }
    if (elem.children.length > 0) {
      map.children = elem.children.map(serializeElement);
    }
    return map;
  }

  const elementsJson = editorElements.map((elem) => {
    const map = {
      id: elem.partName,
      show: !elem.hidden,
      showInEditor: elem.showInEditor,
      locked: elem.locked,
      pos: elem.pos,
      rotation: elem.rotation,
      dup: elem.duplicated,
      disableVanillaAnim: elem.disableVanillaAnim,
      name: elem.name,
      nameColor: elem.partNameColor,
    };
    if (elem.partKind === 'root') map.customPart = true;
    if (elem.children.length > 0) {
      map.children = elem.children.map(serializeElement);
    }
    if (elem.duplicated || elem.partKind === 'root') {
      map.storeID = elem.storeID;
    }
    return map;
  });

  // ScalingOptions em PropertiesLoaderV1.save (ScalingElement.getScale retorna 1 se ausente ou 0)
  const scalingEx = {};
  for (const opt of SCALING_OPTIONS) {
    if (opt === 'entity') continue;
    const v = scalingOpt[opt];
    scalingEx[opt] = (!v || v === 0) ? 1 : v;
  }
  scalingEx.render_position = renderPos;
  scalingEx.render_rotation = renderRot;
  scalingEx.render_scale = renderScl;

  // TexturesLoaderV1.save
  const texturesConfig = {};
  const configJson = {
    version: 1,
    skinType,
    scaling: 0,
    hideHeadIfSkull,
    removeArmorOffset,
    scalingEx,
    firstPersonHand: {
      left: leftHandPos,
      right: rightHandPos,
    },
    removeBedOffset,
    enableInvisGlow: invisGlow,
    elements: elementsJson,
    textures: texturesConfig,
  };
  if (modelId !== null) configJson.modelId = modelId;

  for (const tst of TEXTURE_SHEET_TYPES) {
    const m = uvMul.get(tst.key);
    if (!m) continue;
    if (tst.editable) {
      configJson[`${tst.name}Size`] = { x: m.size.x, y: m.size.y };
      texturesConfig[tst.name] = {
        customGridSize: false,
        anim: m.animatedTexs,
      };
    } else {
      configJson[`${tst.name}Tex`] = true;
    }
  }

  // AnimationsLoaderV1.save
  const animationFiles = editorAnimations.map((ea) => {
    if (ea.rawPassThrough) {
      const frames = (ea.data.frames || []).map((frm) => ({
        components: frm.components.map((c) => ({
          storeID: c.elem.storeID,
          pos: c.pos,
          rotation: c.rotation,
          color: c.color,
          show: c.show,
          scale: c.scale,
        })),
      }));
      return {
        path: `animations/${ea.filename}`,
        json: { ...ea.data, frames },
      };
    }

    const animObj = {
      additive: ea.add,
      name: ea.poseType === 'CUSTOM_POSE' ? ea.displayName : encodeTypeInName(ea.displayName, ea.type),
      duration: ea.duration,
      priority: ea.priority,
      loop: ea.loop,
      interpolator: 'linear_single',
      layerDefault: ea.layerDefault,
      order: ea.order,
      isProperty: ea.isProperty,
      command: ea.command,
      layerControlled: ea.layerControlled,
      maxValue: 100,
      interpolateVal: true,
      mustFinish: false,
      hidden: false,
      frames: ea.frames.map((frm) => ({
        components: frm.components.map((dt) => {
          const rgb = (((dt.color.x | 0) << 16) | ((dt.color.y | 0) << 8) | (dt.color.z | 0)) >>> 0;
          return {
            storeID: dt.elem.storeID,
            pos: dt.pos,
            rotation: dt.rotation,
            color: rgb.toString(16),
            show: dt.show,
            scale: dt.scale,
          };
        }),
      })),
    };
    if (ea.group && ea.group.length > 0) {
      animObj.group = ea.group;
    }
    return {
      path: `animations/${ea.filename}`,
      json: animObj,
    };
  });

  return {
    configJson,
    animationFiles,
    animEnc,
    description,
    stats: {
      cubesTotal: cubes.length,
      groupsTotal: allGroups.length,
      animationsTotal: animationFiles.length,
      texturesExported: Array.from(uvMul.values()).filter((m) => m.edited).length,
    },
  };
}

module.exports = {
  convertBbmodelToCpm,
};
