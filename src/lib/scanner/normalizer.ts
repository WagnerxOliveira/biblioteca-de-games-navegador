import { mkdir, readdir, stat, writeFile, rm } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";
import { path7za } from "7zip-bin";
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

/**
 * Extracts and normalizes heavy archives (.zip, .7z, .rar, .zip.7z, .bin.ecm)
 * onto local disk using streaming subprocesses (zero large Node.js heap buffers),
 * producing HTTP 206 Range-ready disc/ROM images inside `.normalized-media/`.
 */
export async function normalizeEntryForStreaming(
  workspaceRoot: string,
  entry: CatalogEntry
): Promise<NormalizationResult> {
  const sourcePath = joinRuntimePath(workspaceRoot, entry.relativePath);
  const outDir = joinRuntimePath(
    workspaceRoot,
    ".normalized-media",
    entry.consoleId,
    entry.slug
  );

  await mkdir(outDir, { recursive: true });

  // Fast cache check: if normalized primary artifact already exists on disk, reuse O(1)
  const existing = await findReadyArtifactInDir(outDir);
  if (existing) {
    return { ...existing, cached: true };
  }

  // If raw file is already uncompressed (.nes, .smc, .iso, .chd, .pbp), return directly
  if (
    entry.containerFormat === "nes" ||
    entry.containerFormat === "snes-rom" ||
    entry.containerFormat === "gba" ||
    entry.containerFormat === "iso9660" ||
    entry.containerFormat === "chd" ||
    entry.containerFormat === "pbp"
  ) {
    const st = await stat(sourcePath);
    return {
      outputFilePath: sourcePath,
      format:
        entry.containerFormat === "iso9660"
          ? "iso"
          : entry.containerFormat === "chd"
            ? "chd"
            : entry.containerFormat === "pbp"
              ? "pbp"
              : "direct",
      sizeBytes: st.size,
      cached: true,
    };
  }

  // Extract archive to outDir via bsdtar (handles RAR5, RAR4, 7z, ZIP, ZIP64) or 7za fallback
  const tarBin = process.platform === "win32" ? "tar.exe" : "tar";
  let extractedOk = false;
  try {
    await execFileAsync(tarBin, ["-xf", sourcePath, "-C", outDir], {
      timeout: 15 * 60 * 1000,
      maxBuffer: 4 * 1024 * 1024,
    });
    extractedOk = true;
  } catch {
    await execFileAsync(path7za, ["x", "-y", `-o${outDir}`, sourcePath], {
      timeout: 15 * 60 * 1000,
      maxBuffer: 4 * 1024 * 1024,
    });
    extractedOk = true;
  }

  if (!extractedOk) {
    throw new Error(`Failed to extract archive: ${entry.relativePath}`);
  }

  // Walk extracted files to handle `.bin.ecm` sector reconstruction and optional `chdman`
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
    throw new Error(`No streamable ROM/ISO artifact found after extracting ${entry.relativePath}`);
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
