'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { crc32 } = require('../src/png_validator');

function makeChunk(type, data) {
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])) >>> 0, 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function createSolidPng(width, height, r, g, b, a = 255) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bitDepth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = 1 + width * 4;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * stride;
    raw[rowStart] = 0; // filter none
    for (let x = 0; x < width; x++) {
      const px = rowStart + 1 + x * 4;
      raw[px] = (r + x * 3) & 0xff;
      raw[px + 1] = (g + y * 5) & 0xff;
      raw[px + 2] = b;
      raw[px + 3] = a;
    }
  }
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([sig, makeChunk('IHDR', ihdr), makeChunk('IDAT', idat), makeChunk('IEND', Buffer.alloc(0))]);
}

function generateAllFixtures(fixturesDir) {
  fs.mkdirSync(fixturesDir, { recursive: true });

  const skinPng = createSolidPng(64, 64, 40, 120, 200, 255);
  const capePng = createSolidPng(64, 32, 180, 40, 60, 255);
  const skinB64 = 'data:image/png;base64,' + skinPng.toString('base64');
  const capeB64 = 'data:image/png;base64,' + capePng.toString('base64');

  // Textura em disco para testar carregamento externo
  fs.writeFileSync(path.join(fixturesDir, 'skin_externa.png'), skinPng);

  // 1) MODELO PEQUENO (Blockbench 5.2.4, format_version 5.0)
  const smallModel = {
    meta: {
      format_version: '5.0',
      model_format: 'cpm',
      box_uv: true,
    },
    name: 'modelo_pequeno',
    resolution: { width: 64, height: 64 },
    cpm_hideHeadIfSkull: true,
    cpm_removeBedOffset: false,
    cpm_invisGlow: false,
    elements: [
      {
        uuid: 'cube-head-1',
        type: 'cube',
        name: 'head_cube',
        from: [-4, 24, -4],
        to: [4, 32, 4],
        origin: [0, 24, 0],
        rotation: [0, 0, 0],
        uv_offset: [0, 0],
        box_uv: true,
        mirror_uv: false,
        visibility: true,
        export: true,
        inflate: 0,
        cpm_glow: false,
        cpm_recolor: -1,
        faces: {
          north: { uv: [8, 8, 16, 16], texture: 0 },
          east: { uv: [0, 8, 8, 16], texture: 0 },
          south: { uv: [24, 8, 32, 16], texture: 0 },
          west: { uv: [16, 8, 24, 16], texture: 0 },
          up: { uv: [8, 0, 16, 8], texture: 0 },
          down: { uv: [16, 8, 24, 0], texture: 0 },
        },
      },
      {
        uuid: 'cube-body-1',
        type: 'cube',
        name: 'torso',
        from: [-4, 12, -2],
        to: [4, 24, 2],
        origin: [0, 24, 0],
        rotation: [0, 0, 0],
        uv_offset: [16, 16],
        box_uv: true,
        visibility: true,
        export: true,
        cpm_glow: true,
        cpm_recolor: 0xff3366,
        faces: {
          north: { uv: [20, 20, 28, 32], texture: 0 },
          east: { uv: [16, 20, 20, 32], texture: 0 },
          south: { uv: [32, 20, 40, 32], texture: 0 },
          west: { uv: [28, 20, 32, 32], texture: 0 },
          up: { uv: [20, 16, 28, 20], texture: 0 },
          down: { uv: [28, 20, 36, 16], texture: 0 },
        },
      },
      {
        uuid: 'cube-badge-color',
        type: 'cube',
        name: 'badge_color_only',
        from: [-1, 18, -2.5],
        to: [1, 20, -1.5],
        origin: [0, 24, 0],
        rotation: [0, 0, 0],
        uv_offset: [0, 0],
        box_uv: true,
        visibility: true,
        export: true,
        cpm_recolor: 0x00ff88,
        faces: {
          north: { uv: [0, 0, 2, 2], texture: null },
          east: { uv: [0, 0, 1, 2], texture: null },
          south: { uv: [0, 0, 2, 2], texture: null },
          west: { uv: [0, 0, 1, 2], texture: null },
          up: { uv: [0, 0, 2, 1], texture: null },
          down: { uv: [0, 0, 2, 1], texture: null },
        },
      },
    ],
    groups: [
      { uuid: 'grp-head', name: 'head', origin: [0, 24, 0], rotation: [0, 0, 0], export: true, cpm_dva: false },
      { uuid: 'grp-body', name: 'body', origin: [0, 24, 0], rotation: [0, 0, 0], export: true, cpm_dva: true },
      { uuid: 'grp-sub', name: 'peitoral', origin: [0, 20, -2], rotation: [0, 0, 0], export: true, cpm_hidden: false },
    ],
    outliner: [
      { uuid: 'grp-head', isOpen: true, children: ['cube-head-1'] },
      {
        uuid: 'grp-body',
        isOpen: true,
        children: [
          'cube-body-1',
          { uuid: 'grp-sub', isOpen: true, children: ['cube-badge-color'] },
        ],
      },
    ],
    textures: [
      { uuid: 'tex-skin', id: '0', name: 'skin', uv_width: 64, uv_height: 64, source: skinB64 },
    ],
    animations: [
      {
        uuid: 'anim-wave',
        name: 'acenar',
        loop: 'loop',
        length: 0.5,
        snapping: 10,
        cpm_type: 'gesture',
        cpm_additive: true,
        cpm_layerCtrl: true,
        cpm_commandCtrl: false,
        cpm_priority: 1,
        cpm_order: 2,
        cpm_isProperty: false,
        cpm_group: '',
        cpm_layerDefault: 0,
        animators: {
          'grp-sub': {
            name: 'peitoral',
            type: 'bone',
            keyframes: [
              { channel: 'rotation', time: 0, interpolation: 'linear', data_points: [{ x: 0, y: 0, z: 0 }] },
              { channel: 'rotation', time: 0.5, interpolation: 'linear', data_points: [{ x: 30, y: -15, z: 10 }] },
              { channel: 'position', time: 0, interpolation: 'step', data_points: [{ x: 0, y: 0, z: 0 }] },
              { channel: 'position', time: 0.25, interpolation: 'step', data_points: [{ x: 1, y: 2, z: -1 }] },
              { channel: 'scale', time: 0, interpolation: 'linear', data_points: [{ x: 1, y: 1, z: 1 }] },
              { channel: 'scale', time: 0.5, interpolation: 'linear', data_points: [{ x: 1.5, y: 1.5, z: 1.5 }] },
            ],
          },
        },
      },
    ],
  };

  // 2) MODELO MÉDIO (hierarquia complexa, subgrupos de rotação, PerFaceUV + decimal fixer, cape, dup, copyTransform, itemRenderer, Catmull-Rom, Bezier, cpm_visibility, cpm_color, Molang)
  const mediumModel = {
    meta: {
      format_version: '5.0',
      model_format: 'cpm',
      box_uv: false,
    },
    name: 'modelo_medio',
    resolution: { width: 64, height: 64 },
    cpm_hideHeadIfSkull: false,
    cpm_removeBedOffset: true,
    cpm_invisGlow: true,
    cpm_data: JSON.stringify({
      modelId: 'modelo_medio_id',
      removeArmorOffset: false,
      scaling: {
        entity: 1.2,
        eye_height: 1.15,
        render_position: { x: 0, y: 1, z: 0 },
        render_rotation: { x: 0, y: 0, z: 0 },
        render_scale: { x: 1.1, y: 1.1, z: 1.1 },
      },
      left_hand: {
        position: { x: 1, y: 0, z: 0 },
        rotation: { x: 10, y: 0, z: 0 },
        scale: { x: 1, y: 1, z: 1 },
      },
      desc: {
        name: 'Modelo Medio Teste',
        desc: 'Descricao de teste',
        zoom: 2.5,
        look: { x: 0, y: 1, z: 0 },
        pos: { x: 0, y: 0, z: 4 },
        copyProt: 'uuid_lock',
      },
    }),
    elements: [
      {
        uuid: 'm-cube-head',
        type: 'cube',
        name: 'cabeca',
        from: [-4, 24, -4],
        to: [4, 32, 4],
        origin: [0, 24, 0],
        rotation: [0, 0, 0],
        box_uv: false,
        autouv: 1,
        visibility: true,
        export: true,
        faces: {
          north: { uv: [8, 8, 16, 16], rotation: 0, texture: 0 },
          east: { uv: [0, 8, 8, 16], rotation: 90, texture: 0 },
          south: { uv: [24, 8, 32, 16], rotation: 180, texture: 0 },
          west: { uv: [16, 8, 24, 16], rotation: 270, texture: 0 },
          up: { uv: [8, 0, 16, 8], rotation: 90, texture: 0 },
          down: { uv: [16, 8, 24, 0], rotation: 0, texture: 0 },
        },
      },
      {
        uuid: 'm-cube-horn-1',
        type: 'cube',
        name: 'chifre_esq',
        from: [2, 31, -1],
        to: [3, 35, 0],
        origin: [2.5, 31, -0.5],
        rotation: [15, 0, -20],
        box_uv: false,
        visibility: true,
        export: true,
        cpm_glow: true,
        faces: {
          north: { uv: [0.25, 0.25, 1.25, 4.25], rotation: 0, texture: 0 },
          south: { uv: [1, 0, 2, 4], rotation: 0, texture: 0 },
          up: { uv: [0, 0, 0, 0], rotation: 0, texture: null },
          down: { uv: [0, 0, 0, 0], rotation: 0, texture: null },
          east: { uv: [0, 0, 1, 4], rotation: 0, texture: 0 },
          west: { uv: [0, 0, 1, 4], rotation: 0, texture: 0 },
        },
      },
      {
        uuid: 'm-cube-horn-2',
        type: 'cube',
        name: 'chifre_esq_ponta',
        from: [2, 35, -1],
        to: [3, 37, 0],
        origin: [2.5, 31, -0.5],
        rotation: [15, 0, -20],
        box_uv: false,
        visibility: true,
        export: true,
        faces: {
          north: { uv: [2, 0, 3, 2], rotation: 0, texture: 0 },
          south: { uv: [2, 0, 3, 2], rotation: 0, texture: 0 },
          east: { uv: [2, 0, 3, 2], rotation: 0, texture: 0 },
          west: { uv: [2, 0, 3, 2], rotation: 0, texture: 0 },
          up: { uv: [2, 0, 3, 1], rotation: 0, texture: 0 },
          down: { uv: [2, 0, 3, 1], rotation: 0, texture: 0 },
        },
      },
      {
        uuid: 'm-cube-arm',
        type: 'cube',
        name: 'braco_dir',
        from: [-8, 12, -2],
        to: [-4, 24, 2],
        origin: [-5, 22, 0],
        rotation: [0, 0, 0],
        box_uv: true,
        uv_offset: [40, 16],
        visibility: true,
        export: true,
        cpm_recolor: 0xaabbcc,
        faces: {
          north: { uv: [44, 20, 48, 32], texture: 0 },
          east: { uv: [40, 20, 44, 32], texture: 0 },
          south: { uv: [52, 20, 56, 32], texture: 0 },
          west: { uv: [48, 20, 52, 32], texture: 0 },
          up: { uv: [44, 16, 48, 20], texture: 0 },
          down: { uv: [48, 20, 52, 16], texture: 0 },
        },
      },
      {
        uuid: 'm-cube-cape',
        type: 'cube',
        name: 'capa_mesh',
        from: [-5, 8, 2],
        to: [5, 24, 3],
        origin: [0, 24, 2],
        rotation: [0, 0, 0],
        box_uv: true,
        uv_offset: [0, 0],
        visibility: true,
        export: true,
        faces: {
          north: { uv: [1, 1, 11, 17], texture: 1 },
          south: { uv: [12, 1, 22, 17], texture: 1 },
          east: { uv: [0, 1, 1, 17], texture: 1 },
          west: { uv: [11, 1, 12, 17], texture: 1 },
          up: { uv: [1, 0, 11, 1], texture: 1 },
          down: { uv: [11, 1, 21, 0], texture: 1 },
        },
      },
      {
        uuid: 'm-cube-dup',
        type: 'cube',
        name: 'cabeca_espelho',
        from: [-2, 26, -2],
        to: [2, 30, 2],
        origin: [0, 24, 0],
        rotation: [0, 0, 0],
        box_uv: false,
        visibility: true,
        export: true,
        faces: {
          north: { uv: [0, 0, 4, 4], texture: 0 },
          south: { uv: [0, 0, 4, 4], texture: 0 },
          east: { uv: [0, 0, 4, 4], texture: 0 },
          west: { uv: [0, 0, 4, 4], texture: 0 },
          up: { uv: [0, 0, 4, 4], texture: 0 },
          down: { uv: [0, 0, 4, 4], texture: 0 },
        },
      },
    ],
    groups: [
      { uuid: 'm-grp-head', name: 'head', origin: [0, 24, 0], rotation: [0, 0, 0], export: true },
      { uuid: 'm-grp-horns', name: 'chifres', origin: [0, 31, 0], rotation: [5, 10, 0], export: true, cpm_hidden: true },
      { uuid: 'm-grp-rarm', name: 'right_arm', origin: [-5, 22, 0], rotation: [0, 0, 0], export: true },
      { uuid: 'm-grp-item', name: 'item_mao', origin: [-6, 12, 0], rotation: [0, 0, 0], export: true, cpm_data: JSON.stringify({ item: 'right_hand' }) },
      { uuid: 'm-grp-cape', name: 'cape', origin: [0, 24, 2], rotation: [6, 180, 0], export: true },
      {
        uuid: 'm-grp-head-dup',
        name: 'head_dup',
        origin: [0, 24, 0],
        rotation: [0, 0, 0],
        export: true,
      },
      {
        uuid: 'm-grp-follower',
        name: 'seguidor',
        origin: [0, 26, 0],
        rotation: [0, 0, 0],
        export: true,
        cpm_copy_transform: JSON.stringify({ uuid: 'm-grp-horns', px: true, py: false, pz: true, rx: true, ry: true, rz: false, sx: false, sy: false, sz: false, cv: true, r: true, additive: false, multiply: 0.5 }),
      },
    ],
    outliner: [
      {
        uuid: 'm-grp-head',
        isOpen: true,
        children: [
          'm-cube-head',
          { uuid: 'm-grp-horns', isOpen: true, children: ['m-cube-horn-1', 'm-cube-horn-2'] },
        ],
      },
      {
        uuid: 'm-grp-rarm',
        isOpen: true,
        children: [
          'm-cube-arm',
          { uuid: 'm-grp-item', isOpen: true, children: [] },
        ],
      },
      { uuid: 'm-grp-cape', isOpen: true, children: ['m-cube-cape'] },
      {
        uuid: 'm-grp-head-dup',
        isOpen: true,
        children: [
          'm-cube-dup',
          { uuid: 'm-grp-follower', isOpen: true, children: [] },
        ],
      },
    ],
    textures: [
      { uuid: 'tex-skin', id: '0', name: 'skin.png', uv_width: 64, uv_height: 64, source: skinB64 },
      { uuid: 'tex-cape', id: '1', name: 'cape', uv_width: 64, uv_height: 32, source: capeB64 },
    ],
    animations: [
      {
        uuid: 'm-anim-pose',
        name: 'pose_combate',
        loop: 'hold',
        length: 0.4,
        snapping: 10,
        cpm_type: 'custom_pose',
        cpm_additive: false,
        cpm_layerCtrl: true,
        cpm_commandCtrl: true,
        cpm_priority: 2,
        cpm_order: 1,
        cpm_isProperty: false,
        cpm_group: '',
        cpm_layerDefault: 0,
        animators: {
          'm-grp-horns': {
            name: 'chifres',
            type: 'bone',
            keyframes: [
              { channel: 'rotation', time: 0, interpolation: 'catmullrom', data_points: [{ x: 0, y: 0, z: 0 }] },
              { channel: 'rotation', time: 0.2, interpolation: 'catmullrom', data_points: [{ x: 15, y: 20, z: 0 }] },
              { channel: 'rotation', time: 0.4, interpolation: 'catmullrom', data_points: [{ x: 5, y: 10, z: -5 }] },
              { channel: 'cpm_visibility', time: 0.1, interpolation: 'step', data_points: [{ cpm_visible: true }] },
            ],
          },
          'm-grp-rarm': {
            name: 'right_arm',
            type: 'bone',
            keyframes: [
              {
                channel: 'rotation',
                time: 0,
                interpolation: 'bezier',
                bezier_left_time: [-0.1, -0.1, -0.1],
                bezier_left_value: [0, 0, 0],
                bezier_right_time: [0.1, 0.1, 0.1],
                bezier_right_value: [10, 0, 0],
                data_points: [{ x: 0, y: 0, z: 0 }],
              },
              {
                channel: 'rotation',
                time: 0.4,
                interpolation: 'bezier',
                bezier_left_time: [-0.1, -0.1, -0.1],
                bezier_left_value: [-10, 0, 0],
                bezier_right_time: [0.1, 0.1, 0.1],
                bezier_right_value: [0, 0, 0],
                data_points: [{ x: -45, y: 0, z: 15 }],
              },
              { channel: 'cpm_color', time: 0, interpolation: 'linear', data_points: [{ x: 255, y: 0, z: 0 }] },
              { channel: 'cpm_color', time: 0.4, interpolation: 'linear', data_points: [{ x: 0, y: 255, z: 128 }] },
            ],
          },
        },
      },
      {
        uuid: 'm-anim-layer',
        name: 'efeito_molang',
        loop: 'loop',
        length: 0.3,
        snapping: 10,
        cpm_type: 'value_layer',
        cpm_additive: true,
        cpm_layerCtrl: true,
        cpm_commandCtrl: false,
        cpm_priority: 0,
        cpm_order: 0,
        cpm_isProperty: true,
        cpm_group: 'grupo_a',
        cpm_layerDefault: 0.5,
        animators: {
          'm-grp-horns': {
            name: 'chifres',
            type: 'bone',
            keyframes: [
              { channel: 'position', time: 0, interpolation: 'linear', data_points: [{ x: 'math.sin(query.anim_time * 90) * 2', y: 0, z: 0 }] },
              { channel: 'position', time: 0.3, interpolation: 'linear', data_points: [{ x: 'math.sin(query.anim_time * 90) * 2', y: 1.5, z: 0 }] },
            ],
          },
        },
      },
    ],
  };

  // 3) MODELO PRÉ-5.0 (Blockbench 4.8: grupos aninhados no outliner + inversão pré-5.0)
  const pre5Model = {
    meta: {
      format_version: '4.8',
      model_format: 'cpm',
      box_uv: true,
    },
    name: 'modelo_pre5',
    resolution: { width: 64, height: 64 },
    elements: [
      {
        uuid: 'p5-cube-1',
        type: 'cube',
        name: 'cabeca',
        from: [-4, 24, -4],
        to: [4, 32, 4],
        origin: [0, 24, 0],
        rotation: [0, 0, 0],
        uv_offset: [0, 0],
        visibility: true,
        export: true,
        faces: {
          north: { uv: [8, 8, 16, 16], texture: 0 },
          east: { uv: [0, 8, 8, 16], texture: 0 },
          south: { uv: [24, 8, 32, 16], texture: 0 },
          west: { uv: [16, 8, 24, 16], texture: 0 },
          up: { uv: [8, 0, 16, 8], texture: 0 },
          down: { uv: [16, 8, 24, 0], texture: 0 },
        },
      },
    ],
    outliner: [
      {
        uuid: 'p5-grp-head',
        name: 'head',
        origin: [0, 24, 0],
        rotation: [0, 0, 0],
        isOpen: true,
        export: true,
        children: ['p5-cube-1'],
      },
    ],
    textures: [
      { uuid: 'p5-tex', id: '0', name: 'skin', source: skinB64 },
    ],
    animations: [
      {
        uuid: 'p5-anim',
        name: 'pre5_pose',
        loop: 'loop',
        length: 0.2,
        snapping: 10,
        cpm_type: 'gesture',
        cpm_additive: true,
        animators: {
          'p5-grp-head': {
            name: 'head',
            keyframes: [
              { channel: 'position', time: 0, interpolation: 'linear', data_points: [{ x: 4, y: 2, z: 1 }] },
              { channel: 'rotation', time: 0, interpolation: 'linear', data_points: [{ x: 10, y: 20, z: 30 }] },
            ],
          },
        },
      },
    ],
  };

  // 4) MODELO TEXTURA EM DISCO (sem source base64, via relative_path)
  const diskTexModel = JSON.parse(JSON.stringify(smallModel));
  diskTexModel.name = 'modelo_disco';
  diskTexModel.textures = [
    { uuid: 'tex-skin', id: '0', name: 'skin', uv_width: 64, uv_height: 64, relative_path: 'skin_externa.png' },
  ];

  fs.writeFileSync(path.join(fixturesDir, 'modelo_pequeno.bbmodel'), JSON.stringify(smallModel, null, 2));
  fs.writeFileSync(path.join(fixturesDir, 'modelo_medio.bbmodel'), JSON.stringify(mediumModel, null, 2));
  fs.writeFileSync(path.join(fixturesDir, 'modelo_pre5.bbmodel'), JSON.stringify(pre5Model, null, 2));
  fs.writeFileSync(path.join(fixturesDir, 'modelo_disco.bbmodel'), JSON.stringify(diskTexModel, null, 2));
}

module.exports = {
  generateAllFixtures,
  createSolidPng,
};
