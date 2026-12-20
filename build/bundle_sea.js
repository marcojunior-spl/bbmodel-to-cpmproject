#!/usr/bin/env node
'use strict';

/**
 * Empacotador CJS sem dependências externas para preparar o arquivo único
 * usado no build Node.js SEA (Single Executable Application).
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'build', 'dist-sea');
const BUNDLE_PATH = path.join(OUT_DIR, 'exportar_bundle.js');
const SEA_CONFIG_PATH = path.join(OUT_DIR, 'sea-config.json');

const SRC_MODULES = [
  'src/cpm_constants.js',
  'src/png_validator.js',
  'src/molang.js',
  'src/bb_shim.js',
  'src/bbmodel_reader.js',
  'src/cpm_converter.js',
  'src/cpm_writer.js',
];

function stripShebang(code) {
  return code.startsWith('#!') ? code.replace(/^#![^\r\n]*\r?\n/, '') : code;
}

function buildSeaBundle() {
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const chunks = [];
  chunks.push("'use strict';");
  chunks.push('const __embeddedModules = {};');
  chunks.push('const __embeddedCache = {};');
  chunks.push(`
function __resolveRelative(fromFile, req) {
  if (!req.startsWith('.')) return null;
  const fromDir = require('path').posix.dirname(fromFile);
  let target = require('path').posix.normalize(require('path').posix.join(fromDir, req));
  if (!target.endsWith('.js')) target += '.js';
  return target;
}
function __localRequire(fromFile) {
  return function(id) {
    const rel = __resolveRelative(fromFile, id);
    if (rel && Object.prototype.hasOwnProperty.call(__embeddedModules, rel)) {
      if (!Object.prototype.hasOwnProperty.call(__embeddedCache, rel)) {
        const mod = { exports: {} };
        __embeddedCache[rel] = mod;
        __embeddedModules[rel](mod.exports, __localRequire(rel), mod);
      }
      return __embeddedCache[rel].exports;
    }
    return require(id);
  };
}
`);

  for (const relPath of SRC_MODULES) {
    const absPath = path.join(ROOT, relPath);
    const source = stripShebang(fs.readFileSync(absPath, 'utf8'));
    chunks.push(`__embeddedModules[${JSON.stringify(relPath)}] = function(exports, require, module) {`);
    chunks.push(source);
    chunks.push('};');
  }

  const entrySource = stripShebang(fs.readFileSync(path.join(ROOT, 'exportar.js'), 'utf8'));
  chunks.push('__embeddedModules["exportar.js"] = function(exports, require, module) {');
  chunks.push(entrySource);
  chunks.push('};');
  chunks.push(`
const __mainMod = { exports: {} };
// Emula require.main === module dentro do wrapper SEA
const __entryRequire = __localRequire('exportar.js');
const __wrappedEntry = entryFn => entryFn(__mainMod.exports, __entryRequire, __mainMod);
`);

  // Substitui `if (require.main === module)` no entry para garantir execução em modo SEA
  const finalBody = chunks
    .join('\n')
    .replace(
      'if (require.main === module) {',
      'if (true) {'
    ) + '\n__wrappedEntry(__embeddedModules["exportar.js"]);\n';

  fs.writeFileSync(BUNDLE_PATH, finalBody, 'utf8');

  const seaConfig = {
    main: BUNDLE_PATH,
    output: path.join(OUT_DIR, 'sea-prep.blob'),
    disableExperimentalSEAWarning: true,
    useCodeCache: false,
  };
  fs.writeFileSync(SEA_CONFIG_PATH, JSON.stringify(seaConfig, null, 2), 'utf8');

  return { bundlePath: BUNDLE_PATH, seaConfigPath: SEA_CONFIG_PATH };
}

if (require.main === module) {
  const res = buildSeaBundle();
  console.log('Bundle SEA gerado em:', res.bundlePath);
  console.log('Config SEA gerada em:', res.seaConfigPath);
}

module.exports = { buildSeaBundle };
