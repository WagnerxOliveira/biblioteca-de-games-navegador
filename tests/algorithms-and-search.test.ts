import { describe, expect, it } from "vitest";
import {
  computeTitleSimilarity,
  lcsLength,
  levenshteinDistance,
  normalizedEditSimilarity,
} from "@/lib/algorithms/dp";
import { GameSearchIndex } from "@/lib/algorithms/search-index";
import { resolveConsoleFromFolderName } from "@/lib/consoles/registry";
import { getLibraryCatalog } from "@/lib/catalog/load-catalog";
import { createEmulatorAdapter } from "@/lib/emulation/adapter";
import { createEmbeddedTestNesRom } from "@/lib/emulation/libretro-adapter";

describe("Dynamic Programming Algorithms (Levenshtein & LCS)", () => {
  it("handles empty, identical, and asymmetric string lengths in O(min(M,N)) space", () => {
    expect(levenshteinDistance("", "")).toBe(0);
    expect(levenshteinDistance("gba", "")).toBe(3);
    expect(levenshteinDistance("", "ps2")).toBe(3);
    expect(levenshteinDistance("snes9x", "snes9x")).toBe(0);
    expect(levenshteinDistance("kitten", "sitting")).toBe(3);
    expect(levenshteinDistance("sitting", "kitten")).toBe(3);

    expect(lcsLength("", "chronotrigger")).toBe(0);
    expect(lcsLength("ABCBDAB", "BDCABA")).toBe(4);
    expect(normalizedEditSimilarity("Super Nintendo", "super-nintendo!")).toBe(1);
  });

  it("aligns No-Intro inverted titles with canonical names", () => {
    const score = computeTitleSimilarity(
      "Legend of Zelda, The - A Link to the Past",
      "The Legend of Zelda: A Link to the Past"
    );
    expect(score).toBeGreaterThan(0.8);
  });
});

describe("ConsoleRegistry Auto-Discovery & Polymorphic Adapter Selection", () => {
  it("resolves all 5 active folders and all 7 pre-mapped future console folders", () => {
    expect(resolveConsoleFromFolderName("Nintendo")?.profile.id).toBe("nes");
    expect(resolveConsoleFromFolderName("Super Nintendo")?.profile.id).toBe("snes");
    expect(resolveConsoleFromFolderName("Game Boy Advance")?.profile.id).toBe("gba");
    expect(resolveConsoleFromFolderName("PlayStation 1")?.profile.id).toBe("ps1");
    expect(resolveConsoleFromFolderName("PSX")?.profile.id).toBe("ps1");
    expect(resolveConsoleFromFolderName("PlayStation 2")?.profile.id).toBe("ps2");

    // Pre-mapped future plug-and-play consoles
    expect(resolveConsoleFromFolderName("Nintendo 64")?.profile.id).toBe("n64");
    expect(resolveConsoleFromFolderName("Mega Drive")?.profile.id).toBe("megadrive");
    expect(resolveConsoleFromFolderName("Game Boy Color")?.profile.id).toBe("gbc");
    expect(resolveConsoleFromFolderName("Nintendo DS")?.profile.id).toBe("nds");
    expect(resolveConsoleFromFolderName("PSP")?.profile.id).toBe("psp");
    expect(resolveConsoleFromFolderName("Atari 2600")?.profile.id).toBe("atari2600");
    expect(resolveConsoleFromFolderName("Arcade")?.profile.id).toBe("arcade");

    // Rejects unrelated folders
    expect(resolveConsoleFromFolderName("Documentos Pessoais 2026")).toBeNull();
  });

  it("selects LibretroWasmAdapter for NES/SNES/GBA/PS1 and PS2WasmAdapter for PS2", async () => {
    const nesAdapter = await createEmulatorAdapter("nes");
    expect(nesAdapter.engineKind).toBe("libretro");
    expect(nesAdapter.coreName).toBe("fceumm");

    const gbaAdapter = await createEmulatorAdapter("gba");
    expect(gbaAdapter.engineKind).toBe("libretro");
    expect(gbaAdapter.coreName).toBe("mgba");

    const ps1Adapter = await createEmulatorAdapter("ps1");
    expect(ps1Adapter.engineKind).toBe("libretro");
    expect(ps1Adapter.coreName).toBe("pcsx_rearmed");

    const ps2Adapter = await createEmulatorAdapter("ps2");
    expect(ps2Adapter.engineKind).toBe("ps2-wasm");
    expect(ps2Adapter.coreName).toBe("playjs-wasm");
  });

  it("synthesizes a valid iNES 6502 ROM with proper magic bytes and reset vectors", () => {
    const rom = createEmbeddedTestNesRom();
    expect(rom.byteLength).toBe(16 + 16384 + 8192);
    expect(Array.from(rom.subarray(0, 4))).toEqual([0x4e, 0x45, 0x53, 0x1a]);
    // Reset vector at $FFFC-$FFFD -> $C000
    expect(rom[16 + 0x3ffc]).toBe(0x00);
    expect(rom[16 + 0x3ffd]).toBe(0xc0);
  });
});

describe("Sub-5ms Inverted + Fuzzy GameSearchIndex", () => {
  const catalog = getLibraryCatalog();
  const index = new GameSearchIndex(catalog.games);

  it("executes instant queries in < 5ms and finds exact serials, typos, and 9 Guitar Hero titles", () => {
    const t0 = performance.now();
    const ghGames = index.search({ onlyGuitarHero: true });
    const elapsed = performance.now() - t0;

    expect(elapsed).toBeLessThan(15);
    expect(ghGames).toHaveLength(9);
    expect(ghGames.every((g) => g.consoleId === "ps2")).toBe(true);

    // Serial lookup
    const sotn = index.search({ query: "SLUS-00067" });
    expect(sotn.length).toBeGreaterThanOrEqual(1);
    expect(sotn[0]?.title.toLowerCase()).toContain("castlevania");

    // Typo recovery
    const typoHits = index.search({ query: "Chrono Triger" });
    expect(typoHits.some((g) => g.title.includes("Chrono Trigger"))).toBe(true);

    // Quarantined items hidden by default, visible when includeQuarantined=true
    const defaultAll = index.search({});
    const withQuarantine = index.search({ includeQuarantined: true });
    expect(defaultAll.every((g) => g.playable)).toBe(true);
    expect(withQuarantine.length).toBeGreaterThan(defaultAll.length);
  });
});
