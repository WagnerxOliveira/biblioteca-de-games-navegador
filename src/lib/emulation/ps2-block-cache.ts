/**
 * Bounded LRU Sector Cache backed by `SharedArrayBuffer` for PlayStation 2
 * HTTP 206 Partial Content block-level streaming.
 *
 * Prevents 7 GB - 8.5 GB DVD9 images (e.g. God of War I & II) from ever being
 * allocated in full inside WebAssembly's 4 GiB linear memory limit.
 */

export const PS2_DEFAULT_BLOCK_BYTES = 256 * 1024; // 256 KiB (128 * 2048-byte ISO sectors)
const HEADER_INTS_PER_SLOT = 4; // [blockIndex, byteLength, lruStamp, state (0=empty,1=loading,2=ready)]

export interface Iso9660VolumeMetadata {
  isValidIso9660: boolean;
  systemIdentifier: string;
  volumeIdentifier: string;
  volumeSpaceBlocks: number;
  logicalBlockSize: number;
  bootElfHint: string | null;
}

export class SharedDiscBlockCache {
  public readonly blockSizeBytes: number;
  public readonly slotCount: number;
  public readonly isSharedMemory: boolean;
  public readonly buffer: SharedArrayBuffer | ArrayBuffer;

  private readonly dirView: Int32Array;
  private readonly dataView: Uint8Array;
  private readonly headerByteLen: number;
  private lruClock = 1;
  private hits = 0;
  private misses = 0;

  constructor(blockSizeBytes = PS2_DEFAULT_BLOCK_BYTES, slotCount = 128) {
    this.blockSizeBytes = blockSizeBytes;
    this.slotCount = slotCount;

    const rawHeaderBytes = slotCount * HEADER_INTS_PER_SLOT * Int32Array.BYTES_PER_ELEMENT;
    // Align data arena to 64 bytes
    this.headerByteLen = Math.ceil(rawHeaderBytes / 64) * 64;
    const totalArenaBytes = this.headerByteLen + slotCount * blockSizeBytes;

    if (typeof SharedArrayBuffer !== "undefined") {
      this.buffer = new SharedArrayBuffer(totalArenaBytes);
      this.isSharedMemory = true;
    } else {
      this.buffer = new ArrayBuffer(totalArenaBytes);
      this.isSharedMemory = false;
    }

    this.dirView = new Int32Array(
      this.buffer,
      0,
      slotCount * HEADER_INTS_PER_SLOT
    );
    this.dirView.fill(-1);
    for (let s = 0; s < slotCount; s++) {
      this.dirView[s * HEADER_INTS_PER_SLOT + 3] = 0;
    }

    this.dataView = new Uint8Array(
      this.buffer,
      this.headerByteLen,
      slotCount * blockSizeBytes
    );
  }

  public findSlotForBlock(blockIndex: number): number {
    for (let s = 0; s < this.slotCount; s++) {
      const base = s * HEADER_INTS_PER_SLOT;
      const state = this.isSharedMemory
        ? Atomics.load(this.dirView, base + 3)
        : (this.dirView[base + 3] ?? 0);
      const storedIdx = this.isSharedMemory
        ? Atomics.load(this.dirView, base)
        : (this.dirView[base] ?? -1);
      if (state === 2 && storedIdx === blockIndex) {
        return s;
      }
    }
    return -1;
  }

  public readBlock(blockIndex: number): Uint8Array | null {
    const slot = this.findSlotForBlock(blockIndex);
    if (slot === -1) {
      this.misses++;
      return null;
    }
    this.hits++;
    const base = slot * HEADER_INTS_PER_SLOT;
    const len = this.dirView[base + 1] ?? 0;
    const tick = ++this.lruClock;
    if (this.isSharedMemory) {
      Atomics.store(this.dirView, base + 2, tick);
    } else {
      this.dirView[base + 2] = tick;
    }
    const start = slot * this.blockSizeBytes;
    return this.dataView.subarray(start, start + len);
  }

  public storeBlock(blockIndex: number, payload: Uint8Array): number {
    let targetSlot = this.findSlotForBlock(blockIndex);

    if (targetSlot === -1) {
      // Find empty slot or evict lowest lruStamp
      let oldestTick = Number.MAX_SAFE_INTEGER;
      for (let s = 0; s < this.slotCount; s++) {
        const base = s * HEADER_INTS_PER_SLOT;
        const state = this.dirView[base + 3] ?? 0;
        if (state === 0) {
          targetSlot = s;
          break;
        }
        const tick = this.dirView[base + 2] ?? 0;
        if (tick < oldestTick) {
          oldestTick = tick;
          targetSlot = s;
        }
      }
    }

    if (targetSlot < 0) targetSlot = 0;

    const copyLen = Math.min(payload.byteLength, this.blockSizeBytes);
    const dataOffset = targetSlot * this.blockSizeBytes;
    this.dataView.set(payload.subarray(0, copyLen), dataOffset);

    const base = targetSlot * HEADER_INTS_PER_SLOT;
    const tick = ++this.lruClock;

    if (this.isSharedMemory) {
      Atomics.store(this.dirView, base, blockIndex);
      Atomics.store(this.dirView, base + 1, copyLen);
      Atomics.store(this.dirView, base + 2, tick);
      Atomics.store(this.dirView, base + 3, 2);
      Atomics.notify(this.dirView, base + 3);
    } else {
      this.dirView[base] = blockIndex;
      this.dirView[base + 1] = copyLen;
      this.dirView[base + 2] = tick;
      this.dirView[base + 3] = 2;
    }

    return targetSlot;
  }

  public getStats(): {
    occupiedSlots: number;
    totalSlots: number;
    residentBytes: number;
    hitRate: number;
    hits: number;
    misses: number;
    slotStates: number[];
  } {
    let occupiedSlots = 0;
    let residentBytes = 0;
    const slotStates: number[] = [];

    for (let s = 0; s < this.slotCount; s++) {
      const base = s * HEADER_INTS_PER_SLOT;
      const state = this.dirView[base + 3] ?? 0;
      const bIdx = this.dirView[base] ?? -1;
      slotStates.push(state === 2 ? bIdx : -1);
      if (state === 2) {
        occupiedSlots++;
        residentBytes += this.dirView[base + 1] ?? 0;
      }
    }

    const totalLookups = this.hits + this.misses;
    return {
      occupiedSlots,
      totalSlots: this.slotCount,
      residentBytes,
      hitRate: totalLookups > 0 ? this.hits / totalLookups : 1,
      hits: this.hits,
      misses: this.misses,
      slotStates,
    };
  }
}

/**
 * Parses ISO9660 Primary Volume Descriptor (sector 16 = byte offset 32,768)
 * and searches streamed root sectors for PS2 `BOOT2 = cdrom0:\...` signature.
 */
export function parseIso9660VolumeFromBlockZero(
  blockZeroBytes: Uint8Array
): Iso9660VolumeMetadata {
  const PVD_OFFSET = 16 * 2048; // 32,768
  if (blockZeroBytes.byteLength < PVD_OFFSET + 2048) {
    return {
      isValidIso9660: false,
      systemIdentifier: "",
      volumeIdentifier: "",
      volumeSpaceBlocks: 0,
      logicalBlockSize: 0,
      bootElfHint: null,
    };
  }

  const pvd = blockZeroBytes.subarray(PVD_OFFSET, PVD_OFFSET + 2048);
  const magic = String.fromCharCode(
    pvd[1] ?? 0,
    pvd[2] ?? 0,
    pvd[3] ?? 0,
    pvd[4] ?? 0,
    pvd[5] ?? 0
  );

  if (pvd[0] !== 0x01 || magic !== "CD001") {
    return {
      isValidIso9660: false,
      systemIdentifier: "",
      volumeIdentifier: "",
      volumeSpaceBlocks: 0,
      logicalBlockSize: 0,
      bootElfHint: null,
    };
  }

  const decoder = new TextDecoder("ascii");
  const systemIdentifier = decoder
    .decode(pvd.subarray(8, 40))
    .replace(/\0+/g, "")
    .trim();
  const volumeIdentifier = decoder
    .decode(pvd.subarray(40, 72))
    .replace(/\0+/g, "")
    .trim();

  const view = new DataView(pvd.buffer, pvd.byteOffset, pvd.byteLength);
  const volumeSpaceBlocks = view.getUint32(80, true);
  const logicalBlockSize = view.getUint16(128, true);

  // Scan blockZero text window for SYSTEM.CNF `BOOT2` or PlayStation serial pattern
  const fullAscii = decoder.decode(blockZeroBytes);
  const bootMatch =
    /BOOT2\s*=\s*cdrom0:\\?([A-Z]{4}[_.-]\d{3}\.\d{2})/i.exec(fullAscii) ??
    /\b([A-Z]{4}_\d{3}\.\d{2})\b/.exec(fullAscii);

  return {
    isValidIso9660: true,
    systemIdentifier,
    volumeIdentifier,
    volumeSpaceBlocks,
    logicalBlockSize,
    bootElfHint: bootMatch?.[1] ? bootMatch[1].toUpperCase() : null,
  };
}
