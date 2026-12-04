import { createHash } from "node:crypto";
import { open, stat } from "node:fs/promises";

const SAMPLE_WINDOW_BYTES = 64 * 1024; // 64 KiB per window (max 192 KiB read even on 8.5 GB ISOs)

export interface FastFingerprintResult {
  sizeBytes: number;
  mtimeMs: number;
  partialSha256: string;
  compositeKey: string;
}

/**
 * Computes an O(1) I/O bounded fingerprint by sampling three 64 KiB windows
 * (head, midpoint, tail) mixed with file length.
 * Runs in < 1 ms even on 7.5 GB PlayStation 2 archives without allocating full buffers.
 */
export async function computeFastFileFingerprint(
  filePath: string
): Promise<FastFingerprintResult> {
  const fileStat = await stat(filePath);
  const sizeBytes = fileStat.size;
  const mtimeMs = Math.trunc(fileStat.mtimeMs);

  const hash = createHash("sha256");
  hash.update(`size:${sizeBytes};`);

  if (sizeBytes === 0) {
    const partialSha256 = hash.digest("hex");
    return {
      sizeBytes,
      mtimeMs,
      partialSha256,
      compositeKey: `${sizeBytes}:${mtimeMs}:${partialSha256.slice(0, 24)}`,
    };
  }

  const handle = await open(filePath, "r");
  try {
    if (sizeBytes <= SAMPLE_WINDOW_BYTES * 3) {
      const fullBuf = Buffer.allocUnsafe(sizeBytes);
      const { bytesRead } = await handle.read(fullBuf, 0, sizeBytes, 0);
      hash.update(fullBuf.subarray(0, bytesRead));
    } else {
      const windowBuf = Buffer.allocUnsafe(SAMPLE_WINDOW_BYTES);
      const offsets = [
        0,
        Math.floor(sizeBytes / 2) - Math.floor(SAMPLE_WINDOW_BYTES / 2),
        sizeBytes - SAMPLE_WINDOW_BYTES,
      ];

      for (const offset of offsets) {
        const { bytesRead } = await handle.read(
          windowBuf,
          0,
          SAMPLE_WINDOW_BYTES,
          offset
        );
        hash.update(windowBuf.subarray(0, bytesRead));
      }
    }
  } finally {
    await handle.close();
  }

  const partialSha256 = hash.digest("hex");
  return {
    sizeBytes,
    mtimeMs,
    partialSha256,
    compositeKey: `${sizeBytes}:${mtimeMs}:${partialSha256.slice(0, 24)}`,
  };
}
