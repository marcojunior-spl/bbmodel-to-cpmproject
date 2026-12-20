'use strict';

const fs = require('fs');
const path = require('path');
const {
  BBGroup,
  BBCube,
  applyBbmodelCompatibility,
  compareVersions,
} = require('./bb_shim');
const { TEXTURE_SHEET_TYPES, MAX_TEX_SIZE } = require('./cpm_constants');
const { validatePngBuffer } = require('./png_validator');

/**
 * Decodifica uma data URL base64 para Buffer e libera referências intermediárias.
 */
function decodeDataUrl(dataUrl, texName) {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) {
    throw new Error(`Textura "${texName}": data URL malformada (sem vírgula separadora).`);
  }
  const header = dataUrl.slice(0, commaIdx).toLowerCase();
  if (!header.startsWith('data:image/png')) {
    throw new Error(`Textura "${texName}": apenas imagens PNG são suportadas (cabeçalho encontrado: "${header}").`);
  }
  if (!header.includes(';base64')) {
    throw new Error(`Textura "${texName}": data URL sem codificação base64.`);
  }
  const b64 = dataUrl.slice(commaIdx + 1);
  if (!b64) {
    throw new Error(`Textura "${texName}": conteúdo base64 vazio.`);
  }
  // Validação estrita de base64 (ignora espaços/quebras)
  const cleanB64 = b64.replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(cleanB64) || cleanB64.length % 4 !== 0) {
    throw new Error(`Textura "${texName}": base64 corrompido.`);
  }
  return Buffer.from(cleanB64, 'base64');
}

/**
 * Resolve o caminho de uma textura em disco seguindo:
 * 1) relative_path relativo ao diretório do .bbmodel
 * 2) fallback pré-4.10: relative_path relativo ao próprio caminho do .bbmodel como se fosse pasta
 * 3) path absoluto (se não for backup)
 */
function resolveDiskTexturePath(tex, bbmodelPath, formatVersion, isBackup) {
  const candidates = [];
  const bbDir = path.dirname(bbmodelPath);

  if (tex.relative_path) {
    const rel = String(tex.relative_path);
    const normalizedRel = rel.replace(/\\/g, '/');
    const relWithoutLeadingSlash = normalizedRel.startsWith('/') ? normalizedRel.slice(1) : normalizedRel;

    if (compareVersions(formatVersion, '<', '4.10')) {
      // Pré-4.10: Blockbench salvava relativo ao arquivo .bbmodel como se fosse diretório;
      // testar o fallback direto no arquivo e também no diretório pai
      candidates.push(path.resolve(bbmodelPath, relWithoutLeadingSlash));
      candidates.push(path.resolve(bbDir, relWithoutLeadingSlash));
    } else {
      candidates.push(path.resolve(bbDir, relWithoutLeadingSlash));
      candidates.push(path.resolve(bbmodelPath, relWithoutLeadingSlash));
    }
  }

  if (tex.path && !isBackup) {
    candidates.push(path.resolve(bbDir, String(tex.path)));
  }

  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return { tried: candidates };
}

/**
 * Processa as texturas do .bbmodel em passagem única:
 * decodifica/valida cada textura editável uma vez, envia para o callback `onPngTexture(sheet, pngBuf, texMeta)`
 * e limpa `tex.source` imediatamente para liberar memória.
 */
async function processTexturesStreaming(rawTextures, ctx, onPngTexture) {
  const { bbmodelPath, formatVersion, isBackup, resolution, warnings } = ctx;
  const texCount = rawTextures.length;
  const sheetByUuid = new Map();
  const texturesMeta = [];

  for (let i = 0; i < texCount; i++) {
    const raw = rawTextures[i] || {};
    const texName = String(raw.name || `texture_${i}`);
    const texUuid = String(raw.uuid || `tex_${i}`);
    const uvWidth = raw.uv_width !== undefined ? Number(raw.uv_width) : (resolution.width || 16);
    const uvHeight = raw.uv_height !== undefined ? Number(raw.uv_height) : (resolution.height || 16);

    texturesMeta.push({ uuid: texUuid, id: String(raw.id ?? i), name: texName, uv_width: uvWidth, uv_height: uvHeight });

    // Determinar TextureSheetType (BlockbenchExport.java linhas 128-155)
    let matchedSheet = null;
    if (texCount === 1) {
      matchedSheet = TEXTURE_SHEET_TYPES[0]; // SKIN
    } else {
      const lower = texName.toLowerCase();
      for (const tst of TEXTURE_SHEET_TYPES) {
        if (lower === tst.name || lower === `${tst.name}.png`) {
          matchedSheet = tst;
          break;
        }
      }
      if (!matchedSheet) {
        warnings.push(`Textura ignorada (nome não reconhecido pelo CPM): "${texName}".`);
        raw.source = null;
        continue;
      }
    }

    sheetByUuid.set(matchedSheet.key, {
      sheet: matchedSheet,
      texId: texUuid,
      texName,
      uv_width: uvWidth,
      uv_height: uvHeight,
    });

    if (matchedSheet.editable) {
      let pngBuffer = null;
      if (typeof raw.source === 'string' && raw.source.startsWith('data:')) {
        pngBuffer = decodeDataUrl(raw.source, texName);
      } else {
        const resolved = resolveDiskTexturePath(raw, bbmodelPath, formatVersion, isBackup);
        if (typeof resolved === 'string') {
          pngBuffer = await fs.promises.readFile(resolved);
        } else {
          const pathsMsg = resolved.tried.length > 0 ? ` Caminhos tentados: ${resolved.tried.join(', ')}` : ' Sem source embutido nem relative_path/path.';
          throw new Error(`Textura "${texName}" (${matchedSheet.name}) não encontrada em base64 nem em disco.${pathsMsg}`);
        }
      }

      // Libera a string base64 imediatamente da estrutura de entrada
      raw.source = null;

      const info = await validatePngBuffer(pngBuffer, texName);
      if (info.width > MAX_TEX_SIZE || info.height > MAX_TEX_SIZE) {
        warnings.push(`Textura "${texName}" excede o limite recomendado do CPM (${info.width}x${info.height} > ${MAX_TEX_SIZE}px).`);
      }

      // Atualiza uv_width/uv_height caso ausente em .bbmodel pré-4.9
      const metaEntry = sheetByUuid.get(matchedSheet.key);
      if (raw.uv_width === undefined && compareVersions(formatVersion, '<', '4.9')) {
        metaEntry.uv_width = resolution.width || info.width;
        metaEntry.uv_height = resolution.height || info.height;
      }

      await onPngTexture(matchedSheet, pngBuffer, metaEntry, info);
      // Libera referência do buffer PNG logo após escrever no stream
      pngBuffer = null;
    } else {
      raw.source = null;
    }
  }

  return { sheetByUuid, texturesMeta };
}

/**
 * Reconstrói a hierarquia de Group / Cube / Outliner (suporta 5.0+ e pré-5.0).
 */
function buildOutlinerTree(model, texturesMeta, warnings) {
  const formatVersion = String(model.meta.format_version || '0.0');
  const defaultBoxUv = model.meta.box_uv !== undefined
    ? Boolean(model.meta.box_uv)
    : model.meta.model_format === 'cpm';

  const nodeByUuid = new Map();
  const cubes = [];
  const groups = [];

  for (const rawEl of (model.elements || [])) {
    if (!rawEl || typeof rawEl !== 'object') continue;
    const elType = rawEl.type || 'cube';
    if (elType !== 'cube') {
      warnings.push(`Elemento não suportado ignorado (tipo "${elType}", nome "${rawEl.name || rawEl.uuid || '?'}").`);
      continue;
    }
    const cube = new BBCube(rawEl, defaultBoxUv, texturesMeta);
    cubes.push(cube);
    if (cube.uuid) nodeByUuid.set(cube.uuid, cube);
  }

  // Blockbench 5.0+: grupos separados em model.groups
  for (const rawGrp of (model.groups || [])) {
    if (!rawGrp || typeof rawGrp !== 'object') continue;
    const grp = new BBGroup(rawGrp);
    groups.push(grp);
    if (grp.uuid) nodeByUuid.set(grp.uuid, grp);
  }

  const rootChildren = [];
  const handled = new Set();

  function iterateOutliner(list, saveArray, parentNode) {
    if (!Array.isArray(list)) return;
    for (const item of list) {
      if (typeof item === 'string') {
        const obj = nodeByUuid.get(item);
        if (obj) {
          handled.add(item);
          obj.parent = parentNode;
          saveArray.push(obj);
        }
      } else if (item && typeof item === 'object') {
        let obj = item.uuid ? nodeByUuid.get(item.uuid) : null;
        if (item.uuid) handled.add(item.uuid);

        // Suporte a grupos legados (pré-5.0): objeto inline dentro do outliner com `name`
        if (item.name !== undefined) {
          if (obj && obj.isGroup) {
            obj.extend(item);
          } else {
            obj = new BBGroup(item);
            groups.push(obj);
            if (obj.uuid) nodeByUuid.set(obj.uuid, obj);
          }
        }
        if (!obj) {
          warnings.push(`Nó órfão no outliner ignorado (uuid=${item.uuid || '?'}).`);
          continue;
        }
        obj.parent = parentNode;
        obj.isOpen = Boolean(item.isOpen);
        saveArray.push(obj);

        const nested = Array.isArray(item.children) ? item.children : (Array.isArray(item.content) ? item.content : null);
        if (nested && obj.isGroup) {
          obj.children = [];
          iterateOutliner(nested, obj.children, obj);
        }
      }
    }
  }

  iterateOutliner(model.outliner || [], rootChildren, 'root');

  // Qualquer grupo/cubo fora do outliner vai para a raiz (outliner.js linhas 211-221)
  for (const grp of groups) {
    if (!handled.has(grp.uuid)) {
      grp.parent = 'root';
      rootChildren.push(grp);
    }
  }
  for (const cube of cubes) {
    if (!handled.has(cube.uuid)) {
      cube.parent = 'root';
      rootChildren.push(cube);
    }
  }

  // getAllGroups(): travessia pré-ordem em profundidade a partir de Outliner.root
  const allGroups = [];
  function collectGroups(arr) {
    for (const node of arr) {
      if (node && node.isGroup) {
        allGroups.push(node);
        collectGroups(node.children);
      }
    }
  }
  collectGroups(rootChildren);

  return {
    allGroups,
    cubes,
    groups,
    rootChildren,
    formatVersion,
  };
}

/**
 * Normaliza animações e animators a partir do JSON do .bbmodel (animation.js).
 */
function parseAnimations(model, groups, warnings) {
  const result = [];
  const groupByLowerName = new Map();
  for (const g of groups) {
    if (!groupByLowerName.has(g.name.toLowerCase())) {
      groupByLowerName.set(g.name.toLowerCase(), g);
    }
  }

  for (const rawAnim of (model.animations || [])) {
    if (!rawAnim || typeof rawAnim !== 'object') continue;
    const isCpmFormat = model.meta.model_format === 'cpm';
    const anim = {
      name: rawAnim.name !== undefined ? String(rawAnim.name) : '',
      uuid: rawAnim.uuid || '',
      loop: ['once', 'loop', 'hold'].includes(rawAnim.loop) ? rawAnim.loop : 'once',
      length: typeof rawAnim.length === 'number' ? rawAnim.length : 0,
      snapping: Math.min(Math.max(typeof rawAnim.snapping === 'number' ? rawAnim.snapping : 24, 10), 500),
      // Propriedades CPM (CPMCodec.java)
      cpm_type: rawAnim.cpm_type !== undefined ? rawAnim.cpm_type : (isCpmFormat ? 'custom_pose' : undefined),
      cpm_additive: rawAnim.cpm_additive !== undefined ? Boolean(rawAnim.cpm_additive) : true,
      cpm_layerCtrl: rawAnim.cpm_layerCtrl !== undefined ? Boolean(rawAnim.cpm_layerCtrl) : true,
      cpm_commandCtrl: Boolean(rawAnim.cpm_commandCtrl),
      cpm_priority: rawAnim.cpm_priority !== undefined ? Number(rawAnim.cpm_priority) || 0 : 0,
      cpm_order: rawAnim.cpm_order !== undefined ? Number(rawAnim.cpm_order) || 0 : 0,
      cpm_isProperty: Boolean(rawAnim.cpm_isProperty),
      cpm_group: rawAnim.cpm_group !== undefined ? String(rawAnim.cpm_group) : '',
      cpm_layerDefault: Array.isArray(rawAnim.cpm_layerDefault)
        ? (Number(rawAnim.cpm_layerDefault[0]) || 0)
        : (Number(rawAnim.cpm_layerDefault) || 0),
      animators: new Map(),
    };

    const rawAnimators = rawAnim.animators || rawAnim.bones || {};
    for (const key of Object.keys(rawAnimators)) {
      if (key === 'effects') continue;
      const bp = rawAnimators[key];
      if (!bp || typeof bp !== 'object') continue;
      if (bp.type && bp.type !== 'bone') continue;

      const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(key);
      let uuid = key;
      if (!isUuid) {
        const match = groupByLowerName.get(key.toLowerCase());
        if (match) uuid = match.uuid;
      }

      const boneAnim = {
        uuid,
        name: bp.name || key,
        rotation_global: Boolean(bp.rotation_global),
        position: [],
        rotation: [],
        scale: [],
        cpm_visibility: [],
        cpm_color: [],
      };

      const rawKfs = Array.isArray(bp) ? bp : (bp.keyframes || []);
      for (const kf of rawKfs) {
        if (!kf || typeof kf !== 'object') continue;
        const channel = kf.channel || 'rotation';
        if (!boneAnim[channel]) {
          warnings.push(`Canal de keyframe desconhecido "${channel}" na animação "${anim.name}" (osso "${boneAnim.name}") ignorado.`);
          continue;
        }
        const dps = Array.isArray(kf.data_points) && kf.data_points.length > 0
          ? kf.data_points
          : [kf];
        boneAnim[channel].push({
          uuid: kf.uuid || '',
          channel,
          time: typeof kf.time === 'number' ? kf.time : 0,
          interpolation: kf.interpolation || 'linear',
          bezier_linked: kf.bezier_linked !== undefined ? Boolean(kf.bezier_linked) : true,
          bezier_left_time: Array.isArray(kf.bezier_left_time) ? kf.bezier_left_time : [-0.1, -0.1, -0.1],
          bezier_left_value: Array.isArray(kf.bezier_left_value) ? kf.bezier_left_value : [0, 0, 0],
          bezier_right_time: Array.isArray(kf.bezier_right_time) ? kf.bezier_right_time : [0.1, 0.1, 0.1],
          bezier_right_value: Array.isArray(kf.bezier_right_value) ? kf.bezier_right_value : [0, 0, 0],
          data_points: dps.map((dp) => ({
            x: dp.x,
            y: dp.y,
            z: dp.z,
            cpm_visible: dp.cpm_visible,
          })),
        });
      }

      boneAnim.hasTransform = (
        boneAnim.position.length > 0 ||
        boneAnim.rotation.length > 0 ||
        boneAnim.scale.length > 0 ||
        boneAnim.cpm_visibility.length > 0 ||
        boneAnim.cpm_color.length > 0
      );
      if (boneAnim.hasTransform) {
        anim.animators.set(uuid, boneAnim);
      }
    }
    result.push(anim);
  }
  return result;
}

/**
 * Lê e valida um arquivo .bbmodel do disco.
 */
async function readBbmodelFile(bbmodelPath) {
  let rawText;
  try {
    rawText = await fs.promises.readFile(bbmodelPath, 'utf8');
  } catch (err) {
    throw new Error(`Não foi possível ler o arquivo "${bbmodelPath}": ${err.message}`);
  }

  let model;
  try {
    model = JSON.parse(rawText);
  } catch (err) {
    throw new Error(`Arquivo .bbmodel inválido (JSON malformado em "${bbmodelPath}"): ${err.message}`);
  } finally {
    rawText = null;
  }

  if (!model || typeof model !== 'object' || !model.meta || typeof model.meta !== 'object') {
    throw new Error(`Arquivo "${bbmodelPath}" não é um .bbmodel válido (campo "meta" ausente).`);
  }

  const formatVersion = applyBbmodelCompatibility(model);
  return { model, formatVersion };
}

module.exports = {
  readBbmodelFile,
  processTexturesStreaming,
  buildOutlinerTree,
  parseAnimations,
};
