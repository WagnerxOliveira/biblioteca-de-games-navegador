import { readFile, writeFile } from "node:fs/promises";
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
import type { LibraryCatalog } from "../src/types/library";

const execFileAsync = promisify(execFile);

function formatBytes(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(2)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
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
    const counts = catalog.consoleCounts[cid] ?? { games: 0, rawFiles: 0, totalBytes: 0 };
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

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const shouldNormalize = args.includes("--normalize");
  const shouldUploadR2 = args.includes("--upload-r2");
  const shouldCommit = args.includes("--commit");
  const shouldPush = args.includes("--push");

  const consoleFilterIdx = args.indexOf("--console");
  const consoleFilter =
    consoleFilterIdx !== -1 ? args[consoleFilterIdx + 1] : undefined;
  const gameFilterIdx = args.indexOf("--game");
  const gameFilter = gameFilterIdx !== -1 ? args[gameFilterIdx + 1] : undefined;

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
  const readmeUpdated = await updateReadmeCatalogSection(readmePath, result.catalog);
  if (readmeUpdated) {
    console.log("[sync:games] Tabela dinâmica do README.md atualizada com sucesso.");
  }

  const targetGames = result.catalog.games.filter((g) => {
    if (!g.playable) return false;
    if (consoleFilter && g.consoleId !== consoleFilter) return false;
    if (gameFilter && g.slug !== gameFilter && g.id !== gameFilter) return false;
    return true;
  });

  if (shouldNormalize) {
    console.log(
      `[sync:games] Normalizando ${targetGames.length} jogos selecionados em modo streaming...`
    );
    for (const game of targetGames) {
      const norm = await normalizeEntryForStreaming(workspaceRoot, game);
      console.log(
        `  -> [${game.consoleId.toUpperCase()}] ${game.title}: ${norm.format} (${formatBytes(norm.sizeBytes)}) [cached=${norm.cached}]`
      );
      const lockItem = result.lockFile.entries[game.relativePath];
      if (lockItem) {
        lockItem.normalizedPath = path
          .relative(workspaceRoot, norm.outputFilePath)
          .split(path.sep)
          .join("/");
      }
      if (game.isMultiDisc && game.discs.length > 1) {
        const discFiles: string[] = [];
        for (const d of game.discs) {
          const dNorm = await normalizeEntryForStreaming(
            workspaceRoot,
            game,
            d.discNumber
          );
          discFiles.push(path.basename(dNorm.outputFilePath));
        }
        const m3uOutDir = path.join(
          workspaceRoot,
          ".normalized-media",
          game.consoleId,
          game.slug
        );
        await generateMultiDiscM3uPlaylist(m3uOutDir, game.slug, discFiles);
      }
    }
    await writeFile(
      path.join(workspaceRoot, ".library-lock.json"),
      `${JSON.stringify(result.lockFile, null, 2)}\n`,
      "utf8"
    );
  }

  if (shouldUploadR2) {
    const r2Cfg = getR2ConfigFromEnv();
    if (!r2Cfg) {
      throw new Error(
        "Credenciais Cloudflare R2 ausentes (R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY)."
      );
    }
    const s3 = createR2S3Client(r2Cfg);

    for (const game of targetGames) {
      const lockItem = result.lockFile.entries[game.relativePath];
      if (lockItem?.r2UploadedAt && lockItem.r2Etag) {
        continue;
      }

      const uploadSourcePath = lockItem?.normalizedPath
        ? path.join(workspaceRoot, lockItem.normalizedPath)
        : path.join(workspaceRoot, game.relativePath);

      console.log(
        `[sync:games][R2] Multipart Upload -> ${game.r2Key} (${formatBytes(game.sizeBytes)})...`
      );
      const uploaded = await uploadFileToR2Multipart({
        client: s3,
        bucketName: r2Cfg.bucketName,
        r2Key: game.r2Key,
        localFilePath: uploadSourcePath,
      });

      if (lockItem) {
        lockItem.r2UploadedAt = new Date().toISOString();
        lockItem.r2Etag = uploaded.etag;
      }
    }

    await writeFile(
      path.join(workspaceRoot, ".library-lock.json"),
      `${JSON.stringify(result.lockFile, null, 2)}\n`,
      "utf8"
    );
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
      ["status", "--porcelain", "src/data/catalog.generated.json", ".library-lock.json", "README.md"],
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
