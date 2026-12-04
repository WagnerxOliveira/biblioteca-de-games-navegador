import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { getLibraryCatalog } from "@/lib/catalog/load-catalog";
import { runLibrarySyncPipeline } from "@/lib/scanner/pipeline";
import { verifyGitRepositorySafety } from "../scripts/verify-git-safety";

describe("Real 148-File Workspace Audit & Anomaly Classification", () => {
  const catalog = getLibraryCatalog();

  it("maps all 5 physical console folders and all 148 real files accurately", () => {
    expect(catalog.totalPhysicalFilesScanned).toBe(148);
    expect(catalog.activeConsoles).toEqual(["nes", "snes", "gba", "ps1", "ps2"]);

    const byFolder = new Map(
      catalog.folderAudit.map((f) => [f.folderName, f.fileCount])
    );
    expect(byFolder.get("Nintendo")).toBe(13);
    expect(byFolder.get("Super Nintendo")).toBe(30);
    expect(byFolder.get("Game Boy Advance")).toBe(22);
    expect(byFolder.get("PlayStation 1")).toBe(45);
    expect(byFolder.get("PlayStation 2")).toBe(38);
  });

  it("detects misplaced SNES ROM in PlayStation 1 folder, fake .rar 7z headers, .zip.7z, trailing space, and quarantines Setup_10024.exe", () => {
    // 1. Super Bomberman 5 misplaced in PlayStation 1/
    const misplaced = catalog.anomalies.find(
      (a) =>
        a.kind === "misplaced-console" &&
        a.filePath.includes("PlayStation 1/Super Bomberman 5")
    );
    expect(misplaced).toBeDefined();
    expect(misplaced?.detectedConsole).toBe("snes");

    // Deduped so Super Bomberman 5 appears under SNES, never broken under PS1
    const ps1Bomberman5 = catalog.games.find(
      (g) => g.consoleId === "ps1" && g.title.includes("Super Bomberman 5")
    );
    expect(ps1Bomberman5).toBeUndefined();

    // 2. Quarantined Windows installer (.exe) inside GBA .zip
    const exeQuarantine = catalog.games.find((g) =>
      g.rawFileName.includes("Pokemon-Ultra-Violet-Rom")
    );
    expect(exeQuarantine).toBeDefined();
    expect(exeQuarantine?.playable).toBe(false);
    expect(exeQuarantine?.quarantineReason).toContain("Setup_10024.exe");

    // 3. Quarantined patch-only .ips archive
    const ipsQuarantine = catalog.games.find((g) =>
      g.rawFileName.includes("Pokemon Jupiter")
    );
    expect(ipsQuarantine).toBeDefined();
    expect(ipsQuarantine?.playable).toBe(false);

    // 4. Trailing space before .zip
    expect(
      catalog.anomalies.some(
        (a) =>
          a.kind === "trailing-space-filename" &&
          a.filePath.includes("GoombaV2.2 .zip")
      )
    ).toBe(true);

    // 5. Double extension .zip.7z verified as 7z magic bytes
    const ygo = catalog.games.find((g) =>
      g.rawFileName.endsWith(".zip.7z")
    );
    expect(ygo?.containerFormat).toBe("7z");

    // 6. Fake .rar that is actually 7z by magic bytes
    const sotn = catalog.games.find((g) =>
      g.rawFileName.includes("Castlevania-Symphony of the Night")
    );
    expect(sotn?.containerFormat).toBe("7z");

    // 7. ZIP64 > 4 GiB DVD9 Dual-Layer uncompressed size (God of War = 8,522,792,960 bytes)
    const gow = catalog.games.find(
      (g) => g.consoleId === "ps2" && g.cleanTitle === "God of War"
    );
    expect(gow).toBeDefined();
    expect(gow?.uncompressedBytes).toBeGreaterThan(8_000_000_000);
    expect(gow?.specialHardware).toContain("DVD9 Dual-Layer (8.5 GB)");

    // 8. GBA Pokémon Emerald has Flash 128KB + RTC
    const emerald = catalog.games.find(
      (g) => g.consoleId === "gba" && g.title.includes("Emerald")
    );
    expect(emerald?.specialHardware).toContain("Flash 128KB");
    expect(emerald?.specialHardware).toContain("Real-Time Clock (RTC)");

    // 9. Cover URLs use verified raw.githubusercontent.com/libretro-thumbnails CDN and scope by consoleId
    expect(emerald?.coverUrl).toContain(
      "https://raw.githubusercontent.com/libretro-thumbnails/Nintendo_-_Game_Boy_Advance/master/Named_Boxarts/"
    );
    const gbaDkc3 = catalog.games.find(
      (g) => g.consoleId === "gba" && g.rawFileName.includes("Donkey Kong Country 3")
    );
    expect(gbaDkc3?.coverUrl).toContain(
      "Nintendo_-_Game_Boy_Advance/master/Named_Boxarts/Donkey%20Kong%20Country%203%20(USA).png"
    );
  });

  it("achieves 148/148 O(1) incremental cache hits against the live lockfile", async () => {
    const res = await runLibrarySyncPipeline({
      workspaceRoot: process.cwd(),
      writeOutputs: false,
    });
    expect(res.catalog.totalPhysicalFilesScanned).toBe(148);
    expect(res.cacheHits).toBe(148);
    expect(res.cacheMisses).toBe(0);

    const gitSafety = await verifyGitRepositorySafety(process.cwd());
    expect(gitSafety.checkedFiles).toBeGreaterThan(30);
    expect(gitSafety.violations).toEqual([]);
  });
});

describe("Incremental Delta Sync & Future Console Auto-Discovery (Synthetic Temp Workspace)", () => {
  it("processes only newly added games/folders in O(1) for unchanged files", async () => {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), "bgn-sync-test-"));
    try {
      const nesDir = path.join(tmpRoot, "Nintendo");
      const n64Dir = path.join(tmpRoot, "Nintendo 64");
      await mkdir(nesDir, { recursive: true });
      await mkdir(n64Dir, { recursive: true });

      // Valid iNES header file
      const nesRom = Buffer.alloc(4096);
      nesRom.set([0x4e, 0x45, 0x53, 0x1a, 1, 1, 0, 0], 0);
      await writeFile(path.join(nesDir, "Micro Mages (USA).nes"), nesRom);

      // Valid N64 .z64 file inside newly discovered future console folder
      const n64Rom = Buffer.alloc(8192, 0x80);
      await writeFile(path.join(n64Dir, "Super Mario 64 (USA).z64"), n64Rom);

      // Run 1: cold scan -> 2 misses, 0 hits
      const run1 = await runLibrarySyncPipeline({
        workspaceRoot: tmpRoot,
        writeOutputs: true,
      });
      expect(run1.cacheMisses).toBe(2);
      expect(run1.cacheHits).toBe(0);
      expect(run1.catalog.activeConsoles).toEqual(["nes", "n64"]);

      // Run 2: warm scan -> 2 hits, 0 misses
      const run2 = await runLibrarySyncPipeline({
        workspaceRoot: tmpRoot,
        writeOutputs: true,
      });
      expect(run2.cacheHits).toBe(2);
      expect(run2.cacheMisses).toBe(0);

      // Run 3: add 1 new Mega Drive folder & game -> 2 hits, 1 miss!
      const mdDir = path.join(tmpRoot, "Mega Drive");
      await mkdir(mdDir, { recursive: true });
      await writeFile(
        path.join(mdDir, "Sonic The Hedgehog 2 (World).md"),
        Buffer.alloc(4096, 0xaa)
      );

      const run3 = await runLibrarySyncPipeline({
        workspaceRoot: tmpRoot,
        writeOutputs: true,
      });
      expect(run3.cacheHits).toBe(2);
      expect(run3.cacheMisses).toBe(1);
      expect(run3.catalog.activeConsoles).toEqual(["nes", "n64", "megadrive"]);
      expect(run3.catalog.totalPlayableGames).toBe(3);

      // Run 4: multi-disc PS1 siblings (Disc 1 Leon + Disc 2 Claire) merge into 1 entry with 2 discs
      const ps1Dir = path.join(tmpRoot, "PlayStation 1");
      await mkdir(ps1Dir, { recursive: true });
      await writeFile(
        path.join(ps1Dir, "Resident_Evil_2(E)(Disc_1)(Leon)[SLES-00972].iso"),
        Buffer.alloc(4096, 0x11)
      );
      await writeFile(
        path.join(ps1Dir, "Resident_Evil_2(E)(Disc_2)(Claire)[SLES-00973].iso"),
        Buffer.alloc(4096, 0x22)
      );
      const run4 = await runLibrarySyncPipeline({
        workspaceRoot: tmpRoot,
        writeOutputs: true,
      });
      const re2 = run4.catalog.games.find((g) => g.consoleId === "ps1");
      expect(re2?.isMultiDisc).toBe(true);
      expect(re2?.discs).toHaveLength(2);
      expect(re2?.discs.map((d) => d.discNumber)).toEqual([1, 2]);
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });
});
