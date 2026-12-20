'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { crc32 } = require('./png_validator');

/**
 * Escritor ZIP em streaming puro Node.js (DEFLATE nível 9, igual ao JSZip do plugin oficial).
 * Cada entrada é comprimida em stream diretamente para o arquivo temporário em disco,
 * sem manter o arquivo final ou todas as texturas simultaneamente em memória.
 */
class StreamingZipWriter {
  constructor(outputPath) {
    this.outputPath = outputPath;
    this.tempPath = `${outputPath}.tmp-${process.pid}-${Date.now()}`;
    this.stream = null;
    this.offset = 0;
    this.entries = [];
    this.closed = false;
  }

  async open() {
    await fs.promises.mkdir(path.dirname(this.outputPath), { recursive: true });
    this.stream = fs.createWriteStream(this.tempPath);
    await new Promise((resolve, reject) => {
      this.stream.once('open', resolve);
      this.stream.once('error', reject);
    });
  }

  _writeRaw(buf) {
    this.offset += buf.length;
    if (!this.stream.write(buf)) {
      return new Promise((resolve, reject) => {
        const onDrain = () => {
          this.stream.removeListener('error', onErr);
          resolve();
        };
        const onErr = (err) => {
          this.stream.removeListener('drain', onDrain);
          reject(err);
        };
        this.stream.once('drain', onDrain);
        this.stream.once('error', onErr);
      });
    }
    return Promise.resolve();
  }

  _dosDateTime(date = new Date()) {
    const year = Math.max(1980, date.getFullYear());
    const dosTime = ((date.getHours() & 0x1f) << 11) | ((date.getMinutes() & 0x3f) << 5) | ((date.getSeconds() >> 1) & 0x1f);
    const dosDate = (((year - 1980) & 0x7f) << 9) | (((date.getMonth() + 1) & 0x0f) << 5) | (date.getDate() & 0x1f);
    return { dosTime, dosDate };
  }

  /**
   * Adiciona um Buffer/string ao ZIP usando DEFLATE nível 9 com streaming dos chunks comprimidos.
   */
  async addEntry(name, dataInput) {
    const data = Buffer.isBuffer(dataInput) ? dataInput : Buffer.from(String(dataInput), 'utf8');
    const nameBuf = Buffer.from(name.replace(/\\/g, '/'), 'utf8');
    const { dosTime, dosDate } = this._dosDateTime();
    const uncompressedSize = data.length;
    const crc = crc32(data);
    const localHeaderOffset = this.offset;

    // Local File Header com flag bit 3 (data descriptor) para streaming puro
    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0); // Local file header signature
    lfh.writeUInt16LE(20, 4);         // Version needed (2.0)
    lfh.writeUInt16LE(0x0808, 6);     // Flags: UTF-8 (bit 11) + Data descriptor (bit 3)
    lfh.writeUInt16LE(8, 8);          // Compression method: 8 (DEFLATE)
    lfh.writeUInt16LE(dosTime, 10);
    lfh.writeUInt16LE(dosDate, 12);
    lfh.writeUInt32LE(0, 14);         // CRC-32 (no data descriptor)
    lfh.writeUInt32LE(0, 18);         // Compressed size (no data descriptor)
    lfh.writeUInt32LE(0, 22);         // Uncompressed size (no data descriptor)
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28);         // Extra field length

    await this._writeRaw(lfh);
    await this._writeRaw(nameBuf);

    let compressedSize = 0;
    const deflate = zlib.createDeflateRaw({ level: 9 });

    await new Promise((resolve, reject) => {
      deflate.on('error', reject);
      deflate.on('data', (chunk) => {
        compressedSize += chunk.length;
        this.offset += chunk.length;
        if (!this.stream.write(chunk)) {
          deflate.pause();
          this.stream.once('drain', () => deflate.resume());
        }
      });
      deflate.once('end', resolve);

      // Alimenta o compressor em blocos de 256 KB para manter pressão de memória baixa
      const CHUNK = 262144;
      let pos = 0;
      const pushNext = () => {
        while (pos < data.length) {
          const end = Math.min(pos + CHUNK, data.length);
          const slice = data.subarray(pos, end);
          pos = end;
          if (!deflate.write(slice)) {
            deflate.once('drain', pushNext);
            return;
          }
        }
        deflate.end();
      };
      pushNext();
    });

    // Data descriptor (16 bytes com assinatura 0x08074b50)
    const dd = Buffer.alloc(16);
    dd.writeUInt32LE(0x08074b50, 0);
    dd.writeUInt32LE(crc >>> 0, 4);
    dd.writeUInt32LE(compressedSize >>> 0, 8);
    dd.writeUInt32LE(uncompressedSize >>> 0, 12);
    await this._writeRaw(dd);

    this.entries.push({
      nameBuf,
      dosTime,
      dosDate,
      crc,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
    });
  }

  async finalize() {
    if (this.closed) return;
    this.closed = true;

    const cdStartOffset = this.offset;
    let cdSize = 0;

    for (const e of this.entries) {
      const cdfh = Buffer.alloc(46);
      cdfh.writeUInt32LE(0x02014b50, 0); // Central file header signature
      cdfh.writeUInt16LE(20, 4);         // Version made by
      cdfh.writeUInt16LE(20, 6);         // Version needed
      cdfh.writeUInt16LE(0x0808, 8);     // Flags: UTF-8 + Data descriptor
      cdfh.writeUInt16LE(8, 10);         // Compression: DEFLATE
      cdfh.writeUInt16LE(e.dosTime, 12);
      cdfh.writeUInt16LE(e.dosDate, 14);
      cdfh.writeUInt32LE(e.crc >>> 0, 16);
      cdfh.writeUInt32LE(e.compressedSize >>> 0, 20);
      cdfh.writeUInt32LE(e.uncompressedSize >>> 0, 24);
      cdfh.writeUInt16LE(e.nameBuf.length, 28);
      cdfh.writeUInt16LE(0, 30);         // Extra field length
      cdfh.writeUInt16LE(0, 32);         // Comment length
      cdfh.writeUInt16LE(0, 34);         // Disk number
      cdfh.writeUInt16LE(0, 36);         // Internal attrs
      cdfh.writeUInt32LE(0, 38);         // External attrs
      cdfh.writeUInt32LE(e.localHeaderOffset >>> 0, 42);

      await this._writeRaw(cdfh);
      await this._writeRaw(e.nameBuf);
      cdSize += 46 + e.nameBuf.length;
    }

    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(0, 4);
    eocd.writeUInt16LE(0, 6);
    eocd.writeUInt16LE(this.entries.length, 8);
    eocd.writeUInt16LE(this.entries.length, 10);
    eocd.writeUInt32LE(cdSize >>> 0, 12);
    eocd.writeUInt32LE(cdStartOffset >>> 0, 16);
    eocd.writeUInt16LE(0, 20);
    await this._writeRaw(eocd);

    await new Promise((resolve, reject) => {
      this.stream.once('finish', resolve);
      this.stream.once('error', reject);
      this.stream.end();
    });

    await fs.promises.rename(this.tempPath, this.outputPath);
  }

  async abort() {
    try {
      if (this.stream && !this.stream.destroyed) {
        this.stream.destroy();
      }
    } catch (_) {}
    try {
      if (fs.existsSync(this.tempPath)) {
        await fs.promises.unlink(this.tempPath);
      }
    } catch (_) {}
  }
}

/**
 * Escreve os arquivos convertidos para o .cpmproject via stream.
 */
async function writeCpmJsonEntries(zipWriter, converted) {
  await zipWriter.addEntry('config.json', JSON.stringify(converted.configJson));
  if (converted.description) {
    await zipWriter.addEntry('description.json', JSON.stringify(converted.description));
  }
  if (converted.animEnc) {
    await zipWriter.addEntry('anim_enc.json', JSON.stringify(converted.animEnc));
  }
  for (const animFile of converted.animationFiles) {
    await zipWriter.addEntry(animFile.path, JSON.stringify(animFile.json));
  }
}

module.exports = {
  StreamingZipWriter,
  writeCpmJsonEntries,
};
