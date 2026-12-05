import { access, readFile, stat, writeFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";
import { CONSOLE_REGISTRY } from "../src/lib/consoles/registry";
import { runLibrarySyncPipeline } from "../src/lib/scanner/pipeline";
import {
  generateMultiDiscM3uPlaylist,
  normalizeEntryForStreaming,
} from "../src/lib/scanner/normalizer";
import {
  createR2S3Client,
  getR2ConfigFromEnv,
  uploadFileToR2Multipart,
} from "../src/lib/storage/r2-client";
import {
  type PendingReleaseUploadItem,
  resolveGitHubRepoSlug,
  uploadItemsToGitHubReleases,
} from "../src/lib/storage/github-release-client";
import type {
  CatalogEntry,
  DiscMember,
  LibraryCatalog,
  LibraryLockFile,
} from "../src/types/library";

const execFileAsync = promisify(execFile);

function formatBytes(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(2)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

async function fileExists(p: string): Promise<boolean> {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
}

export function buildCanonicalR2KeyForDisc(
  game: Pick<CatalogEntry, "consoleId" | "slug" | "discs">,
  discNumber: number,
  actualFilePath: string
): string {
  const cleanTrimmed = actualFilePath.trim().replace(/\s+(\.[a-z0-9]+)$/i, "$1");
  const actualExt = path.extname(cleanTrimmed).toLowerCase() || ".rom";
  const discSuffix = game.discs.length > 1 ? `-disc${discNumber}` : "";
  return `roms/${game.consoleId}/${game.slug}${discSuffix}${actualExt}`;
}

export function buildCanonicalReleaseAssetNameForDisc(
  game: Pick<CatalogEntry, "consoleId" | "slug" | "discs">,
  discNumber: number,
  actualFilePath: string
): string {
  const cleanTrimmed = actualFilePath.trim().replace(/\s+(\.[a-z0-9]+)$/i, "$1");
  const actualExt = path.extname(cleanTrimmed).toLowerCase() || ".rom";
  const discSuffix = game.discs.length > 1 ? `-disc${discNumber}` : "";
  return `${game.consoleId}--${game.slug}${discSuffix}${actualExt}`;
}

export async function normalizeAllDiscsForGame(
  workspaceRoot: string,
  game: CatalogEntry,
  lockFile: LibraryLockFile,
  onLog?: (line: string) => void
): Promise<void> {
  const discsToProcess: DiscMember[] =
    game.discs.length > 0
      ? game.discs
      : [
          {
            discNumber: 1,
            label: "Disco 1",
            relativePath: game.relativePath,
            sizeBytes: game.sizeBytes,
            r2Key: game.r2Key,
          },
        ];

  const discFileNames: string[] = [];

  for (const disc of discsToProcess) {
    const norm = await normalizeEntryForStreaming(
      workspaceRoot,
      game,
      disc.discNumber
    );
    onLog?.(
      `  -> [${game.consoleId.toUpperCase()}] ${game.title} (${disc.label}): ${norm.format} (${formatBytes(norm.sizeBytes)}) [cached=${norm.cached}]`
    );

    const relNorm = path
      .relative(workspaceRoot, norm.outputFilePath)
      .split(path.sep)
      .join("/");

    const discLock = lockFile.entries[disc.relativePath];
    if (discLock) {
      discLock.normalizedPath = relNorm;
    }

    disc.r2Key = buildCanonicalR2KeyForDisc(
      game,
      disc.discNumber,
      norm.outputFilePath
    );
    discFileNames.push(path.basename(norm.outputFilePath));
  }

  if (game.discs[0]) {
    game.r2Key = game.discs[0].r2Key;
  }

  if (game.isMultiDisc && discsToProcess.length > 1) {
    const m3uOutDir = path.join(
      workspaceRoot,
      ".normalized-media",
      game.consoleId,
      game.slug
    );
    await generateMultiDiscM3uPlaylist(m3uOutDir, game.slug, discFileNames);
  }
}

export async function resolveDiscUploadArtifact(
  workspaceRoot: string,
  game: CatalogEntry,
  disc: DiscMember,
  lockFile: LibraryLockFile,
  autoNormalizeIfNeeded = true
): Promise<string> {
  const discLock = lockFile.entries[disc.relativePath];

  if (discLock?.normalizedPath) {
    const absNorm = path.join(workspaceRoot, discLock.normalizedPath);
    if (await fileExists(absNorm)) {
      disc.r2Key = buildCanonicalR2KeyForDisc(game, disc.discNumber, absNorm);
      if (disc.discNumber === (game.discs[0]?.discNumber ?? 1)) {
        game.r2Key = disc.r2Key;
      }
      return absNorm;
    }
  }

  if (autoNormalizeIfNeeded && game.needsNormalization) {
    const norm = await normalizeEntryForStreaming(
      workspaceRoot,
      game,
      disc.discNumber
    );
    const relNorm = path
      .relative(workspaceRoot, norm.outputFilePath)
      .split(path.sep)
      .join("/");
    if (discLock) {
      discLock.normalizedPath = relNorm;
    }
    disc.r2Key = buildCanonicalR2KeyForDisc(
      game,
      disc.discNumber,
      norm.outputFilePath
    );
    if (disc.discNumber === (game.discs[0]?.discNumber ?? 1)) {
      game.r2Key = disc.r2Key;
    }
    return norm.outputFilePath;
  }

  const rawPath = path.join(workspaceRoot, disc.relativePath);
  disc.r2Key = buildCanonicalR2KeyForDisc(game, disc.discNumber, rawPath);
  if (disc.discNumber === (game.discs[0]?.discNumber ?? 1)) {
    game.r2Key = disc.r2Key;
  }
  return rawPath;
}

export function renderMarkdownCatalogTable(catalog: LibraryCatalog): string {
  const lines: string[] = [
    "| Console | Core WebAssembly | Arquitetura | Jogos Jogáveis | Arquivos Auditados | Volume Físico |",
    "| :--- | :--- | :---: | :---: | :---: | ---: |",
  ];

  let sumGames = 0;
  let sumFiles = 0;

  for (const cid of catalog.activeConsoles) {
    const profile = CONSOLE_REGISTRY[cid];
    const counts = catalog.consoleCounts[cid] ?? {
      games: 0,
      rawFiles: 0,
      totalBytes: 0,
    };
    sumGames += counts.games;
    sumFiles += counts.rawFiles;
    lines.push(
      `| **${profile.name}** (\`${profile.shortName}\`) | \`${profile.primaryCore}\` | ${profile.bits} (${profile.releaseYear}) | **${counts.games}** | ${counts.rawFiles} | ${formatBytes(counts.totalBytes)} |`
    );
  }

  lines.push(
    `| **TOTAL CONSOLIDADO** | **Dual-Engine WASM** | **8-Bit → 128-Bit** | **${sumGames}** | **${sumFiles}** | **${formatBytes(catalog.totalPhysicalBytes)}** |`
  );

  return lines.join("\n");
}

export async function updateReadmeCatalogSection(
  readmePath: string,
  catalog: LibraryCatalog
): Promise<boolean> {
  try {
    const content = await readFile(readmePath, "utf8");
    const startMarker = "<!-- CATALOG_SUMMARY_START -->";
    const endMarker = "<!-- CATALOG_SUMMARY_END -->";
    const sIdx = content.indexOf(startMarker);
    const eIdx = content.indexOf(endMarker);
    if (sIdx === -1 || eIdx === -1 || eIdx <= sIdx) {
      return false;
    }

    const tableMd = renderMarkdownCatalogTable(catalog);
    const updated =
      content.slice(0, sIdx + startMarker.length) +
      `\n\n${tableMd}\n\n` +
      content.slice(eIdx);

    if (updated !== content) {
      await writeFile(readmePath, updated, "utf8");
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

async function persistLockAndCatalog(
  workspaceRoot: string,
  lockFile: LibraryLockFile,
  catalog: LibraryCatalog
): Promise<void> {
  lockFile.updatedAt = new Date().toISOString();
  catalog.generatedAt = new Date().toISOString();
  await writeFile(
    path.join(workspaceRoot, ".library-lock.json"),
    `${JSON.stringify(lockFile, null, 2)}\n`,
    "utf8"
  );
  await writeFile(
    path.join(workspaceRoot, "src", "data", "catalog.generated.json"),
    `${JSON.stringify(catalog, null, 2)}\n`,
    "utf8"
  );
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const shouldNormalize = args.includes("--normalize");
  const explicitR2 = args.includes("--upload-r2");
  const explicitGitHub =
    args.includes("--upload-gh-release") || args.includes("--upload-github");
  const autoCloud = args.includes("--upload-cloud");
  const forceUpload = args.includes("--force-upload");
  const shouldCommit = args.includes("--commit");
  const shouldPush = args.includes("--push");

  const r2Cfg = getR2ConfigFromEnv();
  const shouldUploadR2 = explicitR2 || (autoCloud && Boolean(r2Cfg));
  const shouldUploadGitHub = explicitGitHub || (autoCloud && !r2Cfg);

  const consoleFilterIdx = args.indexOf("--console");
  const consoleFilter =
    consoleFilterIdx !== -1 ? args[consoleFilterIdx + 1] : undefined;
  const gameFilterIdx = args.indexOf("--game");
  const gameFilter = gameFilterIdx !== -1 ? args[gameFilterIdx + 1] : undefined;
  const maxSizeIdx = args.indexOf("--max-size-mb");
  const maxSizeMb =
    maxSizeIdx !== -1 ? Number(args[maxSizeIdx + 1]) : undefined;
  const limitIdx = args.indexOf("--limit");
  const maxGamesLimit =
    limitIdx !== -1 ? Number(args[limitIdx + 1]) : undefined;

  const workspaceRoot = path.resolve(
    process.env.LOCAL_ROMS_ROOT_DIR?.trim() || process.cwd()
  );

  console.log(`\n[sync:games] Escaneando workspace: ${workspaceRoot}`);
  const result = await runLibrarySyncPipeline({
    workspaceRoot,
    writeOutputs: true,
  });

  console.log(
    `[sync:games] Concluído em ${result.durationMs}ms | Arquivos físicos: ${result.catalog.totalPhysicalFilesScanned} (${formatBytes(result.catalog.totalPhysicalBytes)}) | Jogos jogáveis: ${result.catalog.totalPlayableGames}`
  );
  console.log(
    `[sync:games] Cache incremental O(1): ${result.cacheHits} hits | ${result.cacheMisses} processados | ${result.removedStaleEntries} órfãos removidos`
  );
  console.log(
    `[sync:games] Anomalias diagnosticadas: ${result.catalog.anomalies.length}`
  );

  const readmePath = path.join(workspaceRoot, "README.md");
  const readmeUpdated = await updateReadmeCatalogSection(
    readmePath,
    result.catalog
  );
  if (readmeUpdated) {
    console.log(
      "[sync:games] Tabela dinâmica do README.md atualizada com sucesso."
    );
  }

  let targetGames = result.catalog.games.filter((g) => {
    if (!g.playable) return false;
    if (consoleFilter && g.consoleId !== consoleFilter) return false;
    if (gameFilter && g.slug !== gameFilter && g.id !== gameFilter) return false;
    if (
      maxSizeMb !== undefined &&
      Number.isFinite(maxSizeMb) &&
      g.sizeBytes > maxSizeMb * 1024 * 1024
    ) {
      return false;
    }
    return true;
  });

  if (maxGamesLimit !== undefined && Number.isFinite(maxGamesLimit) && maxGamesLimit > 0) {
    targetGames = targetGames.sort((a, b) => a.sizeBytes - b.sizeBytes).slice(0, maxGamesLimit);
  }

  if (shouldNormalize) {
    console.log(
      `[sync:games] Normalizando todos os discos de ${targetGames.length} jogos selecionados em modo streaming...`
    );
    for (const game of targetGames) {
      await normalizeAllDiscsForGame(
        workspaceRoot,
        game,
        result.lockFile,
        (line) => console.log(line)
      );
    }
    await persistLockAndCatalog(workspaceRoot, result.lockFile, result.catalog);
  }

  if (shouldUploadR2) {
    if (!r2Cfg) {
      throw new Error(
        "Credenciais Cloudflare R2 ausentes (R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY)."
      );
    }
    const s3 = createR2S3Client(r2Cfg);

    for (const game of targetGames) {
      for (const disc of game.discs) {
        const discLock = result.lockFile.entries[disc.relativePath];
        if (!forceUpload && discLock?.r2UploadedAt && discLock.r2Etag) {
          continue;
        }

        const uploadSourcePath = await resolveDiscUploadArtifact(
          workspaceRoot,
          game,
          disc,
          result.lockFile,
          true
        );
        const st = await stat(uploadSourcePath);

        console.log(
          `[sync:games][R2] Multipart Upload (${disc.label}) -> ${disc.r2Key} (${formatBytes(st.size)})...`
        );
        const uploaded = await uploadFileToR2Multipart({
          client: s3,
          bucketName: r2Cfg.bucketName,
          r2Key: disc.r2Key,
          localFilePath: uploadSourcePath,
        });

        if (discLock) {
          discLock.r2UploadedAt = new Date().toISOString();
          discLock.r2Etag = uploaded.etag;
        }
      }
    }

    await persistLockAndCatalog(workspaceRoot, result.lockFile, result.catalog);
  }

  if (shouldUploadGitHub) {
    const repoSlug = await resolveGitHubRepoSlug(workspaceRoot);
    const pendingItems: PendingReleaseUploadItem[] = [];
    const bindingTargets = new Map<
      string,
      { game: CatalogEntry; disc: DiscMember }
    >();

    for (const game of targetGames) {
      for (const disc of game.discs) {
        const discLock = result.lockFile.entries[disc.relativePath];
        if (!forceUpload && discLock?.cloudMedia?.parts?.length) {
          disc.cloudMedia = discLock.cloudMedia;
          if (disc.discNumber === (game.discs[0]?.discNumber ?? 1)) {
            game.cloudMedia = discLock.cloudMedia;
          }
          continue;
        }

        if (game.needsNormalization && !discLock?.normalizedPath) {
          console.log(
            `[sync:games][Cloud] Extraindo/normalizando ${game.title} (${disc.label}) para streaming Range 206...`
          );
        }

        const uploadSourcePath = await resolveDiscUploadArtifact(
          workspaceRoot,
          game,
          disc,
          result.lockFile,
          true
        );

        const canonicalAssetBaseName = buildCanonicalReleaseAssetNameForDisc(
          game,
          disc.discNumber,
          uploadSourcePath
        );

        pendingItems.push({
          keyId: disc.relativePath,
          consoleId: game.consoleId,
          localFilePath: uploadSourcePath,
          canonicalAssetBaseName,
        });
        bindingTargets.set(disc.relativePath, { game, disc });
      }
    }

    if (pendingItems.length === 0) {
      console.log(
        `[sync:games][Cloud] Todos os ${targetGames.length} jogos selecionados já estão sincronizados na nuvem (0 deltas).`
      );
    } else {
      console.log(
        `[sync:games][Cloud] Publicando ${pendingItems.length} artefatos binários em GitHub Releases (${repoSlug})...`
      );
      const uploadedMap = await uploadItemsToGitHubReleases({
        workspaceRoot,
        repoSlug,
        items: pendingItems,
        onProgress: (msg) => console.log(msg),
      });

      for (const [relPath, descriptor] of uploadedMap.entries()) {
        const lockEntry = result.lockFile.entries[relPath];
        if (lockEntry) {
          lockEntry.cloudMedia = descriptor;
        }
        const target = bindingTargets.get(relPath);
        if (target) {
          target.disc.cloudMedia = descriptor;
          if (
            target.disc.discNumber ===
            (target.game.discs[0]?.discNumber ?? 1)
          ) {
            target.game.cloudMedia = descriptor;
          }
        }
      }

      await persistLockAndCatalog(
        workspaceRoot,
        result.lockFile,
        result.catalog
      );
      console.log(
        `[sync:games][Cloud] ${uploadedMap.size} artefatos publicados e vinculados ao catalog.generated.json!`
      );
    }
  }

  if (shouldCommit || shouldPush) {
    await execFileAsync(
      "git",
      [
        "add",
        "src/data/catalog.generated.json",
        ".library-lock.json",
        "README.md",
      ],
      { cwd: workspaceRoot }
    );

    const { stdout: diffOut } = await execFileAsync(
      "git",
      [
        "status",
        "--porcelain",
        "src/data/catalog.generated.json",
        ".library-lock.json",
        "README.md",
      ],
      { cwd: workspaceRoot }
    );

    if (diffOut.trim().length > 0) {
      const msg = `chore(catalog): sync ${result.catalog.totalPlayableGames} games across ${result.catalog.activeConsoles.length} consoles`;
      await execFileAsync("git", ["commit", "-m", msg], { cwd: workspaceRoot });
      console.log(`[sync:games][git] Commit criado: ${msg}`);
      if (shouldPush) {
        await execFileAsync("git", ["push"], { cwd: workspaceRoot });
        console.log("[sync:games][git] Push concluído com sucesso.");
      }
    } else {
      console.log("[sync:games][git] Nenhuma alteração no catálogo para commit.");
    }
  }
}

const isDirectRun =
  process.argv[1] &&
  path.resolve(process.argv[1]).toLowerCase().endsWith("sync-games.ts");

if (isDirectRun) {
  main().catch((err: unknown) => {
    console.error("[sync:games] Erro fatal:", err);
    process.exit(1);
  });
}
