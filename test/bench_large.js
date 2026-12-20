'use strict';

/**
 * Benchmark de estresse (Fase 3): gera um projeto .bbmodel grande com 2.000 cubos,
 * 100 grupos, 2 texturas grandes em base64 (2048x2048 e 1024x1024) e animações
 * densas, e executa `exportar.js` em processo isolado para medir o pico real de RAM.
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { createSolidPng } = require('./generate_fixtures');
const { readZipEntries } = require('./zip_reader');

function generateLargeBbmodel(destPath) {
  const skinBuf = createSolidPng(2048, 2048, 80, 120, 180, 255);
  const emissiveBuf = createSolidPng(1024, 1024, 255, 220, 100, 255);
  const skinUri = 'data:image/png;base64,' + skinBuf.toString('base64');
  const emisUri = 'data:image/png;base64,' + emissiveBuf.toString('base64');

  const elements = [];
  const groups = [];
  const outliner = [];
  const animators = {};

  const roots = [
    { uuid: 'root-head', name: 'head', origin: [0, 24, 0] },
    { uuid: 'root-body', name: 'body', origin: [0, 24, 0] },
    { uuid: 'root-larm', name: 'left_arm', origin: [5, 22, 0] },
    { uuid: 'root-rarm', name: 'right_arm', origin: [-5, 22, 0] },
  ];

  for (const r of roots) {
    groups.push({ uuid: r.uuid, name: r.name, origin: r.origin, rotation: [0, 0, 0], export: true, visibility: true });
    outliner.push({ uuid: r.uuid, isOpen: false, children: [] });
  }

  const numGroups = 100;
  const cubesPerGroup = 20; // 100 * 20 = 2.000 cubos

  for (let gIdx = 0; gIdx < numGroups; gIdx++) {
    const parentOutliner = outliner[gIdx % outliner.length];
    const gUuid = `lg-grp-${gIdx}`;
    const gName = `sub_osso_${gIdx}`;
    const ox = ((gIdx % 10) - 5) * 1.5;
    const oy = 12 + (gIdx % 12);
    const oz = ((gIdx % 5) - 2) * 1.5;

    groups.push({
      uuid: gUuid,
      name: gName,
      origin: [ox, oy, oz],
      rotation: [0, (gIdx * 7) % 45, 0],
      export: true,
      visibility: true,
    });

    const gOut = { uuid: gUuid, isOpen: false, children: [] };
    parentOutliner.children.push(gOut);

    for (let cIdx = 0; cIdx < cubesPerGroup; cIdx++) {
      const cUuid = `lg-cube-${gIdx}-${cIdx}`;
      const fx = ox - 1 + (cIdx % 3);
      const fy = oy + (cIdx % 4);
      const fz = oz - 1;
      elements.push({
        uuid: cUuid,
        type: 'cube',
        name: `cubo_${gIdx}_${cIdx}`,
        from: [fx, fy, fz],
        to: [fx + 1, fy + 1, fz + 1],
        origin: [ox, oy, oz],
        rotation: cIdx % 5 === 0 ? [10, 0, -10] : [0, 0, 0],
        box_uv: false,
        visibility: true,
        export: true,
        faces: {
          north: { uv: [0, 0, 16, 16], texture: 0 },
          south: { uv: [16, 0, 32, 16], texture: 0 },
          east: { uv: [32, 0, 48, 16], texture: 0 },
          west: { uv: [48, 0, 64, 16], texture: 0 },
          up: { uv: [0, 16, 16, 32], texture: 0 },
          down: { uv: [16, 16, 32, 32], texture: 0 },
        },
      });
      gOut.children.push(cUuid);
    }

    if (gIdx < 40) {
      animators[gUuid] = {
        name: gName,
        type: 'bone',
        keyframes: [
          { channel: 'rotation', time: 0, interpolation: 'linear', data_points: [{ x: 0, y: 0, z: 0 }] },
          { channel: 'rotation', time: 1.0, interpolation: 'catmullrom', data_points: [{ x: 25, y: -15, z: 10 }] },
          { channel: 'rotation', time: 2.0, interpolation: 'linear', data_points: [{ x: 0, y: 0, z: 0 }] },
          { channel: 'position', time: 0, interpolation: 'linear', data_points: [{ x: 0, y: 0, z: 0 }] },
          { channel: 'position', time: 1.0, interpolation: 'linear', data_points: [{ x: 1, y: 2, z: -1 }] },
          { channel: 'position', time: 2.0, interpolation: 'linear', data_points: [{ x: 0, y: 0, z: 0 }] },
        ],
      };
    }
  }

  const bbmodel = {
    meta: { format_version: '5.0', model_format: 'cpm', box_uv: false },
    name: 'modelo_grande_estresse',
    resolution: { width: 2048, height: 2048 },
    elements,
    groups,
    outliner,
    textures: [
      { uuid: 'tex-skin', id: '0', name: 'skin', uv_width: 2048, uv_height: 2048, source: skinUri },
      { uuid: 'tex-cape', id: '1', name: 'cape', uv_width: 1024, uv_height: 1024, source: emisUri },
    ],
    animations: [
      {
        uuid: 'anim-large-1',
        name: 'danca_complexa',
        loop: 'loop',
        length: 2.0,
        snapping: 20,
        cpm_type: 'gesture',
        cpm_additive: true,
        cpm_layerCtrl: true,
        cpm_commandCtrl: false,
        cpm_priority: 0,
        cpm_order: 0,
        cpm_isProperty: false,
        cpm_group: '',
        cpm_layerDefault: 0,
        animators,
      },
    ],
  };

  fs.writeFileSync(destPath, JSON.stringify(bbmodel));
  return fs.statSync(destPath).size;
}

function runBenchmark() {
  const outDir = path.join(__dirname, 'out');
  fs.mkdirSync(outDir, { recursive: true });
  const bbPath = path.join(outDir, 'modelo_grande.bbmodel');
  const outPath = path.join(outDir, 'modelo_grande.cpmproject');
  const inputBytes = generateLargeBbmodel(bbPath);

  const stdout = execFileSync(
    process.execPath,
    [path.resolve(__dirname, '../exportar.js'), bbPath, outPath],
    { encoding: 'utf8' }
  );

  const zipBuf = fs.readFileSync(outPath);
  const entries = readZipEntries(zipBuf);
  const config = JSON.parse(entries.get('config.json').buffer.toString('utf8'));

  const memMatch = stdout.match(/Pico de memória \(RSS\/VmHWM\):\s*([\d.]+)\s*MB/);
  const timeMatch = stdout.match(/Tempo total:\s*([\d.]+)s/);

  return {
    inputMB: +(inputBytes / (1024 * 1024)).toFixed(2),
    outputMB: +(zipBuf.length / (1024 * 1024)).toFixed(2),
    elapsedSeconds: timeMatch ? Number(timeMatch[1]) : null,
    peakMemoryMB: memMatch ? Number(memMatch[1]) : null,
    elementsCount: config.elements.length,
    entries: Array.from(entries.keys()),
    rawStdout: stdout.trim(),
  };
}

if (require.main === module) {
  const res = runBenchmark();
  console.log(JSON.stringify(res, null, 2));
}

module.exports = { runBenchmark, generateLargeBbmodel };
