import { mkdir, readdir, stat, writeFile, rm } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";
import type { CatalogEntry } from "@/types/library";
import { joinRuntimePath } from "@/lib/storage/runtime-root";
import { decodeEcmFileStreaming } from "./unecm";

const execFileAsync = promisify(execFile);

export interface NormalizationResult {
  outputFilePath: string;
  format: "iso" | "bin" | "chd" | "pbp" | "direct";
  sizeBytes: number;
  cached: boolean;
}

async function extractArchiveToDir(archivePath: string, targetDir: string): Promise<void> {
  const tarBin = process.platform === "win32" ? "tar.exe" : "tar";
  try {
    await execFileAsync(tarBin, ["-xf", archivePath, "-C", targetDir], {
      timeout: 15 * 60 * 1000,
      maxBuffer: 4 * 1024 * 1024,
    });
    return;
  } catch {
    // Lazy-load 7zip-bin only on local CLI/host fallback so serverless bundles never require it
    const { path7za } = await import("7zip-bin");
    await execFileAsync(path7za, ["x", "-y", `-o${targetDir}`, archivePath], {
      timeout: 15 * 60 * 1000,
      maxBuffer: 4 * 1024 * 1024,
    });
  }
}

/**
 * Extracts and normalizes heavy archives (.zip, .7z, .rar, .zip.7z, .bin.ecm, nested .7z)
 * onto local disk using streaming subprocesses (zero large Node.js heap buffers),
 * producing HTTP 206 Range-ready disc/ROM images inside `.normalized-media/`.
 */
export async function normalizeEntryForStreaming(
  workspaceRoot: string,
  entry: CatalogEntry,
  discNumber = 1
): Promise<NormalizationResult> {
  const discMember =
    entry.discs.find((d) => d.discNumber === discNumber) ?? entry.discs[0];
  const relPath = discMember?.relativePath ?? entry.relativePath;
  const sourcePath = joinRuntimePath(workspaceRoot, relPath);
  const discSuffix = entry.discs.length > 1 ? `disc-${discNumber}` : "";
  const outDir = discSuffix
    ? joinRuntimePath(workspaceRoot, ".normalized-media", entry.consoleId, entry.slug, discSuffix)
    : joinRuntimePath(workspaceRoot, ".normalized-media", entry.consoleId, entry.slug);

  await mkdir(outDir, { recursive: true });

  // Fast cache check: if normalized primary artifact already exists on disk, reuse O(1)
  const existing = await findReadyArtifactInDir(outDir);
  if (existing) {
    return { ...existing, cached: true };
  }

  const sourceLower = sourcePath.toLowerCase();
  const sourceExt = path.extname(sourceLower);
  const isCompressedContainer =
    entry.containerFormat === "zip" ||
    entry.containerFormat === "zip64" ||
    entry.containerFormat === "7z" ||
    entry.containerFormat === "rar4" ||
    entry.containerFormat === "rar5";

  // Standalone `.ecm` sector image on disk (not wrapped in an outer archive)
  if (!isCompressedContainer && sourceLower.endsWith(".ecm")) {
    const outBinName = path.basename(sourcePath).slice(0, -4);
    const targetBin = path.join(outDir, outBinName);
    await decodeEcmFileStreaming(sourcePath, targetBin);
    const st = await stat(targetBin);
    return {
      outputFilePath: targetBin,
      format: "bin",
      sizeBytes: st.size,
      cached: false,
    };
  }

  // If raw file is already an uncompressed ROM or disc image (.nes, .smc, .iso, .bin, .img, .chd, .pbp), return directly
  if (
    !isCompressedContainer &&
    (entry.containerFormat === "nes" ||
      entry.containerFormat === "snes-rom" ||
      entry.containerFormat === "gba" ||
      entry.containerFormat === "iso9660" ||
      entry.containerFormat === "chd" ||
      entry.containerFormat === "pbp" ||
      sourceExt === ".iso" ||
      sourceExt === ".bin" ||
      sourceExt === ".img" ||
      sourceExt === ".chd" ||
      sourceExt === ".pbp" ||
      sourceExt === ".nes" ||
      sourceExt === ".sfc" ||
      sourceExt === ".smc" ||
      sourceExt === ".gba")
  ) {
    const st = await stat(sourcePath);
    return {
      outputFilePath: sourcePath,
      format:
        entry.containerFormat === "iso9660" || sourceExt === ".iso"
          ? "iso"
          : entry.containerFormat === "chd" || sourceExt === ".chd"
            ? "chd"
            : entry.containerFormat === "pbp" || sourceExt === ".pbp"
              ? "pbp"
              : sourceExt === ".bin" || sourceExt === ".img"
                ? "bin"
                : "direct",
      sizeBytes: st.size,
      cached: true,
    };
  }

  await extractArchiveToDir(sourcePath, outDir);

  // Handle nested sub-archives (e.g., `Tekken 3 (E) [SCES-01237].rar` -> `Track 1.7z`)
  const firstPassFiles = await listFilesRecursive(outDir);
  for (const fPath of firstPassFiles) {
    if (/\.(7z|zip|rar)$/i.test(fPath)) {
      try {
        await extractArchiveToDir(fPath, path.dirname(fPath));
        await rm(fPath, { force: true });
      } catch {
        // Keep outer files if nested extraction fails
      }
    }
  }

  // Walk extracted files to handle `.bin.ecm` sector reconstruction
  const allFiles = await listFilesRecursive(outDir);
  for (const fPath of allFiles) {
    if (fPath.toLowerCase().endsWith(".ecm")) {
      const targetBin = fPath.slice(0, -4); // Strip `.ecm` -> `.bin`
      await decodeEcmFileStreaming(fPath, targetBin);
      await rm(fPath, { force: true });
    }
  }

  // Optional `chdman` transcoding if installed on host
  const cueFile = (await listFilesRecursive(outDir)).find((f) =>
    f.toLowerCase().endsWith(".cue")
  );
  if (cueFile) {
    try {
      const targetChd = cueFile.replace(/\.cue$/i, ".chd");
      await execFileAsync("chdman", ["createcd", "-i", cueFile, "-o", targetChd], {
        timeout: 15 * 60 * 1000,
      });
    } catch {
      // Host does not have chdman installed; .bin/.cue or .iso remains directly streamable
    }
  }

  const ready = await findReadyArtifactInDir(outDir);
  if (!ready) {
    throw new Error(`No streamable ROM/ISO artifact found after extracting ${relPath}`);
  }

  return { ...ready, cached: false };
}

/**
 * Generates an `.m3u` playlist referencing all disc URLs/paths for multi-disc PS1 titles.
 */
export async function generateMultiDiscM3uPlaylist(
  outDir: string,
  slug: string,
  discRelativeUrls: readonly string[]
): Promise<string> {
  await mkdir(outDir, { recursive: true });
  const m3uPath = path.join(outDir, `${slug}.m3u`);
  const content = `${discRelativeUrls.join("\n")}\n`;
  await writeFile(m3uPath, content, "utf8");
  return m3uPath;
}

async function listFilesRecursive(dir: string): Promise<string[]> {
  const out: string[] = [];
  const items = await readdir(dir, { withFileTypes: true });
  for (const item of items) {
    const full = path.join(dir, item.name);
    if (item.isDirectory()) {
      out.push(...(await listFilesRecursive(full)));
    } else if (item.isFile()) {
      out.push(full);
    }
  }
  return out;
}

async function findReadyArtifactInDir(
  dir: string
): Promise<Omit<NormalizationResult, "cached"> | null> {
  try {
    const files = await listFilesRecursive(dir);
    if (files.length === 0) return null;

    const preferredOrder: Array<{ ext: string; format: NormalizationResult["format"] }> = [
      { ext: ".chd", format: "chd" },
      { ext: ".pbp", format: "pbp" },
      { ext: ".iso", format: "iso" },
      { ext: ".bin", format: "bin" },
      { ext: ".img", format: "bin" },
      { ext: ".nes", format: "direct" },
      { ext: ".sfc", format: "direct" },
      { ext: ".smc", format: "direct" },
      { ext: ".gba", format: "direct" },
    ];

    for (const pref of preferredOrder) {
      const candidates = files.filter((f) => f.toLowerCase().endsWith(pref.ext));
      if (candidates.length > 0) {
        // Pick largest matching track (e.g. Track 1 data track)
        let bestPath = candidates[0]!;
        let bestSize = 0;
        for (const c of candidates) {
          const st = await stat(c);
          if (st.size > bestSize) {
            bestSize = st.size;
            bestPath = c;
          }
        }
        if (bestSize > 0) {
          return {
            outputFilePath: bestPath,
            format: pref.format,
            sizeBytes: bestSize,
          };
        }
      }
    }
    return null;
  } catch {
    return null;
  }
}
