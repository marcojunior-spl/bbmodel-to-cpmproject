'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const { generateAllFixtures, createSolidPng } = require('./generate_fixtures');
const { runBenchmark } = require('./bench_large');
const { readZipEntries } = require('./zip_reader');
const { exportWithOfficialPlugin } = require('./official_plugin_runner');
const { runExport } = require('../exportar');

const ROOT = path.resolve(__dirname, '..');
const FIXTURES_DIR = path.join(__dirname, 'fixtures');
const OUT_DIR = path.join(__dirname, 'out');
const OFFICIAL_PLUGIN_CACHE = '/home/marco/.gemini/antigravity/brain/03d82dda-de46-4ca8-bb3b-6724a0da395f/scratch/cpm_plugin.js';

function approxEqual(a, b, eps = 1e-4) {
  return Math.abs(a - b) <= eps;
}

/**
 * Compara recursivamente dois JSONs ignorando `storeID` aleatório (normalizando por caminho/ordem)
 * e registra todas as diferenças encontradas.
 */
function diffJson(a, b, ctxPath, diffs) {
  if (typeof a === 'number' && typeof b === 'number') {
    if (!approxEqual(a, b)) {
      diffs.push(`${ctxPath}: número difere (${a} vs ${b})`);
    }
    return;
  }
  if (typeof a !== typeof b) {
    diffs.push(`${ctxPath}: tipo difere (${typeof a} [${JSON.stringify(a)}] vs ${typeof b} [${JSON.stringify(b)}])`);
    return;
  }
  if (a === null || b === null || typeof a !== 'object') {
    if (a !== b) {
      diffs.push(`${ctxPath}: valor difere (${JSON.stringify(a)} vs ${JSON.stringify(b)})`);
    }
    return;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b)) {
      diffs.push(`${ctxPath}: array vs objeto`);
      return;
    }
    if (a.length !== b.length) {
      diffs.push(`${ctxPath}: tamanho de array difere (${a.length} vs ${b.length})`);
    }
    const len = Math.min(a.length, b.length);
    for (let i = 0; i < len; i++) {
      diffJson(a[i], b[i], `${ctxPath}[${i}]`, diffs);
    }
    return;
  }

  const keysA = Object.keys(a).sort();
  const keysB = Object.keys(b).sort();
  for (const k of keysA) {
    if (!(k in b)) diffs.push(`${ctxPath}.${k}: presente apenas no standalone (${JSON.stringify(a[k])})`);
  }
  for (const k of keysB) {
    if (!(k in a)) diffs.push(`${ctxPath}.${k}: presente apenas no plugin oficial (${JSON.stringify(b[k])})`);
  }
  for (const k of keysA) {
    if (!(k in b)) continue;
    if (k === 'storeID') continue; // storeID é gerado aleatoriamente no plugin oficial
    diffJson(a[k], b[k], `${ctxPath}.${k}`, diffs);
  }
}

function normalizeStoreIdsToPath(cfg) {
  const idToPath = new Map();
  function walk(elems, prefix) {
    for (let i = 0; i < elems.length; i++) {
      const el = elems[i];
      const p = `${prefix}/${el.id || el.name || i}#${i}`;
      if (el.storeID !== undefined) idToPath.set(el.storeID, p);
      if (el.children) walk(el.children, p);
    }
  }
  walk(cfg.elements || [], 'root');
  return idToPath;
}

function compareCpmExports(standaloneEntries, officialEntries, label) {
  const diffs = [];
  const sKeys = Array.from(standaloneEntries.keys()).sort();
  const oKeys = Array.from(officialEntries.keys()).sort();

  const sNonAnim = sKeys.filter((k) => !k.startsWith('animations/'));
  const oNonAnim = oKeys.filter((k) => !k.startsWith('animations/'));
  if (JSON.stringify(sNonAnim) !== JSON.stringify(oNonAnim)) {
    diffs.push(`[${label}] Entradas não-animação diferem: standalone=${JSON.stringify(sNonAnim)} vs oficial=${JSON.stringify(oNonAnim)}`);
  }

  const sCfg = JSON.parse(standaloneEntries.get('config.json').buffer.toString('utf8'));
  const oCfg = JSON.parse(officialEntries.get('config.json').buffer.toString('utf8'));
  diffJson(sCfg, oCfg, `${label}/config.json`, diffs);

  // Verifica storeID refs de copyTransform por caminho lógico
  const sMap = normalizeStoreIdsToPath(sCfg);
  const oMap = normalizeStoreIdsToPath(oCfg);

  if (standaloneEntries.has('description.json') && officialEntries.has('description.json')) {
    const sDesc = JSON.parse(standaloneEntries.get('description.json').buffer.toString('utf8'));
    const oDesc = JSON.parse(officialEntries.get('description.json').buffer.toString('utf8'));
    diffJson(sDesc, oDesc, `${label}/description.json`, diffs);
  }

  // Compara animações casando por (name, loop, additive, frames.length) já que UUID no nome de arquivo é aleatório
  const parseAnims = (entries, idMap) => entries
    .filter(([k]) => k.startsWith('animations/'))
    .map(([k, v]) => {
      const json = JSON.parse(v.buffer.toString('utf8'));
      const normFrames = (json.frames || []).map((f) => ({
        components: (f.components || []).map((c) => ({
          ...c,
          storeID: idMap.get(c.storeID) || `RAW:${c.storeID}`,
        })).sort((x, y) => String(x.storeID).localeCompare(String(y.storeID))),
      }));
      return { file: k, json: { ...json, frames: normFrames } };
    })
    .sort((a, b) => `${a.json.name}|${a.json.loop}|${a.json.duration}`.localeCompare(`${b.json.name}|${b.json.loop}|${b.json.duration}`));

  const sAnims = parseAnims(Array.from(standaloneEntries.entries()), sMap);
  const oAnims = parseAnims(Array.from(officialEntries.entries()), oMap);
  if (sAnims.length !== oAnims.length) {
    diffs.push(`[${label}] Quantidade de arquivos de animação difere: ${sAnims.length} vs ${oAnims.length}`);
  }
  const animLen = Math.min(sAnims.length, oAnims.length);
  for (let i = 0; i < animLen; i++) {
    diffJson(sAnims[i].json, oAnims[i].json, `${label}/animations[${i}](${sAnims[i].json.name})`, diffs);
  }

  return diffs;
}

async function runTests() {
  fs.rmSync(OUT_DIR, { recursive: true, force: true });
  fs.mkdirSync(OUT_DIR, { recursive: true });
  generateAllFixtures(FIXTURES_DIR);

  let passed = 0;
  const ok = (msg) => { passed++; console.log(`  [PASS] ${msg}`); };

  console.log('=== 1. Exportação CLI e Validação Estrutural ===');

  // Modelo pequeno via CLI
  const smallOut = path.join(OUT_DIR, 'modelo_pequeno.cpmproject');
  const smallCliOut = execFileSync('node', [path.join(ROOT, 'exportar.js'), path.join(FIXTURES_DIR, 'modelo_pequeno.bbmodel'), smallOut, '-v'], { encoding: 'utf8' });
  assert(smallCliOut.includes('Exportação concluída com sucesso'), 'CLI modelo pequeno deve concluir');
  assert(smallCliOut.includes('Pico de memória'), 'CLI deve reportar pico de memória');
  const smallEntries = readZipEntries(fs.readFileSync(smallOut));
  assert(smallEntries.has('config.json'), 'modelo_pequeno precisa de config.json');
  assert(smallEntries.has('skin.png'), 'modelo_pequeno precisa de skin.png');
  const smallCfg = JSON.parse(smallEntries.get('config.json').buffer.toString('utf8'));
  assert.strictEqual(smallCfg.version, 1);
  assert.strictEqual(smallCfg.elements.length, 6);
  ok('modelo_pequeno.bbmodel exportado via CLI com estrutura válida');

  // Modelo médio via CLI (--out-dir)
  const medOut = path.join(OUT_DIR, 'modelo_medio.cpmproject');
  execFileSync('node', [path.join(ROOT, 'exportar.js'), path.join(FIXTURES_DIR, 'modelo_medio.bbmodel'), 'modelo_medio', '--out-dir', OUT_DIR], { encoding: 'utf8' });
  const medEntries = readZipEntries(fs.readFileSync(medOut));
  assert(medEntries.has('config.json') && medEntries.has('skin.png') && medEntries.has('cape.png') && medEntries.has('description.json'));
  const medCfg = JSON.parse(medEntries.get('config.json').buffer.toString('utf8'));
  assert.strictEqual(medCfg.skinSize.x, 1024, 'UV Decimal Fixer deve escalar skinSize para 1024 (64 * 16)');
  assert.strictEqual(medCfg.hideHeadIfSkull, false);
  assert.strictEqual(medCfg.removeBedOffset, true);
  assert.strictEqual(medCfg.enableInvisGlow, true);
  assert.strictEqual(medCfg.modelId, 'modelo_medio_id');
  assert(medCfg.elements.some((e) => e.id === 'head' && e.dup === true), 'Deve conter head duplicado (head_dup)');
  assert(medCfg.elements.some((e) => e.id === 'cape' && e.customPart === true), 'Deve conter customPart cape');
  ok('modelo_medio.bbmodel exportado com UV Decimal Fixer, cape, head_dup, copyTransform, itemRenderer e animações');

  // Modelo pré-5.0
  const pre5Out = path.join(OUT_DIR, 'modelo_pre5.cpmproject');
  await runExport({ input: path.join(FIXTURES_DIR, 'modelo_pre5.bbmodel'), output: pre5Out, verbose: false, validate: false });
  const pre5Entries = readZipEntries(fs.readFileSync(pre5Out));
  const pre5AnimKeys = Array.from(pre5Entries.keys()).filter((k) => k.startsWith('animations/'));
  assert.strictEqual(pre5AnimKeys.length, 1);
  const pre5Anim = JSON.parse(pre5Entries.get(pre5AnimKeys[0]).buffer.toString('utf8'));
  // No .bbmodel pré-5.0: pos=(4,2,1) -> compat inverte x para (-4,2,1) -> CPM export inverte x,y para (4,-2,1)
  assert.strictEqual(pre5Anim.frames[0].components[0].pos.x, 4);
  assert.strictEqual(pre5Anim.frames[0].components[0].pos.y, -2);
  assert.strictEqual(pre5Anim.frames[0].components[0].pos.z, 1);
  // No .bbmodel pré-5.0: rot=(10,20,30) -> compat inverte x,y para (-10,-20,30) -> CPM export inverte x,y para (10,20,30)
  assert.strictEqual(pre5Anim.frames[0].components[0].rotation.x, 10);
  assert.strictEqual(pre5Anim.frames[0].components[0].rotation.y, 20);
  assert.strictEqual(pre5Anim.frames[0].components[0].rotation.z, 30);
  ok('modelo_pre5.bbmodel (pré-5.0) tratado com desinversão de keyframes e grupos aninhados');

  // Textura externa em disco
  const diskOut = path.join(OUT_DIR, 'modelo_disco.cpmproject');
  await runExport({ input: path.join(FIXTURES_DIR, 'modelo_disco.bbmodel'), output: diskOut, verbose: false, validate: false });
  const diskEntries = readZipEntries(fs.readFileSync(diskOut));
  assert(diskEntries.has('skin.png'), 'Deve carregar textura externa via relative_path');
  ok('modelo_disco.bbmodel carregou textura externa em disco com sucesso');

  // Regressão Elytra (elytra_left e elytra_right devem resultar em rotation {x:0, y:0, z:0})
  const elytraBbPath = path.join(OUT_DIR, 'elytra_test.bbmodel');
  const elytraOut = path.join(OUT_DIR, 'elytra_test.cpmproject');
  const elytraModel = {
    meta: { format_version: '5.0', model_format: 'cpm', box_uv: true },
    name: 'elytra_test',
    resolution: { width: 64, height: 64 },
    elements: [],
    groups: [
      { uuid: 'e-left', name: 'elytra_left', origin: [-5, 24, 2], rotation: [-15, 0, -15], export: true },
      { uuid: 'e-right', name: 'elytra_right', origin: [5, 24, 2], rotation: [-15, 0, 15], export: true },
    ],
    outliner: [
      { uuid: 'e-left', isOpen: true, children: [] },
      { uuid: 'e-right', isOpen: true, children: [] },
    ],
    textures: [
      {
        uuid: 'tex-skin',
        id: '0',
        name: 'skin',
        uv_width: 64,
        uv_height: 64,
        source: 'data:image/png;base64,' + createSolidPng(64, 64, 40, 120, 200, 255).toString('base64'),
      },
    ],
    animations: [],
  };
  fs.writeFileSync(elytraBbPath, JSON.stringify(elytraModel));
  await runExport({ input: elytraBbPath, output: elytraOut, verbose: false, validate: false });
  const elytraEntries = readZipEntries(fs.readFileSync(elytraOut));
  const elytraCfg = JSON.parse(elytraEntries.get('config.json').buffer.toString('utf8'));
  const elLeft = elytraCfg.elements.find((e) => e.id === 'elytra_left');
  const elRight = elytraCfg.elements.find((e) => e.id === 'elytra_right');
  assert.deepStrictEqual(elLeft.pos, { x: 0, y: 0, z: 0 });
  assert.deepStrictEqual(elLeft.rotation, { x: 0, y: 0, z: 0 });
  assert.deepStrictEqual(elRight.pos, { x: 0, y: 0, z: 0 });
  assert.deepStrictEqual(elRight.rotation, { x: 0, y: 0, z: 0 });
  ok('elytra_left e elytra_right exportam com pos e rotation zerados');

  console.log('\n=== 2. Comparação Direta com o Plugin Oficial (cpm_plugin.js) ===');
  if (fs.existsSync(OFFICIAL_PLUGIN_CACHE)) {
    const offElytra = await exportWithOfficialPlugin(OFFICIAL_PLUGIN_CACHE, elytraBbPath);
    const diffsElytra = compareCpmExports(elytraEntries, offElytra, 'elytra_test');
    assert.strictEqual(diffsElytra.length, 0, `Diferenças em elytra_test:\n${diffsElytra.join('\n')}`);
    ok('elytra_test: saída 100% equivalente ao plugin oficial cpm_plugin.js');
    const offSmall = await exportWithOfficialPlugin(OFFICIAL_PLUGIN_CACHE, path.join(FIXTURES_DIR, 'modelo_pequeno.bbmodel'));
    const diffsSmall = compareCpmExports(smallEntries, offSmall, 'modelo_pequeno');
    if (diffsSmall.length === 0) {
      ok('modelo_pequeno: saída 100% equivalente ao plugin oficial cpm_plugin.js');
    } else {
      console.log('  [DIFF modelo_pequeno]', diffsSmall);
      throw new Error(`Diferenças inesperadas em modelo_pequeno:\n${diffsSmall.join('\n')}`);
    }

    const offMed = await exportWithOfficialPlugin(OFFICIAL_PLUGIN_CACHE, path.join(FIXTURES_DIR, 'modelo_medio.bbmodel'));
    const diffsMed = compareCpmExports(medEntries, offMed, 'modelo_medio');
    console.log(`  [INFO] Diferenças encontradas em modelo_medio vs plugin oficial (${diffsMed.length}):`);
    for (const d of diffsMed) console.log(`    - ${d}`);
    // Verifica que todas as diferenças pertencem apenas às 3 divergências conhecidas e documentadas:
    // 1) chifre_esq_ponta_r1 (igualdade por valor vs referência === no GWT do plugin oficial)
    // 2) removeArmorOffset (plugin oficial lê default true e não lê pd.removeArmorOffset no ProjectData())
    // 3) efeito_molang (plugin oficial não atualiza Timeline.time no bake -> query.anim_time fica 0)
    const unexpectedDiffs = diffsMed.filter((d) =>
      !d.includes('elements[0].children[1].children') &&
      !d.includes('removeArmorOffset') &&
      !d.includes('animations[1]($value$efeito_molang)')
    );
    assert.strictEqual(
      unexpectedDiffs.length,
      0,
      `Diferenças inesperadas em modelo_medio:\n${unexpectedDiffs.join('\n')}`
    );
    ok('modelo_medio: zero diferenças inesperadas (apenas as 3 divergências documentadas contra GWT/cpm_plugin.js)');
  } else {
    console.log('  [SKIP] Cache do cpm_plugin.js não encontrado para comparação ao vivo.');
  }

  console.log('\n=== 3. Testes de Erros Claros e Modo de Validação ===');

  // 3a) Arquivo inexistente
  await assert.rejects(
    () => runExport({ input: path.join(FIXTURES_DIR, 'nao_existe.bbmodel'), output: path.join(OUT_DIR, 'x.cpmproject') }),
    /Arquivo de entrada não encontrado/
  );
  ok('Erro claro para arquivo inexistente');

  // 3b) JSON inválido
  const badJsonPath = path.join(OUT_DIR, 'invalido.bbmodel');
  fs.writeFileSync(badJsonPath, '{ quebrado');
  await assert.rejects(
    () => runExport({ input: badJsonPath, output: path.join(OUT_DIR, 'bad.cpmproject') }),
    /JSON malformado/
  );
  ok('Erro claro para JSON inválido');

  // 3c) Textura PNG corrompida (CRC adulterado)
  const badPngBuf = createSolidPng(16, 16, 10, 20, 30, 255);
  badPngBuf[badPngBuf.length - 1] ^= 0xff; // corrompe CRC do IEND
  const badPngModel = JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, 'modelo_pequeno.bbmodel'), 'utf8'));
  badPngModel.textures[0].source = 'data:image/png;base64,' + badPngBuf.toString('base64');
  const badPngPath = path.join(OUT_DIR, 'png_corrompido.bbmodel');
  fs.writeFileSync(badPngPath, JSON.stringify(badPngModel));
  await assert.rejects(
    () => runExport({ input: badPngPath, output: path.join(OUT_DIR, 'badpng.cpmproject') }),
    /CRC corrompido/
  );
  assert(!fs.existsSync(path.join(OUT_DIR, 'badpng.cpmproject')), 'Arquivo parcial não deve restar após erro');
  ok('Erro claro para textura PNG corrompida sem deixar arquivo parcial');

  // 3d) Textura em disco ausente
  const missingDiskModel = JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, 'modelo_disco.bbmodel'), 'utf8'));
  missingDiskModel.textures[0].relative_path = 'nao_existe_tex.png';
  const missingDiskPath = path.join(OUT_DIR, 'tex_ausente.bbmodel');
  fs.writeFileSync(missingDiskPath, JSON.stringify(missingDiskModel));
  await assert.rejects(
    () => runExport({ input: missingDiskPath, output: path.join(OUT_DIR, 'missingtex.cpmproject') }),
    /não encontrada em base64 nem em disco/
  );
  ok('Erro claro para textura externa ausente');

  // 3e) Expressão Molang não suportada + recurso não suportado (mesh) no modo --validate
  const warnModel = JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, 'modelo_pequeno.bbmodel'), 'utf8'));
  warnModel.elements.push({ uuid: 'mesh-1', type: 'mesh', name: 'malha_3d' });
  warnModel.animations[0].animators['grp-sub'].keyframes[0].data_points[0].x = 'query.unknown_var * 2';
  const warnPath = path.join(OUT_DIR, 'warnings.bbmodel');
  fs.writeFileSync(warnPath, JSON.stringify(warnModel));
  const warnRes = await runExport({ input: warnPath, output: path.join(OUT_DIR, 'warn_ok.cpmproject'), validate: false });
  assert(warnRes.warnings.some((w) => w.includes('malha_3d') && w.includes('mesh')), 'Deve avisar sobre mesh não suportado');
  assert(warnRes.warnings.some((w) => w.includes('acenar') && w.includes('peitoral') && w.includes('0s')), 'Deve avisar sobre Molang não suportado com animação, osso e timestamp');
  await assert.rejects(
    () => runExport({ input: warnPath, validate: true }),
    /Validação falhou com 2 aviso\(s\)/
  );
  ok('Warnings claros para recurso sem suporte (mesh) e Molang complexo + falha estrita em --validate');

  // 3f) Saída estruturada --json (sucesso + --verbose e erro + --validate)
  const jsonOutPath = path.join(OUT_DIR, 'json_ok.cpmproject');
  const jsonOkProc = spawnSync(
    process.execPath,
    [path.join(ROOT, 'exportar.js'), path.join(FIXTURES_DIR, 'modelo_pequeno.bbmodel'), jsonOutPath, '--verbose', '--json'],
    { encoding: 'utf8' }
  );
  assert.strictEqual(jsonOkProc.status, 0, `--json deve retornar exit 0 no sucesso (stderr: ${jsonOkProc.stderr})`);
  assert(jsonOkProc.stderr.includes('[INFO]'), 'Logs --verbose devem ir para stderr em --json');
  const parsedOk = JSON.parse(jsonOkProc.stdout.trim());
  assert.strictEqual(parsedOk.status, 'ok');
  assert.strictEqual(parsedOk.validatedOnly, false);
  assert.strictEqual(parsedOk.outputPath, jsonOutPath);
  assert(parsedOk.outputSizeBytes > 0);
  assert.strictEqual(parsedOk.stats.cubesTotal, 3);
  assert(Array.isArray(parsedOk.warnings));

  const jsonErrProc = spawnSync(
    process.execPath,
    [path.join(ROOT, 'exportar.js'), warnPath, '--validate', '--json'],
    { encoding: 'utf8' }
  );
  assert.strictEqual(jsonErrProc.status, 1, '--json --validate com avisos deve retornar exit 1');
  const parsedErr = JSON.parse(jsonErrProc.stdout.trim());
  assert.strictEqual(parsedErr.status, 'error');
  assert(parsedErr.error.includes('Validação falhou'));
  assert.strictEqual(parsedErr.warnings.length, 2);
  ok('Modo --json validado para sucesso (com logs em stderr) e erro estruturado');

  console.log('\n=== 4. Benchmark de Memória e Streaming (Projeto Grande Sintético) ===');
  const bench = runBenchmark();
  console.log(`  [BENCH] Entrada: ${bench.inputMB} MB | Saída ZIP: ${bench.outputMB} MB | Tempo: ${bench.elapsedSeconds}s | Pico RSS/VmHWM: ${bench.peakMemoryMB} MB`);
  assert(bench.peakMemoryMB !== null && bench.peakMemoryMB < 250, `Pico de memória acima do esperado: ${bench.peakMemoryMB} MB`);
  assert(bench.entries.includes('config.json') && bench.entries.includes('skin.png') && bench.entries.includes('cape.png'), 'Arquivos essenciais presentes no ZIP do benchmark');
  ok(`Projeto grande (2.000 cubos, 100 grupos, PNGs 2048x2048 + 1024x1024) exportado em ${bench.elapsedSeconds}s com pico de ${bench.peakMemoryMB} MB`);

  console.log(`\nTodos os ${passed} blocos de teste passaram!`);
}

runTests().catch((err) => {
  console.error('\n[FALHA NOS TESTES]', err);
  process.exit(1);
});
