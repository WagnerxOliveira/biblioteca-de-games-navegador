import { open } from "node:fs/promises";

/**
 * Pure TypeScript streaming decoder for Neill Corlett's ECM (Error Code Modeler) format.
 * Reconstructs stripped CD-ROM Mode 1 / Mode 2 XA EDC (CRC-32) and Reed-Solomon ECC P/Q
 * bytes so `.bin.ecm` PlayStation 1 images become standard 2352-byte/sector `.bin` files.
 */

const EDC_LUT = new Uint32Array(256);
const ECC_F_LUT = new Uint8Array(256);
const ECC_B_LUT = new Uint8Array(256);

let tablesInitialized = false;

function initEcmTables(): void {
  if (tablesInitialized) return;
  for (let i = 0; i < 256; i++) {
    let edc = i;
    const j = (i << 1) ^ (i & 0x80 ? 0x11d : 0);
    ECC_F_LUT[i] = j & 0xff;
    ECC_B_LUT[i ^ j] = i;
    for (let b = 0; b < 8; b++) {
      edc = (edc >>> 1) ^ (edc & 1 ? 0xd8018001 : 0);
    }
    EDC_LUT[i] = edc >>> 0;
  }
  tablesInitialized = true;
}

function computeEdcBlock(src: Uint8Array, offset: number, size: number): number {
  let edc = 0;
  for (let i = 0; i < size; i++) {
    const byte = src[offset + i] ?? 0;
    edc = (edc >>> 8) ^ (EDC_LUT[(edc ^ byte) & 0xff] ?? 0);
  }
  return edc >>> 0;
}

function writeEdcBlock(sector: Uint8Array, srcOffset: number, size: number, destOffset: number): void {
  const edc = computeEdcBlock(sector, srcOffset, size);
  sector[destOffset] = edc & 0xff;
  sector[destOffset + 1] = (edc >>> 8) & 0xff;
  sector[destOffset + 2] = (edc >>> 16) & 0xff;
  sector[destOffset + 3] = (edc >>> 24) & 0xff;
}

function writeEccBlock(
  sector: Uint8Array,
  srcOffset: number,
  majorCount: number,
  minorCount: number,
  majorMult: number,
  minorInc: number,
  destOffset: number
): void {
  const size = majorCount * minorCount;
  for (let major = 0; major < majorCount; major++) {
    let index = (major >>> 1) * majorMult + (major & 1);
    let eccA = 0;
    let eccB = 0;
    for (let minor = 0; minor < minorCount; minor++) {
      const temp = sector[srcOffset + index] ?? 0;
      index += minorInc;
      if (index >= size) index -= size;
      eccA ^= temp;
      eccB ^= temp;
      eccA = ECC_F_LUT[eccA] ?? 0;
    }
    eccA = ECC_B_LUT[(ECC_F_LUT[eccA] ?? 0) ^ eccB] ?? 0;
    sector[destOffset + major] = eccA;
    sector[destOffset + major + majorCount] = eccA ^ eccB;
  }
}

function reconstructCdSector(sector: Uint8Array, sectorType: 1 | 2 | 3): void {
  // 12-byte CD sync pattern: 00 FF FF FF FF FF FF FF FF FF FF 00
  sector[0] = 0x00;
  sector.fill(0xff, 1, 11);
  sector[11] = 0x00;

  if (sectorType === 1) {
    // Mode 1: zero fill 0x814..0x81B, EDC over 0x000..0x81B -> 0x810, ECC P/Q -> 0x81C..0x92F
    sector[0x0f] = 0x01;
    sector.fill(0x00, 0x814, 0x81c);
    writeEdcBlock(sector, 0x00, 0x810, 0x810);
    writeEccBlock(sector, 0x0c, 86, 24, 2, 86, 0x81c);
    writeEccBlock(sector, 0x0c, 52, 43, 86, 88, 0x8c8);
  } else if (sectorType === 2) {
    // Mode 2 XA Form 1: duplicate subheader 0x10..0x13 == 0x14..0x17, EDC + zeroed address ECC
    sector.copyWithin(0x10, 0x14, 0x18);
    writeEdcBlock(sector, 0x10, 0x808, 0x818);
    const savedHeader = sector.subarray(0x0c, 0x10).slice();
    sector.fill(0x00, 0x0c, 0x10);
    writeEccBlock(sector, 0x0c, 86, 24, 2, 86, 0x81c);
    writeEccBlock(sector, 0x0c, 52, 43, 86, 88, 0x8c8);
    sector.set(savedHeader, 0x0c);
  } else if (sectorType === 3) {
    // Mode 2 XA Form 2: duplicate subheader, EDC over 0x10..0x92B -> 0x92C
    sector.copyWithin(0x10, 0x14, 0x18);
    writeEdcBlock(sector, 0x10, 0x91c, 0x92c);
  }
}

/**
 * Decodes an `.ecm` file to a `.bin` file using bounded 1 MiB I/O buffers.
 */
export async function decodeEcmFileStreaming(
  ecmFilePath: string,
  outBinFilePath: string
): Promise<{ bytesWritten: number }> {
  initEcmTables();

  const inHandle = await open(ecmFilePath, "r");
  const outHandle = await open(outBinFilePath, "w");

  const CHUNK_SIZE = 1024 * 1024;
  const readBuf = Buffer.allocUnsafe(CHUNK_SIZE);
  let readPos = 0;
  let readLen = 0;
  let fileOffset = 0;

  const nextByte = async (): Promise<number | null> => {
    if (readPos >= readLen) {
      const { bytesRead } = await inHandle.read(readBuf, 0, CHUNK_SIZE, fileOffset);
      if (bytesRead === 0) return null;
      fileOffset += bytesRead;
      readPos = 0;
      readLen = bytesRead;
    }
    const b = readBuf[readPos] ?? 0;
    readPos++;
    return b;
  };

  const readExact = async (dest: Uint8Array, offset: number, count: number): Promise<void> => {
    let done = 0;
    while (done < count) {
      if (readPos >= readLen) {
        const { bytesRead } = await inHandle.read(readBuf, 0, CHUNK_SIZE, fileOffset);
        if (bytesRead === 0) {
          throw new Error("Unexpected EOF inside ECM stream");
        }
        fileOffset += bytesRead;
        readPos = 0;
        readLen = bytesRead;
      }
      const avail = Math.min(count - done, readLen - readPos);
      dest.set(readBuf.subarray(readPos, readPos + avail), offset + done);
      readPos += avail;
      done += avail;
    }
  };

  const outQueue = Buffer.allocUnsafe(CHUNK_SIZE);
  let outPos = 0;
  let totalWritten = 0;

  const flushOut = async (): Promise<void> => {
    if (outPos > 0) {
      await outHandle.write(outQueue, 0, outPos);
      totalWritten += outPos;
      outPos = 0;
    }
  };

  const emitBytes = async (data: Uint8Array): Promise<void> => {
    let idx = 0;
    while (idx < data.length) {
      const space = CHUNK_SIZE - outPos;
      const take = Math.min(space, data.length - idx);
      outQueue.set(data.subarray(idx, idx + take), outPos);
      outPos += take;
      idx += take;
      if (outPos === CHUNK_SIZE) {
        await flushOut();
      }
    }
  };

  try {
    const header = new Uint8Array(4);
    await readExact(header, 0, 4);
    if (header[0] !== 0x45 || header[1] !== 0x43 || header[2] !== 0x4d || header[3] !== 0x00) {
      throw new Error("Invalid ECM header magic (expected 'ECM\\0')");
    }

    const sector = new Uint8Array(2352);

    while (true) {
      let c = await nextByte();
      if (c === null) throw new Error("Unexpected EOF reading ECM block header");

      const type = c & 3;
      let num = (c >>> 2) & 0x1f;
      let bits = 5;

      while ((c & 0x80) !== 0) {
        c = await nextByte();
        if (c === null) throw new Error("Unexpected EOF in ECM varint");
        num |= (c & 0x7f) << bits;
        bits += 7;
      }

      // End-of-records sentinel (0xFFFFFFFF unsigned)
      if (num === -1 || num >>> 0 === 0xffffffff) {
        break;
      }

      const count = (num >>> 0) + 1;

      if (type === 0) {
        // Raw literal bytes
        let rem = count;
        while (rem > 0) {
          const step = Math.min(rem, 2352);
          const slice = sector.subarray(0, step);
          await readExact(slice, 0, step);
          await emitBytes(slice);
          rem -= step;
        }
      } else if (type === 1) {
        for (let s = 0; s < count; s++) {
          sector.fill(0);
          await readExact(sector, 0x0c, 3);
          await readExact(sector, 0x10, 0x800);
          reconstructCdSector(sector, 1);
          await emitBytes(sector);
        }
      } else if (type === 2) {
        for (let s = 0; s < count; s++) {
          sector.fill(0);
          await readExact(sector, 0x14, 0x804);
          reconstructCdSector(sector, 2);
          await emitBytes(sector);
        }
      } else if (type === 3) {
        for (let s = 0; s < count; s++) {
          sector.fill(0);
          await readExact(sector, 0x14, 0x918);
          reconstructCdSector(sector, 3);
          await emitBytes(sector);
        }
      }
    }

    await flushOut();
    return { bytesWritten: totalWritten };
  } finally {
    await inHandle.close();
    await outHandle.close();
  }
}
