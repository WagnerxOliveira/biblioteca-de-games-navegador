import { createReadStream, createWriteStream } from "node:fs";
import { copyFile, link, mkdir, rm, stat } from "node:fs/promises";
import { execFile } from "node:child_process";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import path from "node:path";
import type {
  CloudMediaDescriptor,
  CloudMediaPart,
  ConsoleId,
} from "@/types/library";

const execFileAsync = promisify(execFile);

/**
 * GitHub Releases enforces a strict 2 GiB (2,147,483,648 bytes) per-asset ceiling.
 * Any larger disc image (such as 4.3 GB DVD5 or 8.5 GB DVD9 Dual-Layer ISOs) is
 * deterministically split into 1,900 MiB parts and virtually reassembled by byte-range
 * in `/api/rom/[id]`.
 */
export const GITHUB_RELEASE_MAX_PART_BYTES = 1900 * 1024 * 1024;

const ensuredReleaseTags = new Set<string>();

export async function resolveGitHubRepoSlug(cwd: string): Promise<string> {
  const envRepo = process.env.GITHUB_MEDIA_REPO?.trim() || process.env.GITHUB_REPOSITORY?.trim();
  if (envRepo && /^[^/\s]+\/[^/\s]+$/.test(envRepo)) {
    return envRepo;
  }

  const { stdout } = await execFileAsync(
    "git",
    ["remote", "get-url", "origin"],
    { cwd }
  );
  const remote = stdout.trim();
  const httpsMatch = /github\.com[/:]([^/\s]+)\/([^/\s]+?)(?:\.git)?$/i.exec(remote);
  if (!httpsMatch?.[1] || !httpsMatch[2]) {
    throw new Error(
      `Não foi possível identificar o repositório GitHub a partir do remote '${remote}'. Defina GITHUB_MEDIA_REPO=owner/repo.`
    );
  }
  return `${httpsMatch[1]}/${httpsMatch[2]}`;
}

export function buildReleaseTagForConsole(consoleId: ConsoleId): string {
  return `media-${consoleId}-v1`;
}

export function sanitizeReleaseAssetName(rawName: string): string {
  const ext = path.extname(rawName.trim()).toLowerCase();
  const stem = rawName
    .trim()
    .slice(0, rawName.trim().length - ext.length)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");
  const cleanExt = ext.replace(/[^.a-z0-9]/g, "") || ".bin";
  return `${stem || "asset"}${cleanExt}`;
}

export function buildPublicReleaseAssetUrl(
  repoSlug: string,
  releaseTag: string,
  assetName: string
): string {
  return `https://github.com/${repoSlug}/releases/download/${encodeURIComponent(releaseTag)}/${encodeURIComponent(assetName)}`;
}

export async function ensureGitHubReleaseExists(
  repoSlug: string,
  releaseTag: string,
  consoleId: ConsoleId,
  cwd: string
): Promise<void> {
  const cacheKey = `${repoSlug}:${releaseTag}`;
  if (ensuredReleaseTags.has(cacheKey)) return;

  try {
    await execFileAsync(
      "gh",
      ["release", "view", releaseTag, "-R", repoSlug, "--json", "tagName"],
      { cwd, timeout: 20_000 }
    );
    ensuredReleaseTags.add(cacheKey);
    return;
  } catch {
    await execFileAsync(
      "gh",
      [
        "release",
        "create",
        releaseTag,
        "-R",
        repoSlug,
        "--title",
        `Cloud Media Plane — ${consoleId.toUpperCase()} (${releaseTag})`,
        "--notes",
        "Automated Split-Plane Binary Media Assets (HTTP 206 Partial Content Range Streaming outside .git history).",
      ],
      { cwd, timeout: 30_000 }
    );
    ensuredReleaseTags.add(cacheKey);
  }
}

async function stageCleanNamedFile(
  sourceFilePath: string,
  stagedFilePath: string
): Promise<void> {
  await rm(stagedFilePath, { force: true });
  try {
    await link(sourceFilePath, stagedFilePath);
  } catch {
    await copyFile(sourceFilePath, stagedFilePath);
  }
}

async function writeFileByteSlice(
  sourceFilePath: string,
  destFilePath: string,
  start: number,
  endInclusive: number
): Promise<void> {
  await rm(destFilePath, { force: true });
  await pipeline(
    createReadStream(sourceFilePath, {
      start,
      end: endInclusive,
      highWaterMark: 4 * 1024 * 1024,
    }),
    createWriteStream(destFilePath)
  );
}

export function inferCloudMediaFormatFromExt(
  ext: string
): CloudMediaDescriptor["format"] {
  switch (ext.toLowerCase()) {
    case ".iso":
      return "iso";
    case ".bin":
    case ".img":
      return "bin";
    case ".chd":
      return "chd";
    case ".pbp":
      return "pbp";
    case ".cso":
      return "cso";
    case ".zip":
      return "zip";
    default:
      return "direct";
  }
}

export interface PendingReleaseUploadItem {
  keyId: string;
  consoleId: ConsoleId;
  localFilePath: string;
  canonicalAssetBaseName: string;
}

/**
 * Uploads one or more local ROM/ISO/BIN/PBP/CHD artifacts to GitHub Releases outside `.git` history.
 * - Single-part files (<= 1,900 MiB) are uploaded in fast multi-file batches via `gh release upload`.
 * - Multi-part files (> 1,900 MiB) are sliced on the fly into `.part000`, `.part001`, ... without full RAM buffering.
 */
export async function uploadItemsToGitHubReleases(params: {
  workspaceRoot: string;
  repoSlug: string;
  items: readonly PendingReleaseUploadItem[];
  onProgress?: (msg: string) => void;
}): Promise<Map<string, CloudMediaDescriptor>> {
  const { workspaceRoot, repoSlug, items, onProgress } = params;
  const results = new Map<string, CloudMediaDescriptor>();
  if (items.length === 0) return results;

  const stagingDir = path.join(workspaceRoot, ".cache", "gh-release-staging");
  await mkdir(stagingDir, { recursive: true });

  try {
    // Group single-part items by console release tag for fast concurrent batch uploads
    const singlePartByConsole = new Map<
      ConsoleId,
      Array<{
        item: PendingReleaseUploadItem;
        assetName: string;
        stagedPath: string;
        sizeBytes: number;
      }>
    >();

    const multiPartItems: Array<{
      item: PendingReleaseUploadItem;
      sizeBytes: number;
    }> = [];

    for (const item of items) {
      const st = await stat(item.localFilePath);
      if (st.size <= GITHUB_RELEASE_MAX_PART_BYTES) {
        const assetName = sanitizeReleaseAssetName(item.canonicalAssetBaseName);
        const stagedPath = path.join(stagingDir, assetName);
        const arr = singlePartByConsole.get(item.consoleId) ?? [];
        arr.push({ item, assetName, stagedPath, sizeBytes: st.size });
        singlePartByConsole.set(item.consoleId, arr);
      } else {
        multiPartItems.push({ item, sizeBytes: st.size });
      }
    }

    // 1. Batch upload single-part items (chunks of up to 20 files per `gh release upload`)
    for (const [consoleId, group] of singlePartByConsole.entries()) {
      const releaseTag = buildReleaseTagForConsole(consoleId);
      await ensureGitHubReleaseExists(repoSlug, releaseTag, consoleId, workspaceRoot);

      const BATCH_SIZE = 20;
      for (let i = 0; i < group.length; i += BATCH_SIZE) {
        const slice = group.slice(i, i + BATCH_SIZE);
        for (const entry of slice) {
          await stageCleanNamedFile(entry.item.localFilePath, entry.stagedPath);
        }

        const batchBytes = slice.reduce((acc, s) => acc + s.sizeBytes, 0);
        onProgress?.(
          `[GitHub Release ${releaseTag}] Enviando lote ${Math.floor(i / BATCH_SIZE) + 1}/${Math.ceil(group.length / BATCH_SIZE)} (${slice.length} arquivos, ${(batchBytes / 1024 ** 2).toFixed(2)} MB)...`
        );

        try {
          await execFileAsync(
            "gh",
            [
              "release",
              "upload",
              releaseTag,
              ...slice.map((s) => s.stagedPath),
              "--clobber",
              "-R",
              repoSlug,
            ],
            {
              cwd: workspaceRoot,
              timeout: 45 * 60 * 1000,
              maxBuffer: 8 * 1024 * 1024,
            }
          );

          const nowIso = new Date().toISOString();
          for (const entry of slice) {
            const ext = path.extname(entry.assetName).toLowerCase();
            results.set(entry.item.keyId, {
              provider: "github-release",
              releaseTag,
              fileName: entry.assetName,
              format: inferCloudMediaFormatFromExt(ext),
              totalBytes: entry.sizeBytes,
              parts: [
                {
                  url: buildPublicReleaseAssetUrl(repoSlug, releaseTag, entry.assetName),
                  sizeBytes: entry.sizeBytes,
                },
              ],
              uploadedAt: nowIso,
            });
          }
        } finally {
          for (const entry of slice) {
            await rm(entry.stagedPath, { force: true });
          }
        }
      }
    }

    // 2. Upload multi-part items (> 1,900 MiB) sequentially part-by-part
    for (const { item, sizeBytes } of multiPartItems) {
      const releaseTag = buildReleaseTagForConsole(item.consoleId);
      await ensureGitHubReleaseExists(
        repoSlug,
        releaseTag,
        item.consoleId,
        workspaceRoot
      );

      const cleanFull = sanitizeReleaseAssetName(item.canonicalAssetBaseName);
      const ext = path.extname(cleanFull).toLowerCase();
      const partCount = Math.ceil(sizeBytes / GITHUB_RELEASE_MAX_PART_BYTES);
      const parts: CloudMediaPart[] = [];

      for (let p = 0; p < partCount; p++) {
        const start = p * GITHUB_RELEASE_MAX_PART_BYTES;
        const end = Math.min(sizeBytes - 1, start + GITHUB_RELEASE_MAX_PART_BYTES - 1);
        const partLen = end - start + 1;
        const partAssetName = `${cleanFull}.part${String(p).padStart(3, "0")}`;
        const partFilePath = path.join(stagingDir, partAssetName);

        onProgress?.(
          `[GitHub Release ${releaseTag}] Fatiando & enviando ${partAssetName} (${(partLen / 1024 ** 2).toFixed(1)} MB, parte ${p + 1}/${partCount})...`
        );

        try {
          await writeFileByteSlice(item.localFilePath, partFilePath, start, end);
          await execFileAsync(
            "gh",
            [
              "release",
              "upload",
              releaseTag,
              partFilePath,
              "--clobber",
              "-R",
              repoSlug,
            ],
            {
              cwd: workspaceRoot,
              timeout: 45 * 60 * 1000,
              maxBuffer: 8 * 1024 * 1024,
            }
          );
          parts.push({
            url: buildPublicReleaseAssetUrl(repoSlug, releaseTag, partAssetName),
            sizeBytes: partLen,
          });
        } finally {
          await rm(partFilePath, { force: true });
        }
      }

      results.set(item.keyId, {
        provider: "github-release",
        releaseTag,
        fileName: cleanFull,
        format: inferCloudMediaFormatFromExt(ext),
        totalBytes: sizeBytes,
        parts,
        uploadedAt: new Date().toISOString(),
      });
    }
  } finally {
    await rm(stagingDir, { recursive: true, force: true }).catch(() => {});
  }

  return results;
}
