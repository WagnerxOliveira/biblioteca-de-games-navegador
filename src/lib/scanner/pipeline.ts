import { readdir, readFile, stat, writeFile, mkdir } from "node:fs/promises";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { promisify } from "node:util";
import path from "node:path";
import type {
  AnomalyReport,
  CatalogEntry,
  ConsoleId,
  ContainerMagicFormat,
  FolderAuditStat,
  LibraryCatalog,
  LibraryLockFile,
  LockEntry,
} from "@/types/library";
import { resolveConsoleFromFolderName } from "@/lib/consoles/registry";
import { computeFastFileFingerprint } from "./fingerprint";
import { inspectFileMagicBytes } from "./magic-bytes";
import {
  inferConsoleFromBinarySignature,
  inspectArchiveEntries,
  selectPrimaryInnerEntry,
} from "./archive-inspector";
import { enrichGameMetadata } from "./metadata-enricher";

const IGNORED_WORKSPACE_DIRS = new Set([
  ".git",
  ".github",
  ".next",
  ".vercel",
  ".turbo",
  ".cache",
  ".rom-cache",
  ".normalized-media",
  "node_modules",
  "public",
  "src",
  "scripts",
  "tests",
  "supabase",
  "coverage",
  "dist",
  "out",
  "build",
  "tmp",
]);

export interface SyncPipelineOptions {
  workspaceRoot: string;
  lockFilePath?: string;
  catalogOutputPath?: string;
  writeOutputs?: boolean;
  chdmanAvailable?: boolean;
}

const execFileAsync = promisify(execFile);
let cachedChdmanAvailable: boolean | null = null;

export async function isChdmanInstalled(): Promise<boolean> {
  if (cachedChdmanAvailable !== null) return cachedChdmanAvailable;
  const checkCmd = process.platform === "win32" ? "where.exe" : "which";
  try {
    await execFileAsync(checkCmd, ["chdman"], { timeout: 2500 });
    cachedChdmanAvailable = true;
  } catch {
    cachedChdmanAvailable = false;
  }
  return cachedChdmanAvailable;
}

export function resolveArtifactNormalizationPlan(params: {
  consoleId: ConsoleId;
  rawFileName: string;
  innerExt: string;
  primaryInnerFile: string;
  innerFiles: readonly string[];
  containerFormat: ContainerMagicFormat;
  normalizedPath?: string;
  chdmanAvailable: boolean;
}): {
  needsNormalization: boolean;
  normalizationFormat: CatalogEntry["normalizationFormat"];
  targetExt: string;
} {
  const {
    consoleId,
    rawFileName,
    innerExt,
    primaryInnerFile,
    innerFiles,
    containerFormat,
    normalizedPath,
    chdmanAvailable,
  } = params;

  const primaryLower = primaryInnerFile.toLowerCase();
  const lowerInnerList = innerFiles.map((f) => f.toLowerCase());
  const hasEcm =
    innerExt === ".bin.ecm" || lowerInnerList.some((f) => f.endsWith(".ecm"));
  const hasCue = lowerInnerList.some((f) => f.endsWith(".cue"));
  const hasPbp =
    innerExt === ".pbp" ||
    primaryLower.endsWith("eboot.pbp") ||
    lowerInnerList.some((f) => f.endsWith(".pbp"));
  const hasChd =
    containerFormat === "chd" ||
    innerExt === ".chd" ||
    lowerInnerList.some((f) => f.endsWith(".chd"));
  const hasIso =
    containerFormat === "iso9660" ||
    innerExt === ".iso" ||
    lowerInnerList.some((f) => f.endsWith(".iso"));
  const hasBin =
    innerExt === ".bin" || lowerInnerList.some((f) => f.endsWith(".bin"));
  const hasImg =
    innerExt === ".img" || lowerInnerList.some((f) => f.endsWith(".img"));

  const needsNormalization =
    consoleId === "ps1" || consoleId === "ps2" || hasEcm;

  // 1. If a real normalized artifact path already exists in lockfile, trust its exact extension
  if (normalizedPath) {
    const actualExt = path.extname(normalizedPath.trim()).toLowerCase();
    if (actualExt === ".chd") {
      return { needsNormalization, normalizationFormat: "chd", targetExt: ".chd" };
    }
    if (actualExt === ".pbp") {
      return { needsNormalization, normalizationFormat: "pbp", targetExt: ".pbp" };
    }
    if (actualExt === ".iso") {
      return { needsNormalization, normalizationFormat: "iso", targetExt: ".iso" };
    }
    if (actualExt === ".bin" || actualExt === ".img") {
      return {
        needsNormalization,
        normalizationFormat: hasEcm ? "unecm-bin" : "bin",
        targetExt: actualExt,
      };
    }
    if (actualExt) {
      return {
        needsNormalization,
        normalizationFormat: "direct",
        targetExt: actualExt,
      };
    }
  }

  // 2. Deterministic pre-normalization prediction matching `normalizeEntryForStreaming`
  if (hasPbp) {
    return { needsNormalization, normalizationFormat: "pbp", targetExt: ".pbp" };
  }
  if (hasChd) {
    return { needsNormalization, normalizationFormat: "chd", targetExt: ".chd" };
  }
  if (hasEcm) {
    return {
      needsNormalization: true,
      normalizationFormat: chdmanAvailable && hasCue ? "chd" : "unecm-bin",
      targetExt: chdmanAvailable && hasCue ? ".chd" : ".bin",
    };
  }
  if (consoleId === "ps2") {
    if (hasIso) {
      return { needsNormalization: true, normalizationFormat: "iso", targetExt: ".iso" };
    }
    if (chdmanAvailable && hasCue) {
      return { needsNormalization: true, normalizationFormat: "chd", targetExt: ".chd" };
    }
    if (hasBin) {
      return { needsNormalization: true, normalizationFormat: "bin", targetExt: ".bin" };
    }
    if (hasImg) {
      return { needsNormalization: true, normalizationFormat: "bin", targetExt: ".img" };
    }
    return { needsNormalization: true, normalizationFormat: "iso", targetExt: ".iso" };
  }
  if (consoleId === "ps1") {
    if (chdmanAvailable && hasCue) {
      return { needsNormalization: true, normalizationFormat: "chd", targetExt: ".chd" };
    }
    if (hasIso) {
      return { needsNormalization: true, normalizationFormat: "iso", targetExt: ".iso" };
    }
    if (hasImg && !hasBin) {
      return { needsNormalization: true, normalizationFormat: "bin", targetExt: ".img" };
    }
    return { needsNormalization: true, normalizationFormat: "bin", targetExt: ".bin" };
  }

  const cleanExt = path.extname(rawFileName.trim()).toLowerCase() || ".rom";
  return {
    needsNormalization: false,
    normalizationFormat: "direct",
    targetExt: cleanExt,
  };
}

export interface SyncPipelineStats {
  catalog: LibraryCatalog;
  lockFile: LibraryLockFile;
  cacheHits: number;
  cacheMisses: number;
  removedStaleEntries: number;
  durationMs: number;
}

function slugify(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

async function loadExistingLockFile(lockPath: string): Promise<LibraryLockFile> {
  try {
    const raw = await readFile(lockPath, "utf8");
    const parsed = JSON.parse(raw) as LibraryLockFile;
    if (parsed && parsed.schemaVersion === "1.0.0" && parsed.entries) {
      return parsed;
    }
  } catch {
    // Fresh lockfile
  }
  return {
    schemaVersion: "1.0.0",
    updatedAt: new Date().toISOString(),
    entries: {},
  };
}

async function collectFilesInConsoleFolder(folderAbsPath: string): Promise<string[]> {
  const results: string[] = [];
  const items = await readdir(folderAbsPath, { withFileTypes: true });
  for (const item of items) {
    const full = path.join(folderAbsPath, item.name);
    if (item.isDirectory()) {
      results.push(...(await collectFilesInConsoleFolder(full)));
    } else if (item.isFile()) {
      const lower = item.name.toLowerCase();
      if (lower === "thumbs.db" || lower === ".ds_store" || lower === "desktop.ini") {
        continue;
      }
      results.push(full);
    }
  }
  return results.sort((a, b) => a.localeCompare(b));
}

/**
 * Core O(N) discovery + O(1) memoized incremental synchronization pipeline.
 */
export async function runLibrarySyncPipeline(
  options: SyncPipelineOptions
): Promise<SyncPipelineStats> {
  const startTime = performance.now();
  const workspaceRoot = path.resolve(options.workspaceRoot);
  const lockFilePath =
    options.lockFilePath ?? path.join(workspaceRoot, ".library-lock.json");
  const catalogOutputPath =
    options.catalogOutputPath ??
    path.join(workspaceRoot, "src", "data", "catalog.generated.json");
  const writeOutputs = options.writeOutputs ?? true;

  const prevLock = await loadExistingLockFile(lockFilePath);
  const nextLockEntries: Record<string, LockEntry> = {};
  const chdmanAvailable =
    options.chdmanAvailable ?? (await isChdmanInstalled());

  let cacheHits = 0;
  let cacheMisses = 0;

  const rootItems = await readdir(workspaceRoot, { withFileTypes: true });
  const folderAudit: FolderAuditStat[] = [];
  const allAnomalies: AnomalyReport[] = [];
  const rawEntries: CatalogEntry[] = [];

  let totalPhysicalFilesScanned = 0;
  let totalPhysicalBytes = 0;

  for (const dirEntry of rootItems) {
    if (!dirEntry.isDirectory()) continue;
    if (dirEntry.name.startsWith(".") || IGNORED_WORKSPACE_DIRS.has(dirEntry.name)) {
      continue;
    }

    const folderResolution = resolveConsoleFromFolderName(dirEntry.name);
    if (!folderResolution) continue;

    const declaredConsole = folderResolution.profile;
    const folderAbsPath = path.join(workspaceRoot, dirEntry.name);
    const filesInFolder = await collectFilesInConsoleFolder(folderAbsPath);

    let folderBytes = 0;

    for (const fileAbsPath of filesInFolder) {
      const relPathPosix = path
        .relative(workspaceRoot, fileAbsPath)
        .split(path.sep)
        .join("/");
      const rawFileName = path.basename(fileAbsPath);
      const fileStat = await stat(fileAbsPath);
      const sizeBytes = fileStat.size;
      const mtimeMs = Math.trunc(fileStat.mtimeMs);

      totalPhysicalFilesScanned++;
      totalPhysicalBytes += sizeBytes;
      folderBytes += sizeBytes;

      const prev = prevLock.entries[relPathPosix];
      let lockEntry: LockEntry | undefined;

      // O(1) fast-path: exact size + mtime match in lockfile
      if (prev && prev.sizeBytes === sizeBytes && prev.mtimeMs === mtimeMs) {
        lockEntry = prev;
        cacheHits++;
      } else {
        // Compute O(1) 3x64KB windowed partial SHA-256
        const fp = await computeFastFileFingerprint(fileAbsPath);

        // Content unchanged despite mtime touch -> update mtime in O(1) without re-inspecting archive
        if (prev && prev.sizeBytes === sizeBytes && prev.partialSha256 === fp.partialSha256) {
          lockEntry = {
            ...prev,
            mtimeMs,
          };
          cacheHits++;
        } else {
          cacheMisses++;
          const magic = await inspectFileMagicBytes(fileAbsPath, sizeBytes);
          const innerEntries = await inspectArchiveEntries(
            fileAbsPath,
            sizeBytes,
            magic
          );
          const { primaryName, primaryExt, totalUncompressedBytes } =
            selectPrimaryInnerEntry(innerEntries, rawFileName);

          const uncompressedBytes =
            totalUncompressedBytes > 0 ? totalUncompressedBytes : sizeBytes;

          const detectedConsoleId = inferConsoleFromBinarySignature({
            declaredConsoleId: declaredConsole.id,
            magic,
            primaryExt,
            primaryInnerName: primaryName,
            uncompressedBytes,
            rawSizeBytes: sizeBytes,
          });

          lockEntry = {
            relativePath: relPathPosix,
            sizeBytes,
            mtimeMs,
            partialSha256: fp.partialSha256,
            containerFormat: magic,
            primaryInnerFile: primaryName,
            innerFiles: innerEntries
              .filter((e) => !e.isDirectory)
              .map((e) => e.name)
              .slice(0, 24),
            uncompressedBytes,
            detectedConsoleId,
          };
        }
      }

      nextLockEntries[relPathPosix] = lockEntry;

      // Evaluate file-level anomalies & hygiene diagnostics
      const fileAnomalies: AnomalyReport[] = [];
      let playable = true;
      let quarantineReason: string | null = null;

      // 1. Trailing whitespace before extension (e.g. `_GoombaV2.2 .zip`)
      if (/\s+\.[a-z0-9]+$/i.test(rawFileName)) {
        fileAnomalies.push({
          kind: "trailing-space-filename",
          severity: "info",
          filePath: relPathPosix,
          declaredFolder: dirEntry.name,
          message: `Nome de arquivo contém espaço residual antes da extensão: "${rawFileName}".`,
          remediation: "Sanitizado automaticamente na geração de slug/R2 key e URL de streaming.",
        });
      }

      // 2. Double archive extension (e.g. `.zip.7z`)
      if (/\.zip\.7z$/i.test(rawFileName)) {
        fileAnomalies.push({
          kind: "double-extension",
          severity: "info",
          filePath: relPathPosix,
          declaredFolder: dirEntry.name,
          message: `Extensão dupla detectada (.zip.7z); container real verificado via magic bytes: ${lockEntry.containerFormat}.`,
          remediation: "Inspecionado pelo cabeçalho binário real (7z) e título sanitizado.",
        });
      }

      // 3. Mismatched archive extension (e.g. `.rar` that is actually `7z` magic `37 7A BC AF 27 1C`)
      const extLower = path.extname(rawFileName).toLowerCase();
      if (extLower === ".rar" && lockEntry.containerFormat === "7z") {
        fileAnomalies.push({
          kind: "mismatched-extension",
          severity: "warning",
          filePath: relPathPosix,
          declaredFolder: dirEntry.name,
          message: `Arquivo possui extensão .rar, mas magic bytes reais (37 7A BC AF 27 1C) indicam container 7-Zip.`,
          remediation: "Pipeline utiliza magic bytes em vez da extensão para extração sem falhas.",
        });
      }

      // 4. Misplaced console ROM (e.g. `PlayStation 1/Super Bomberman 5 (Japan).zip` -> `.sfc` SNES)
      if (lockEntry.detectedConsoleId !== declaredConsole.id) {
        fileAnomalies.push({
          kind: "misplaced-console",
          severity: "warning",
          filePath: relPathPosix,
          declaredFolder: dirEntry.name,
          detectedConsole: lockEntry.detectedConsoleId,
          message: `ROM de ${lockEntry.detectedConsoleId.toUpperCase()} ("${lockEntry.primaryInnerFile}") encontrada dentro da pasta "${dirEntry.name}".`,
          remediation: `Reclassificado automaticamente para ${lockEntry.detectedConsoleId.toUpperCase()} por inspeção binária.`,
        });
      }

      // 5. Quarantine Windows executables (.exe) disguised inside ROM archives!
      const primaryLower = lockEntry.primaryInnerFile.toLowerCase();
      const hasOnlyExecutable =
        primaryLower.endsWith(".exe") ||
        primaryLower.endsWith(".msi") ||
        lockEntry.containerFormat === "pe-exe";
      if (hasOnlyExecutable) {
        playable = false;
        quarantineReason = `Arquivo em quarentena de segurança: contém executável Windows ("${lockEntry.primaryInnerFile}") em vez de uma ROM válida.`;
        fileAnomalies.push({
          kind: "non-rom-executable",
          severity: "quarantine",
          filePath: relPathPosix,
          declaredFolder: dirEntry.name,
          message: quarantineReason,
          remediation: "Bloqueado automaticamente para proteger o usuário; substitua por uma ROM .gba limpa.",
        });
      }

      // 6. Patch-only archive (.ips / .ups / .bps without base ROM)
      if (
        primaryLower.endsWith(".ips") ||
        primaryLower.endsWith(".ups") ||
        primaryLower.endsWith(".bps") ||
        lockEntry.containerFormat === "ips"
      ) {
        playable = false;
        quarantineReason = `Pacote contém apenas patch diferencial ("${lockEntry.primaryInnerFile}") sem a ROM base aplicada.`;
        fileAnomalies.push({
          kind: "patch-only-archive",
          severity: "quarantine",
          filePath: relPathPosix,
          declaredFolder: dirEntry.name,
          message: quarantineReason,
          remediation: "Aplique o patch .ips sobre Pokemon Ruby (U) v1.0 para gerar o arquivo .gba executável.",
        });
      }

      // 7. ECM compressed CD sector image (.bin.ecm)
      const innerExt = primaryLower.endsWith(".bin.ecm")
        ? ".bin.ecm"
        : path.extname(primaryLower) || extLower;
      if (innerExt === ".bin.ecm" || lockEntry.innerFiles.some((f) => f.toLowerCase().endsWith(".ecm"))) {
        fileAnomalies.push({
          kind: "ecm-compressed-sector",
          severity: "info",
          filePath: relPathPosix,
          declaredFolder: dirEntry.name,
          message: "Imagem de disco PS1 comprimida com Error Code Modeler (.bin.ecm).",
          remediation: "Decodificador streaming unecm nativo reconstrói setores EDC/ECC sob demanda.",
        });
      }

      // 8. Nested sub-archive + Monkey's Audio (.7z + .ape inside .rar, e.g. Tekken 3)
      if (
        lockEntry.innerFiles.some((f) => f.toLowerCase().endsWith(".ape")) &&
        lockEntry.innerFiles.some((f) => f.toLowerCase().endsWith(".7z"))
      ) {
        fileAnomalies.push({
          kind: "nested-archive-audio",
          severity: "warning",
          filePath: relPathPosix,
          declaredFolder: dirEntry.name,
          message: "Arquivo contém sub-arquivo .7z aninhado e faixas de áudio .ape (Monkey's Audio).",
          remediation: "Recomendado normalizar via chdman/FFmpeg para imagem .chd unificada.",
        });
      }

      // 9. Bundled extra archives inside .zip
      if (
        (lockEntry.containerFormat === "zip" || lockEntry.containerFormat === "zip64") &&
        lockEntry.innerFiles.some((f) => /\.(zip|7z|rar)$/i.test(f))
      ) {
        fileAnomalies.push({
          kind: "bundled-extra-archive",
          severity: "info",
          filePath: relPathPosix,
          declaredFolder: dirEntry.name,
          message: "Pacote .zip contém arquivos compactados secundários embutidos além da ROM principal.",
          remediation: `Selecionada automaticamente a ROM primária "${lockEntry.primaryInnerFile}".`,
        });
      }

      // 10. Goomba GB-on-GBA emulator wrapper ROMs
      if (/goomba/i.test(rawFileName) || /goomba/i.test(lockEntry.primaryInnerFile)) {
        fileAnomalies.push({
          kind: "goomba-emulator-wrapper",
          severity: "info",
          filePath: relPathPosix,
          declaredFolder: dirEntry.name,
          message: "Hack Game Boy encapsulado via emulador Goomba V2.2 para execução nativa no core mGBA.",
          remediation: "Compatível diretamente via mGBA com suporte a SRAM.",
        });
      }

      // 11. Utility disc (GameShark 2 V2)
      if (/gameshark|action replay|codebreaker/i.test(rawFileName)) {
        fileAnomalies.push({
          kind: "utility-disc",
          severity: "info",
          filePath: relPathPosix,
          declaredFolder: dirEntry.name,
          message: "Disco utilitário de códigos/cheats identificado.",
          remediation: "Catalogado com tag de utilitário de sistema.",
        });
      }

      const effectiveConsoleId = lockEntry.detectedConsoleId;
      const meta = enrichGameMetadata({
        rawFileName,
        primaryInnerFile: lockEntry.primaryInnerFile,
        consoleId: effectiveConsoleId,
        uncompressedBytes: lockEntry.uncompressedBytes,
      });

      const idHash = createHash("sha1")
        .update(relPathPosix)
        .digest("hex")
        .slice(0, 10);
      const baseSlug = slugify(`${effectiveConsoleId}-${meta.displayTitle}`);
      const slug = `${baseSlug}-${idHash.slice(0, 6)}`;

      const {
        needsNormalization,
        normalizationFormat,
        targetExt: targetExtForR2,
      } = resolveArtifactNormalizationPlan({
        consoleId: effectiveConsoleId,
        rawFileName,
        innerExt,
        primaryInnerFile: lockEntry.primaryInnerFile,
        innerFiles: lockEntry.innerFiles,
        containerFormat: lockEntry.containerFormat,
        normalizedPath: lockEntry.normalizedPath,
        chdmanAvailable,
      });

      const r2Key = `roms/${effectiveConsoleId}/${slug}${targetExtForR2}`;

      allAnomalies.push(...fileAnomalies);

      rawEntries.push({
        id: idHash,
        slug,
        title: meta.displayTitle,
        cleanTitle: meta.cleanTitle,
        rawFileName,
        consoleId: effectiveConsoleId,
        declaredFolder: dirEntry.name,
        relativePath: relPathPosix,
        sizeBytes,
        uncompressedBytes: lockEntry.uncompressedBytes,
        containerFormat: lockEntry.containerFormat,
        primaryInnerFile: lockEntry.primaryInnerFile,
        innerExtension: innerExt,
        serialCode: meta.serialCode,
        region: meta.region,
        languages: meta.languages,
        releaseYear: meta.releaseYear,
        genre: meta.genre,
        developer: meta.developer,
        players: meta.players,
        specialHardware: meta.specialHardware,
        isGuitarHero: meta.isGuitarHero,
        isMultiDisc: meta.discCountHint > 1,
        discCount: meta.discCountHint,
        discNumber: meta.discNumber,
        discs: [
          {
            discNumber: meta.discNumber,
            label: `Disco ${meta.discNumber}`,
            relativePath: relPathPosix,
            sizeBytes,
            r2Key,
            ...(lockEntry.cloudMedia ? { cloudMedia: lockEntry.cloudMedia } : {}),
          },
        ],
        playable,
        needsNormalization,
        normalizationFormat,
        quarantineReason,
        anomalies: fileAnomalies,
        coverUrl: meta.coverUrl,
        fallbackCoverSeed: `${effectiveConsoleId}:${meta.displayTitle}:${meta.serialCode ?? idHash}`,
        r2Key,
        ...(lockEntry.cloudMedia ? { cloudMedia: lockEntry.cloudMedia } : {}),
        fingerprint: lockEntry.partialSha256.slice(0, 16),
      });
    }

    folderAudit.push({
      folderName: dirEntry.name,
      matchedConsoleId: declaredConsole.id,
      matchConfidence: folderResolution.confidence,
      fileCount: filesInFolder.length,
      totalBytes: folderBytes,
    });
  }

  // Deduplicate exact misplaced binary duplicates (e.g. `PlayStation 1/Super Bomberman 5 (Japan).zip`
  // which has the exact same partialSha256 & consoleId `snes` as `Super Nintendo/Super Bomberman 5 (Japan).zip`)
  const byContentKey = new Map<string, CatalogEntry>();
  const finalGames: CatalogEntry[] = [];

  // Sort so entries whose declared folder matches their true console come first
  const prioritized = [...rawEntries].sort((a, b) => {
    const aMisplaced = a.anomalies.some((an) => an.kind === "misplaced-console") ? 1 : 0;
    const bMisplaced = b.anomalies.some((an) => an.kind === "misplaced-console") ? 1 : 0;
    return aMisplaced - bMisplaced || a.title.localeCompare(b.title);
  });

  for (const entry of prioritized) {
    const dedupKey = `${entry.consoleId}:${entry.fingerprint}:${entry.sizeBytes}`;
    const existing = byContentKey.get(dedupKey);
    if (existing) {
      const dupAnomaly: AnomalyReport = {
        kind: "duplicate-rom",
        severity: "warning",
        filePath: entry.relativePath,
        declaredFolder: entry.declaredFolder,
        detectedConsole: entry.consoleId,
        message: `Duplicata binária exata de "${existing.relativePath}" (mesmo hash SHA-256 parcial e tamanho).`,
        remediation: "Deduplicado automaticamente no catálogo visível mantendo auditoria dos 148 arquivos.",
      };
      allAnomalies.push(dupAnomaly);
      continue;
    }
    byContentKey.set(dedupKey, entry);
    finalGames.push(entry);
  }

  // Merge multi-disc siblings if multiple discs of the same cleanTitle + consoleId exist
  const multiDiscGroups = new Map<string, CatalogEntry[]>();
  for (const game of finalGames) {
    if (!game.isMultiDisc) continue;
    const groupKey = `${game.consoleId}:${game.cleanTitle.toLowerCase()}`;
    const arr = multiDiscGroups.get(groupKey) ?? [];
    arr.push(game);
    multiDiscGroups.set(groupKey, arr);
  }

  const mergedGames: CatalogEntry[] = [];
  const consumedIds = new Set<string>();

  for (const game of finalGames) {
    if (consumedIds.has(game.id)) continue;
    if (!game.isMultiDisc) {
      mergedGames.push(game);
      continue;
    }
    const groupKey = `${game.consoleId}:${game.cleanTitle.toLowerCase()}`;
    const siblings = (multiDiscGroups.get(groupKey) ?? [game]).sort(
      (a, b) => a.discNumber - b.discNumber
    );
    for (const sib of siblings) consumedIds.add(sib.id);

    const primary = siblings[0]!;
    const mergedDiscs = siblings.map((s) => {
      const discExt = path.extname(s.r2Key) || ".bin";
      const discR2Key =
        siblings.length > 1
          ? `roms/${primary.consoleId}/${primary.slug}-disc${s.discNumber}${discExt}`
          : s.r2Key;
      const sibLock = nextLockEntries[s.relativePath];
      return {
        discNumber: s.discNumber,
        label: `Disco ${s.discNumber}`,
        relativePath: s.relativePath,
        sizeBytes: s.sizeBytes,
        r2Key: discR2Key,
        ...(sibLock?.cloudMedia ? { cloudMedia: sibLock.cloudMedia } : {}),
      };
    });
    const firstDisc = mergedDiscs[0]!;
    mergedGames.push({
      ...primary,
      discCount: Math.max(primary.discCount, siblings.length),
      r2Key: firstDisc.r2Key,
      ...(firstDisc.cloudMedia ? { cloudMedia: firstDisc.cloudMedia } : {}),
      discs: mergedDiscs,
    });
  }

  mergedGames.sort((a, b) => a.title.localeCompare(b.title));

  // Build per-console summary counts
  const consoleCounts: LibraryCatalog["consoleCounts"] = {};
  const activeSet = new Set<ConsoleId>();

  for (const audit of folderAudit) {
    activeSet.add(audit.matchedConsoleId);
    consoleCounts[audit.matchedConsoleId] = {
      games: 0,
      rawFiles: audit.fileCount,
      totalBytes: audit.totalBytes,
    };
  }

  for (const game of mergedGames) {
    activeSet.add(game.consoleId);
    const current = consoleCounts[game.consoleId] ?? {
      games: 0,
      rawFiles: 0,
      totalBytes: 0,
    };
    if (game.playable) {
      current.games++;
    }
    consoleCounts[game.consoleId] = current;
  }

  const orderedActiveConsoles: ConsoleId[] = [
    "nes",
    "snes",
    "gba",
    "ps1",
    "ps2",
    "n64",
    "megadrive",
    "gbc",
    "nds",
    "psp",
    "atari2600",
    "arcade",
  ].filter((id): id is ConsoleId => activeSet.has(id as ConsoleId));

  const removedStaleEntries = Object.keys(prevLock.entries).filter(
    (k) => !(k in nextLockEntries)
  ).length;

  const nextLockFile: LibraryLockFile = {
    schemaVersion: "1.0.0",
    updatedAt: new Date().toISOString(),
    entries: nextLockEntries,
  };

  const catalog: LibraryCatalog = {
    schemaVersion: "1.0.0",
    generatedAt: new Date().toISOString(),
    workspaceRootHint: path.basename(workspaceRoot),
    totalPhysicalFilesScanned,
    totalPhysicalBytes,
    totalPlayableGames: mergedGames.filter((g) => g.playable).length,
    activeConsoles: orderedActiveConsoles,
    folderAudit,
    anomalies: allAnomalies,
    consoleCounts,
    games: mergedGames,
  };

  if (writeOutputs) {
    await mkdir(path.dirname(catalogOutputPath), { recursive: true });
    await writeFile(lockFilePath, `${JSON.stringify(nextLockFile, null, 2)}\n`, "utf8");
    await writeFile(catalogOutputPath, `${JSON.stringify(catalog, null, 2)}\n`, "utf8");
  }

  return {
    catalog,
    lockFile: nextLockFile,
    cacheHits,
    cacheMisses,
    removedStaleEntries,
    durationMs: Math.round(performance.now() - startTime),
  };
}
