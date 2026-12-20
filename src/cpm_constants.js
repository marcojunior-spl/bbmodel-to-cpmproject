'use strict';

/**
 * Constantes, enums e tabelas de valores padrão extraídos fielmente do repositório
 * oficial tom5454/CustomPlayerModels (licença MIT):
 * - PlayerModelParts.java / PlayerPartValues.java
 * - RootModelType.java / RootModelValues.java / DirectParts.java / RootGroups.java
 * - TextureSheetType.java / SkinType.java / ItemSlot.java
 * - AnimationType.java / VanillaPose.java / ScalingOptions.java
 * - MathHelper.java / ActionBuilder.java / ModelDescription.java
 */

const PlayerModelParts = {
  HEAD: 'head',
  BODY: 'body',
  LEFT_ARM: 'left_arm',
  RIGHT_ARM: 'right_arm',
  LEFT_LEG: 'left_leg',
  RIGHT_LEG: 'right_leg',
  CUSTOM_PART: 'custom_part',
};

const PLAYER_MODEL_PARTS_LIST = [
  { name: 'head', ordinal: 0 },
  { name: 'body', ordinal: 1 },
  { name: 'left_arm', ordinal: 2 },
  { name: 'right_arm', ordinal: 3 },
  { name: 'left_leg', ordinal: 4 },
  { name: 'right_leg', ordinal: 5 },
  { name: 'custom_part', ordinal: 6 },
];

const RootModelType = {
  CAPE: 'cape',
  ELYTRA_LEFT: 'elytra_left',
  ELYTRA_RIGHT: 'elytra_right',
  ARMOR_HELMET: 'armor_helmet',
  ARMOR_BODY: 'armor_body',
  ARMOR_LEFT_ARM: 'armor_left_arm',
  ARMOR_RIGHT_ARM: 'armor_right_arm',
  ARMOR_LEGGINGS_BODY: 'armor_leggings_body',
  ARMOR_LEFT_LEG: 'armor_left_leg',
  ARMOR_RIGHT_LEG: 'armor_right_leg',
  ARMOR_LEFT_FOOT: 'armor_left_foot',
  ARMOR_RIGHT_FOOT: 'armor_right_foot',
};

const ROOT_MODEL_TYPES = [
  { name: 'cape', copyFrom: null, texSheet: 'CAPE' },
  { name: 'elytra_left', copyFrom: null, texSheet: 'ELYTRA' },
  { name: 'elytra_right', copyFrom: null, texSheet: 'ELYTRA' },
  { name: 'armor_helmet', copyFrom: 'head', texSheet: 'ARMOR1' },
  { name: 'armor_body', copyFrom: 'body', texSheet: 'ARMOR1' },
  { name: 'armor_left_arm', copyFrom: 'left_arm', texSheet: 'ARMOR1' },
  { name: 'armor_right_arm', copyFrom: 'right_arm', texSheet: 'ARMOR1' },
  { name: 'armor_leggings_body', copyFrom: 'body', texSheet: 'ARMOR2' },
  { name: 'armor_left_leg', copyFrom: 'left_leg', texSheet: 'ARMOR2' },
  { name: 'armor_right_leg', copyFrom: 'right_leg', texSheet: 'ARMOR2' },
  { name: 'armor_left_foot', copyFrom: 'left_leg', texSheet: 'ARMOR1' },
  { name: 'armor_right_foot', copyFrom: 'right_leg', texSheet: 'ARMOR1' },
];

// PlayerPartValues.java
const PLAYER_PART_VALUES = {
  default: {
    head:      { pos: [0, 0, 0],     offset: [-4, -8, -4], size: [8, 8, 8],  uv: [0, 0],   uv2: [32, 0] },
    body:      { pos: [0, 0, 0],     offset: [-4, 0, -2],  size: [8, 12, 4], uv: [16, 16], uv2: [16, 32] },
    left_arm:  { pos: [5, 2, 0],     offset: [-1, -2, -2], size: [4, 12, 4], uv: [32, 48], uv2: [48, 48] },
    right_arm: { pos: [-5, 2, 0],    offset: [-3, -2, -2], size: [4, 12, 4], uv: [40, 16], uv2: [40, 32] },
    left_leg:  { pos: [1.9, 12, 0],  offset: [-2, 0, -2],  size: [4, 12, 4], uv: [16, 48], uv2: [0, 48] },
    right_leg: { pos: [-1.9, 12, 0], offset: [-2, 0, -2],  size: [4, 12, 4], uv: [0, 16],  uv2: [0, 32] },
  },
  slim: {
    head:      { pos: [0, 0, 0],     offset: [-4, -8, -4], size: [8, 8, 8],  uv: [0, 0],   uv2: [32, 0] },
    body:      { pos: [0, 0, 0],     offset: [-4, 0, -2],  size: [8, 12, 4], uv: [16, 16], uv2: [16, 32] },
    left_arm:  { pos: [5, 2, 0],     offset: [-1, -2, -2], size: [3, 12, 4], uv: [32, 48], uv2: [48, 48] },
    right_arm: { pos: [-5, 2, 0],    offset: [-2, -2, -2], size: [3, 12, 4], uv: [40, 16], uv2: [40, 32] },
    left_leg:  { pos: [1.9, 12, 0],  offset: [-2, 0, -2],  size: [4, 12, 4], uv: [16, 48], uv2: [0, 48] },
    right_leg: { pos: [-1.9, 12, 0], offset: [-2, 0, -2],  size: [4, 12, 4], uv: [0, 16],  uv2: [0, 32] },
  },
};

// RootModelValues.java
const ROOT_MODEL_VALUES = {
  cape:                { pos: [0, 0, 0],     offset: [-5, 0, -1],  size: [10, 16, 1], uv: [0, 0],   mcScale: 0,   mirror: false },
  elytra_left:         { pos: [0, 0, 0],     offset: [-10, 0, 0],  size: [10, 20, 2], uv: [22, 0],  mcScale: 1,   mirror: false },
  elytra_right:        { pos: [0, 0, 0],     offset: [0, 0, 0],    size: [10, 20, 2], uv: [22, 0],  mcScale: 1,   mirror: true },
  armor_helmet:        { pos: [0, 0, 0],     offset: [-4, -8, -4], size: [8, 8, 8],   uv: [0, 0],   mcScale: 1,   mirror: false },
  armor_body:          { pos: [0, 0, 0],     offset: [-4, 0, -2],  size: [8, 12, 4],  uv: [16, 16], mcScale: 1,   mirror: false },
  armor_left_arm:      { pos: [5, 2, 0],     offset: [-1, -2, -2], size: [4, 12, 4],  uv: [40, 16], mcScale: 1,   mirror: true },
  armor_right_arm:     { pos: [-5, 2, 0],    offset: [-3, -2, -2], size: [4, 12, 4],  uv: [40, 16], mcScale: 1,   mirror: false },
  armor_leggings_body: { pos: [0, 0, 0],     offset: [-4, 0, -2],  size: [8, 12, 4],  uv: [16, 16], mcScale: 0.5, mirror: false },
  armor_left_leg:      { pos: [1.9, 12, 0],  offset: [-2, 0, -2],  size: [4, 12, 4],  uv: [0, 16],  mcScale: 0.5, mirror: true },
  armor_right_leg:     { pos: [-1.9, 12, 0], offset: [-2, 0, -2],  size: [4, 12, 4],  uv: [0, 16],  mcScale: 0.5, mirror: false },
  armor_left_foot:     { pos: [1.9, 12, 0],  offset: [-2, 0, -2],  size: [4, 12, 4],  uv: [0, 16],  mcScale: 1,   mirror: true },
  armor_right_foot:    { pos: [-1.9, 12, 0], offset: [-2, 0, -2],  size: [4, 12, 4],  uv: [0, 16],  mcScale: 1,   mirror: false },
};

// DirectParts.java (sobrescreve pos/rot de CAPE, ELYTRA_LEFT, ELYTRA_RIGHT)
const DIRECT_PARTS = {
  cape: {
    pos: [0, 0, 0.125 * 16],
    rot: [-6, 180, 0],
  },
  elytra_left: {
    pos: [5, 0, 2],
    rot: [0.2617994 * (180 / Math.PI), 0, -0.2617994 * (180 / Math.PI)],
  },
  elytra_right: {
    pos: [-5, 0, 2],
    rot: [0.2617994 * (180 / Math.PI), 0, -0.2617994 * (180 / Math.PI)],
  },
};

// TextureSheetType.java
const TEXTURE_SHEET_TYPES = [
  { key: 'SKIN', name: 'skin', editable: true, defSize: [64, 64] },
  { key: 'LIST_ICON', name: 'list_icon', editable: true, defSize: [8, 8] },
  { key: 'CAPE', name: 'cape', editable: true, defSize: [64, 32] },
  { key: 'ELYTRA', name: 'elytra', editable: true, defSize: [64, 32] },
  { key: 'ARMOR1', name: 'armor1', editable: false, defSize: [64, 32] },
  { key: 'ARMOR2', name: 'armor2', editable: false, defSize: [64, 32] },
];

const MAX_TEX_SIZE = 8192;

// ItemSlot.java
const ITEM_SLOTS = [
  'left_hand',
  'right_hand',
  'head',
  'any_slot',
  'tool_slot',
  'left_shoulder',
  'right_shoulder',
  'api_slot',
];

// ScalingOptions.java
const SCALING_OPTIONS = [
  'entity',
  'eye_height',
  'hitbox_width',
  'hitbox_height',
  'third_person',
  'view_bobbing',
  'motion',
  'step_height',
  'flight_speed',
  'fall_damage',
  'reach',
  'mining_speed',
  'attack_speed',
  'attack_knockback',
  'attack_dmg',
  'defense',
  'health',
  'mob_visibility',
  'width',
  'height',
  'jump_height',
  'projectile_dmg',
  'explosion_dmg',
  'knockback_resist',
  'safe_fall_distance',
];

// AnimationType.java
const ANIMATION_TYPES = {
  POSE: { isCustom: false, canLoop: false, isStaged: false },
  CUSTOM_POSE: { isCustom: true, canLoop: false, isStaged: false },
  GESTURE: { isCustom: true, canLoop: true, isStaged: false },
  LAYER: { isCustom: true, canLoop: false, isStaged: false },
  VALUE_LAYER: { isCustom: true, canLoop: false, isStaged: false },
  SETUP: { isCustom: true, canLoop: false, isStaged: true },
  FINISH: { isCustom: true, canLoop: false, isStaged: true },
};

// VanillaPose.java (poses com stateGetter têm hasStateGetter = true)
const VANILLA_POSES = [
  'custom', 'standing', 'walking', 'running', 'sneaking', 'swimming',
  'falling', 'sleeping', 'riding', 'flying', 'dying', 'skull_render',
  'global', 'creative_flying', 'eating_left', 'eating_right', 'retro_swimming',
  'jumping', 'sneak_walk', 'punch_left', 'punch_right', 'armor_head',
  'armor_body', 'armor_legs', 'armor_boots', 'wearing_elytra', 'bow_left',
  'bow_right', 'crossbow_left', 'crossbow_right', 'crossbow_ch_left',
  'crossbow_ch_right', 'trident_left', 'trident_right', 'trident_spin',
  'spyglass_left', 'spyglass_right', 'holding_left', 'holding_right',
  'wearing_skull', 'blocking_left', 'blocking_right', 'parrot_left',
  'parrot_right', 'hurt', 'on_fire', 'freezing', 'on_ladder',
  'climbing_on_ladder', 'speaking', 'toot_horn_left', 'toot_horn_right',
  'in_gui', 'first_person_mod', 'voice_muted', 'vr_first_person',
  'vr_third_person_sitting', 'vr_third_person_standing', 'first_person_hand',
  'health', 'hunger', 'air', 'in_menu', 'invisible', 'light',
  'head_rotation_yaw', 'head_rotation_pitch', 'brush_left', 'brush_right',
  'crawling', 'spear_left', 'spear_right',
];

const VANILLA_POSES_WITH_STATE_GETTER = new Set([
  'punch_left',
  'punch_right',
  'bow_left',
  'bow_right',
  'crossbow_ch_left',
  'crossbow_ch_right',
  'speaking',
  'health',
  'hunger',
  'air',
  'light',
  'head_rotation_yaw',
  'head_rotation_pitch',
]);

// PlayerSkinLayer.java
const PLAYER_SKIN_LAYERS = new Set([
  'hat',
  'jacket',
  'left_pants_leg',
  'right_pants_leg',
  'left_sleeve',
  'right_sleeve',
]);

// ModelDescription.java
const COPY_PROTECTION_VALUES = new Set(['normal', 'uuid_lock', 'cloneable']);

// Direction.VALUES em CPM (com.tom.cpl.util.Direction)
const DIRECTIONS = ['down', 'up', 'north', 'south', 'west', 'east'];

/**
 * Mapeamento de Cube.CubeFaces.getFace(Direction) em Cube.java:
 * EAST -> west, WEST -> east; demais mantêm o nome.
 */
function getBlockbenchFaceKey(cpmDir) {
  if (cpmDir === 'east') return 'west';
  if (cpmDir === 'west') return 'east';
  return cpmDir;
}

/**
 * MathHelper.ceil(float) em CPM (MathHelper.java)
 */
function cpmCeil(value) {
  const i = Math.trunc(value);
  return value > i ? i + 1 : i;
}

/**
 * Arredondamento equivalente a BigDecimal(val).setScale(dp, RoundingMode.HALF_UP)
 * usado em BlockbenchExport.fixDecimals (e proteção para -0).
 */
function roundHalfUp(val, dp) {
  if (!Number.isFinite(val)) return 0;
  const factor = Math.pow(10, dp);
  // Evita imprecisões clássicas de ponto flutuante (ex: 1.005 * 100 = 100.49999999999999)
  const scaled = Math.abs(val) * factor;
  const roundedAbs = Math.floor(scaled + 0.5 + 1e-9);
  const res = (val < 0 ? -roundedAbs : roundedAbs) / factor;
  return res === 0 ? 0 : res;
}

/**
 * ActionBuilder.limitVec(v, min, max, wrap)
 */
function limitVec(v, min, max, wrap) {
  const calc = (val) => {
    if (wrap) {
      let r = ((val - min) % (max - min)) + min;
      if (r < min) r += (max - min);
      return r;
    }
    return Math.min(Math.max(val, min), max);
  };
  if (v.x < min || v.x > max) v.x = calc(v.x);
  if (v.y < min || v.y > max) v.y = calc(v.y);
  if (v.z < min || v.z > max) v.z = calc(v.z);
  return v;
}

function getPartOverrides(partName, skinType = 'default') {
  if (DIRECT_PARTS[partName]) {
    const base = ROOT_MODEL_VALUES[partName];
    return {
      pos: DIRECT_PARTS[partName].pos,
      rot: DIRECT_PARTS[partName].rot,
      isDirect: true,
      base,
    };
  }
  if (ROOT_MODEL_VALUES[partName]) {
    return {
      pos: ROOT_MODEL_VALUES[partName].pos,
      rot: null,
      isDirect: false,
      base: ROOT_MODEL_VALUES[partName],
    };
  }
  const st = PLAYER_PART_VALUES[skinType] || PLAYER_PART_VALUES.default;
  if (st[partName]) {
    return {
      pos: st[partName].pos,
      rot: null,
      isDirect: false,
      base: st[partName],
    };
  }
  return null;
}

function resolveVanillaModelPart(name) {
  if (!name) return null;
  const lower = name.toLowerCase();
  for (const p of PLAYER_MODEL_PARTS_LIST) {
    if (p.name === lower) {
      return { kind: 'player', name: p.name, ordinal: p.ordinal, copyFrom: null, texSheet: 'SKIN' };
    }
  }
  for (const r of ROOT_MODEL_TYPES) {
    if (r.name === lower) {
      return { kind: 'root', name: r.name, ordinal: -1, copyFrom: r.copyFrom, texSheet: r.texSheet };
    }
  }
  return null;
}

module.exports = {
  PlayerModelParts,
  PLAYER_MODEL_PARTS_LIST,
  RootModelType,
  ROOT_MODEL_TYPES,
  PLAYER_PART_VALUES,
  ROOT_MODEL_VALUES,
  DIRECT_PARTS,
  TEXTURE_SHEET_TYPES,
  MAX_TEX_SIZE,
  ITEM_SLOTS,
  SCALING_OPTIONS,
  ANIMATION_TYPES,
  VANILLA_POSES,
  VANILLA_POSES_WITH_STATE_GETTER,
  PLAYER_SKIN_LAYERS,
  COPY_PROTECTION_VALUES,
  DIRECTIONS,
  getBlockbenchFaceKey,
  cpmCeil,
  roundHalfUp,
  limitVec,
  getPartOverrides,
  resolveVanillaModelPart,
};
