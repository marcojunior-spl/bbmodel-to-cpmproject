#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { performance } = require('perf_hooks');
const { readBbmodelFile, processTexturesStreaming, buildOutlinerTree, parseAnimations } = require('./src/bbmodel_reader');
const { convertBbmodelToCpm } = require('./src/cpm_converter');
const { StreamingZipWriter, writeCpmJsonEntries } = require('./src/cpm_writer');

function printHelp() {
  console.log(`Uso:
  node exportar.js <entrada.bbmodel> [saida] [opções]

Argumentos:
  entrada.bbmodel     Caminho do arquivo .bbmodel do Blockbench
  saida               Caminho ou nome do arquivo .cpmproject de saída (opcional; padrão: <entrada>.cpmproject)

Opções:
  -o, --out-dir <dir> Pasta de saída (combina com o nome de saída ou <entrada>.cpmproject)
  -v, --verbose       Modo detalhado (exibe etapas, estatísticas e todos os avisos)
      --validate      Modo de validação estrita (falha se houver avisos ou recursos não suportados)
      --json          Emite resultado estruturado em JSON no stdout (logs vão para stderr)
  -h, --help          Exibe esta ajuda
`);
}

function parseArgs(argv) {
  const opts = {
    input: null,
    output: null,
    outDir: null,
    verbose: false,
    validate: false,
    json: false,
    help: false,
  };

  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      opts.help = true;
    } else if (arg === '-v' || arg === '--verbose') {
      opts.verbose = true;
    } else if (arg === '--validate' || arg === '--strict') {
      opts.validate = true;
    } else if (arg === '--json') {
      opts.json = true;
    } else if (arg === '-o' || arg === '--out-dir') {
      if (i + 1 >= argv.length) {
        throw new Error(`Opção "${arg}" requer um diretório.`);
      }
      opts.outDir = argv[++i];
    } else if (arg.startsWith('--out-dir=')) {
      opts.outDir = arg.slice('--out-dir='.length);
    } else if (arg.startsWith('-')) {
      throw new Error(`Opção desconhecida: "${arg}". Use --help para ver as opções.`);
    } else {
      positional.push(arg);
    }
  }

  if (positional.length >= 1) opts.input = positional[0];
  if (positional.length >= 2) opts.output = positional[1];
  if (positional.length > 2) {
    throw new Error(`Argumentos posicionais em excesso: "${positional.slice(2).join(' ')}".`);
  }
  return opts;
}

function resolveOutputPath(inputPath, outputArg, outDir) {
  const inputBase = path.basename(inputPath, path.extname(inputPath));
  let fileNameOrPath = outputArg ? outputArg : `${inputBase}.cpmproject`;

  if (!fileNameOrPath.toLowerCase().endsWith('.cpmproject')) {
    // Se apontar para um diretório existente, usa o nome do arquivo de entrada dentro dele
    if (fs.existsSync(fileNameOrPath) && fs.statSync(fileNameOrPath).isDirectory()) {
      fileNameOrPath = path.join(fileNameOrPath, `${inputBase}.cpmproject`);
    } else {
      fileNameOrPath += '.cpmproject';
    }
  }

  if (outDir) {
    return path.resolve(outDir, path.basename(fileNameOrPath));
  }
  return path.resolve(fileNameOrPath);
}

/**
 * Obtém o pico de memória física (VmHWM no Linux) ou fallback para process.memoryUsage().rss.
 */
function readPeakMemoryBytes() {
  const mu = process.memoryUsage();
  let vmHwmBytes = null;
  try {
    if (process.platform === 'linux' && fs.existsSync('/proc/self/status')) {
      const status = fs.readFileSync('/proc/self/status', 'utf8');
      const m = status.match(/^VmHWM:\s+(\d+)\s+kB/m);
      if (m) vmHwmBytes = parseInt(m[1], 10) * 1024;
    }
  } catch (_) {}
  return {
    peakRssBytes: vmHwmBytes !== null ? Math.max(vmHwmBytes, mu.rss) : mu.rss,
    heapUsedBytes: mu.heapUsed,
    externalBytes: mu.external,
  };
}

function formatBytes(bytes) {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

async function runExport(opts) {
  const t0 = performance.now();
  const warnings = [];
  const inputPath = path.resolve(opts.input);
  const outputPath = resolveOutputPath(inputPath, opts.output, opts.outDir);

  if (!fs.existsSync(inputPath)) {
    throw new Error(`Arquivo de entrada não encontrado: "${inputPath}".`);
  }
  if (!fs.statSync(inputPath).isFile()) {
    throw new Error(`O caminho de entrada não é um arquivo: "${inputPath}".`);
  }

  const log = (msg) => {
    if (!opts.verbose) return;
    if (opts.json) console.error(`[INFO] ${msg}`);
    else console.log(`[INFO] ${msg}`);
  };

  log(`Lendo .bbmodel: ${inputPath}`);
  const { model, formatVersion } = await readBbmodelFile(inputPath);
  log(`Versão do formato .bbmodel: ${formatVersion} (model_format: ${model.meta.model_format})`);

  if (model.meta.model_format !== 'cpm') {
    warnings.push(`O projeto está no formato "${model.meta.model_format}" em vez de "cpm". Partes raiz podem exigir nomes padrão do CPM (head, body, left_arm, right_arm, left_leg, right_leg).`);
  }

  const zipWriter = opts.validate ? null : new StreamingZipWriter(outputPath);
  let peakRssDuringRun = readPeakMemoryBytes().peakRssBytes;
  const trackPeak = () => {
    const cur = readPeakMemoryBytes().peakRssBytes;
    if (cur > peakRssDuringRun) peakRssDuringRun = cur;
  };

  try {
    if (zipWriter) {
      await zipWriter.open();
    }

    const resolution = model.resolution || { width: 16, height: 16 };
    const isBackup = Boolean(model.meta.backup);

    log('Processando e validando texturas em passagem única...');
    const { sheetByUuid, texturesMeta } = await processTexturesStreaming(
      model.textures || [],
      {
        bbmodelPath: inputPath,
        formatVersion,
        isBackup,
        resolution,
        warnings,
      },
      async (sheet, pngBuffer, meta, info) => {
        log(`  Textura "${meta.name}" -> ${sheet.name}.png (${info.width}x${info.height}, uv=${meta.uv_width}x${meta.uv_height})`);
        if (zipWriter) {
          await zipWriter.addEntry(`${sheet.name}.png`, pngBuffer);
        }
        trackPeak();
      }
    );
    // Libera array bruto de texturas da árvore JSON carregada
    model.textures = [];
    trackPeak();

    log('Reconstruindo hierarquia do Outliner (grupos e cubos)...');
    const { allGroups, cubes } = buildOutlinerTree(model, texturesMeta, warnings);
    model.elements = [];
    model.groups = [];
    model.outliner = [];
    trackPeak();

    log('Normalizando animações e keyframes...');
    const animations = parseAnimations(model, allGroups, warnings);
    model.animations = [];
    trackPeak();

    log('Convertendo geometria, UVs e animações para CPM...');
    const converted = convertBbmodelToCpm({
      model,
      allGroups,
      cubes,
      animations,
      sheetByUuid,
      warnings,
      verbose: opts.verbose,
    });
    trackPeak();

    if (opts.validate && warnings.length > 0) {
      throw new Error(`Validação falhou com ${warnings.length} aviso(s):\n - ${warnings.join('\n - ')}`);
    }

    if (zipWriter) {
      log(`Gravando JSONs no stream ZIP: ${outputPath}`);
      await writeCpmJsonEntries(zipWriter, converted);
      await zipWriter.finalize();
      trackPeak();
    }

    const elapsedMs = performance.now() - t0;
    const memFinal = readPeakMemoryBytes();
    const peakMem = Math.max(peakRssDuringRun, memFinal.peakRssBytes);
    const outStat = opts.validate ? null : fs.statSync(outputPath);
    const outputSizeBytes = outStat ? outStat.size : 0;

    if (opts.json) {
      const payload = {
        status: 'ok',
        validatedOnly: Boolean(opts.validate),
        inputPath,
        outputPath: opts.validate ? null : outputPath,
        outputSizeBytes,
        stats: converted.stats,
        elapsedMs: Number(elapsedMs.toFixed(3)),
        peakRssBytes: peakMem,
        warnings,
      };
      console.log(JSON.stringify(payload));
    } else {
      if (warnings.length > 0) {
        console.warn(`\nAvisos (${warnings.length}):`);
        for (const w of warnings) {
          console.warn(`  [AVISO] ${w}`);
        }
      }

      if (opts.validate) {
        console.log(`\nValidação concluída sem erros: ${inputPath}`);
      } else {
        console.log(`\nExportação concluída com sucesso: ${outputPath} (${formatBytes(outputSizeBytes)})`);
      }
      console.log(`Resumo: ${converted.stats.groupsTotal} grupo(s), ${converted.stats.cubesTotal} cubo(s), ${converted.stats.texturesExported} textura(s), ${converted.stats.animationsTotal} animação(ões).`);
      console.log(`Tempo total: ${(elapsedMs / 1000).toFixed(3)}s | Pico de memória (RSS/VmHWM): ${formatBytes(peakMem)}`);
    }
    return { outputPath, outputSizeBytes, warnings, stats: converted.stats, elapsedMs, peakMem };
  } catch (err) {
    if (zipWriter) {
      await zipWriter.abort();
    }
    if (err && typeof err === 'object') {
      err.warnings = warnings;
      err.inputPath = inputPath;
      err.outputPath = opts.validate ? null : outputPath;
    }
    throw err;
  }
}

if (require.main === module) {
  (async () => {
    let wantJson = process.argv.includes('--json');
    try {
      const opts = parseArgs(process.argv.slice(2));
      wantJson = Boolean(opts.json);
      if (opts.help || !opts.input) {
        if (wantJson && !opts.help) {
          console.log(JSON.stringify({
            status: 'error',
            error: 'Arquivo de entrada .bbmodel não informado.',
            warnings: [],
          }));
          process.exit(1);
        }
        printHelp();
        process.exit(opts.help ? 0 : 1);
      }
      await runExport(opts);
    } catch (err) {
      if (wantJson) {
        const errPayload = {
          status: 'error',
          inputPath: err && err.inputPath ? err.inputPath : null,
          outputPath: err && err.outputPath ? err.outputPath : null,
          error: err && err.message ? err.message : String(err),
          warnings: Array.isArray(err && err.warnings) ? err.warnings : [],
        };
        console.log(JSON.stringify(errPayload));
      } else {
        console.error(`\n[ERRO] ${err.message}`);
      }
      process.exit(1);
    }
  })();
}

module.exports = {
  parseArgs,
  resolveOutputPath,
  runExport,
};
