import { open } from "node:fs/promises";
import type { ContainerMagicFormat } from "@/types/library";

const GBA_LOGO_PREFIX = Buffer.from([0x24, 0xff, 0xae, 0x51, 0x69, 0x9a, 0xa2, 0x21]);

/**
 * Inspects a raw byte buffer (at least first 256 bytes, optionally sector offsets)
 * to determine true binary container format without trusting the file extension.
 */
export function detectMagicFromBuffer(header: Buffer): ContainerMagicFormat {
  if (header.length >= 6) {
    // 7z: 37 7A BC AF 27 1C
    if (
      header[0] === 0x37 &&
      header[1] === 0x7a &&
      header[2] === 0xbc &&
      header[3] === 0xaf &&
      header[4] === 0x27 &&
      header[5] === 0x1c
    ) {
      return "7z";
    }
  }

  if (header.length >= 7) {
    // RAR4 / RAR5: 52 61 72 21 1A 07 (00 = v4, 01 00 = v5)
    if (
      header[0] === 0x52 &&
      header[1] === 0x61 &&
      header[2] === 0x72 &&
      header[3] === 0x21 &&
      header[4] === 0x1a &&
      header[5] === 0x07
    ) {
      return header[6] === 0x01 ? "rar5" : "rar4";
    }
  }

  if (header.length >= 6) {
    // PKZIP: 50 4B 03 04 (version >= 45 / 0x2D indicates ZIP64 capability)
    if (
      header[0] === 0x50 &&
      header[1] === 0x4b &&
      header[2] === 0x03 &&
      header[3] === 0x04
    ) {
      const versionNeeded = header.readUInt16LE(4);
      return versionNeeded >= 45 ? "zip64" : "zip";
    }
  }

  if (header.length >= 4) {
    // iNES / NES 2.0: 4E 45 53 1A ("NES\x1A")
    if (
      header[0] === 0x4e &&
      header[1] === 0x45 &&
      header[2] === 0x53 &&
      header[3] === 0x1a
    ) {
      return "nes";
    }

    // Sony PSP / PS1 EBOOT.PBP: 00 50 42 50 ("\0PBP")
    if (
      header[0] === 0x00 &&
      header[1] === 0x50 &&
      header[2] === 0x42 &&
      header[3] === 0x50
    ) {
      return "pbp";
    }

    // Neill Corlett ECM: 45 43 4D 00 ("ECM\0")
    if (
      header[0] === 0x45 &&
      header[1] === 0x43 &&
      header[2] === 0x4d &&
      header[3] === 0x00
    ) {
      return "ecm";
    }
  }

  if (header.length >= 8) {
    // MAME CHD: "MComprHD"
    if (header.subarray(0, 8).toString("ascii") === "MComprHD") {
      return "chd";
    }
  }

  if (header.length >= 5) {
    // IPS Patch: "PATCH"
    if (header.subarray(0, 5).toString("ascii") === "PATCH") {
      return "ips";
    }
  }

  if (header.length >= 12) {
    // GBA Cartridge ROM Nintendo Logo at 0x04..0x0B
    if (header.subarray(4, 12).equals(GBA_LOGO_PREFIX)) {
      return "gba";
    }
  }

  if (header.length >= 2) {
    // Windows PE/MZ Executable
    if (header[0] === 0x4d && header[1] === 0x5a) {
      return "pe-exe";
    }
  }

  return "unknown";
}

/**
 * Inspects on-disk file magic bytes including ISO9660 PVD sector probes (0x8001 / 0x9319)
 * and SNES internal LoROM/HiROM checksum complement probes.
 */
export async function inspectFileMagicBytes(
  filePath: string,
  fileSizeBytes: number
): Promise<ContainerMagicFormat> {
  if (fileSizeBytes < 4) return "unknown";

  const handle = await open(filePath, "r");
  try {
    const headLen = Math.min(256, fileSizeBytes);
    const headBuf = Buffer.allocUnsafe(headLen);
    const { bytesRead } = await handle.read(headBuf, 0, headLen, 0);
    const quick = detectMagicFromBuffer(headBuf.subarray(0, bytesRead));
    if (quick !== "unknown") {
      return quick;
    }

    // Probe ISO9660 "CD001" signature at 2048-byte sector 16 (0x8001) or 2352-byte RAW sector 16 (0x9319)
    const isoOffsets = [0x8001, 0x9319, 0x9321];
    const sigBuf = Buffer.allocUnsafe(5);
    for (const offset of isoOffsets) {
      if (fileSizeBytes >= offset + 5) {
        const res = await handle.read(sigBuf, 0, 5, offset);
        if (res.bytesRead === 5 && sigBuf.toString("ascii") === "CD001") {
          return "iso9660";
        }
      }
    }

    // Probe SNES LoROM (0x7FDC) / HiROM (0xFFDC) with or without 512-byte SMC/FIG copier header
    const copierBias = fileSizeBytes % 1024 === 512 ? 512 : 0;
    const snesHeaderCandidates = [0x7fdc + copierBias, 0xffdc + copierBias];
    const chkBuf = Buffer.allocUnsafe(4);
    for (const pos of snesHeaderCandidates) {
      if (fileSizeBytes >= pos + 4) {
        const res = await handle.read(chkBuf, 0, 4, pos);
        if (res.bytesRead === 4) {
          const complement = chkBuf.readUInt16LE(0);
          const checksum = chkBuf.readUInt16LE(2);
          if ((complement ^ checksum) === 0xffff && checksum !== 0) {
            return "snes-rom";
          }
        }
      }
    }

    // Fallback for SNES dumps whose developer left uninitialized checksum but exact 512-byte SMC header + multiple of 32KB
    if (
      fileSizeBytes >= 0x80000 &&
      fileSizeBytes <= 0x600000 &&
      (fileSizeBytes % 32768 === 0 || (fileSizeBytes - 512) % 32768 === 0)
    ) {
      const lower = filePath.toLowerCase();
      if (lower.endsWith(".smc") || lower.endsWith(".sfc") || lower.endsWith(".fig")) {
        return "snes-rom";
      }
    }

    return "unknown";
  } finally {
    await handle.close();
  }
}
