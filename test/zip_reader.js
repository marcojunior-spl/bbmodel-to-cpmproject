'use strict';

const zlib = require('zlib');

/**
 * Leitor simples de arquivos ZIP (.cpmproject) para verificação nos testes.
 */
function readZipEntries(zipBuffer) {
  let eocdOff = -1;
  for (let i = zipBuffer.length - 22; i >= Math.max(0, zipBuffer.length - 65557); i--) {
    if (zipBuffer.readUInt32LE(i) === 0x06054b50) {
      eocdOff = i;
      break;
    }
  }
  if (eocdOff === -1) {
    throw new Error('EOCD ZIP não encontrado (arquivo ZIP inválido).');
  }

  const totalEntries = zipBuffer.readUInt16LE(eocdOff + 10);
  let cdOff = zipBuffer.readUInt32LE(eocdOff + 16);
  const entries = new Map();

  for (let i = 0; i < totalEntries; i++) {
    if (zipBuffer.readUInt32LE(cdOff) !== 0x02014b50) {
      throw new Error(`Assinatura de Central Directory inválida no índice ${i}.`);
    }
    const compMethod = zipBuffer.readUInt16LE(cdOff + 10);
    const crc = zipBuffer.readUInt32LE(cdOff + 16);
    const compSize = zipBuffer.readUInt32LE(cdOff + 20);
    const uncompSize = zipBuffer.readUInt32LE(cdOff + 24);
    const nameLen = zipBuffer.readUInt16LE(cdOff + 28);
    const extraLen = zipBuffer.readUInt16LE(cdOff + 30);
    const commentLen = zipBuffer.readUInt16LE(cdOff + 32);
    const localOff = zipBuffer.readUInt32LE(cdOff + 42);
    const name = zipBuffer.subarray(cdOff + 46, cdOff + 46 + nameLen).toString('utf8');
    cdOff += 46 + nameLen + extraLen + commentLen;

    if (name.endsWith('/')) continue;

    if (zipBuffer.readUInt32LE(localOff) !== 0x04034b50) {
      throw new Error(`Assinatura de Local File Header inválida para "${name}".`);
    }
    const lNameLen = zipBuffer.readUInt16LE(localOff + 26);
    const lExtraLen = zipBuffer.readUInt16LE(localOff + 28);
    const dataStart = localOff + 30 + lNameLen + lExtraLen;
    const compData = zipBuffer.subarray(dataStart, dataStart + compSize);
    const raw = compMethod === 8 ? zlib.inflateRawSync(compData) : compData;

    if (raw.length !== uncompSize) {
      throw new Error(`Tamanho descomprimido divergente para "${name}": ${raw.length} != ${uncompSize}`);
    }
    entries.set(name, { buffer: raw, crc, compMethod });
  }
  return entries;
}

module.exports = { readZipEntries };
