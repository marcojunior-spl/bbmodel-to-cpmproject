'use strict';

const zlib = require('zlib');

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// Tabela CRC32 IEEE 802.3 pré-computada (usada para PNG e ZIP)
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf, initial = 0) {
  let c = (initial ^ 0xffffffff) >>> 0;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * Calcula canais por pixel a partir do colorType do IHDR PNG.
 */
function getChannelCount(colorType) {
  switch (colorType) {
    case 0: return 1; // Grayscale
    case 2: return 3; // RGB
    case 3: return 1; // Indexed
    case 4: return 2; // Grayscale + Alpha
    case 6: return 4; // RGBA
    default: return 0;
  }
}

/**
 * Valida e extrai metadados de um Buffer PNG sem alocar um framebuffer RGBA em memória.
 * Verifica assinatura PNG, chunk IHDR, CRCs dos chunks, presença de IEND
 * e descomprime os chunks IDAT em streaming para garantir integridade do zlib.
 *
 * @param {Buffer} buffer
 * @param {string} texName
 * @returns {Promise<{ width: number, height: number, bitDepth: number, colorType: number }>}
 */
async function validatePngBuffer(buffer, texName) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 33) {
    throw new Error(`Textura "${texName}": arquivo PNG inválido ou truncado (${buffer ? buffer.length : 0} bytes).`);
  }
  if (!buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error(`Textura "${texName}": assinatura PNG inválida (esperado cabeçalho PNG válido).`);
  }

  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let sawIHDR = false;
  let sawIDAT = false;
  let sawIEND = false;

  const inflate = zlib.createInflate();
  let inflatedBytes = 0;
  let inflateError = null;

  inflate.on('data', (chunk) => {
    inflatedBytes += chunk.length;
  });
  inflate.on('error', (err) => {
    inflateError = err;
  });

  const inflateEnded = new Promise((resolve) => {
    inflate.on('end', resolve);
    inflate.on('close', resolve);
  });

  while (offset < buffer.length) {
    if (offset + 12 > buffer.length) {
      inflate.destroy();
      throw new Error(`Textura "${texName}": chunk PNG truncado no offset ${offset}.`);
    }
    const length = buffer.readUInt32BE(offset);
    const typeBuf = buffer.subarray(offset + 4, offset + 8);
    const type = typeBuf.toString('ascii');
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > buffer.length) {
      inflate.destroy();
      throw new Error(`Textura "${texName}": dados do chunk "${type}" ultrapassam o tamanho do arquivo.`);
    }

    const chunkData = buffer.subarray(dataStart, dataEnd);
    const expectedCrc = buffer.readUInt32BE(dataEnd);
    const actualCrc = crc32(buffer.subarray(offset + 4, dataEnd));
    if (expectedCrc !== actualCrc) {
      inflate.destroy();
      throw new Error(`Textura "${texName}": CRC corrompido no chunk "${type}" (esperado 0x${expectedCrc.toString(16)}, lido 0x${actualCrc.toString(16)}).`);
    }

    if (!sawIHDR) {
      if (type !== 'IHDR' || length !== 13) {
        inflate.destroy();
        throw new Error(`Textura "${texName}": primeiro chunk não é IHDR válido.`);
      }
      width = chunkData.readUInt32BE(0);
      height = chunkData.readUInt32BE(4);
      bitDepth = chunkData[8];
      colorType = chunkData[9];
      const compression = chunkData[10];
      const filter = chunkData[11];
      if (width === 0 || height === 0) {
        inflate.destroy();
        throw new Error(`Textura "${texName}": dimensões PNG inválidas (${width}x${height}).`);
      }
      if (getChannelCount(colorType) === 0 || compression !== 0 || filter !== 0) {
        inflate.destroy();
        throw new Error(`Textura "${texName}": formato IHDR PNG não suportado (colorType=${colorType}, bitDepth=${bitDepth}).`);
      }
      sawIHDR = true;
    } else if (type === 'IDAT') {
      sawIDAT = true;
      if (!inflateError) {
        inflate.write(chunkData);
      }
    } else if (type === 'IEND') {
      sawIEND = true;
      offset = dataEnd + 4;
      break;
    }

    offset = dataEnd + 4;
  }

  if (!sawIHDR || !sawIDAT || !sawIEND) {
    inflate.destroy();
    throw new Error(`Textura "${texName}": PNG incompleto (IHDR=${sawIHDR}, IDAT=${sawIDAT}, IEND=${sawIEND}).`);
  }

  inflate.end();
  await inflateEnded;

  if (inflateError) {
    throw new Error(`Textura "${texName}": fluxo de imagem PNG corrompido (${inflateError.message}).`);
  }
  if (inflatedBytes === 0) {
    throw new Error(`Textura "${texName}": conteúdo descomprimido vazio.`);
  }

  return { width, height, bitDepth, colorType };
}

module.exports = {
  crc32,
  validatePngBuffer,
};
