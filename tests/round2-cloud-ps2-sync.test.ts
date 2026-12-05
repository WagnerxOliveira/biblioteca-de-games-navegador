import http from "node:http";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  resolveArtifactNormalizationPlan,
  runLibrarySyncPipeline,
} from "@/lib/scanner/pipeline";
import {
  buildCanonicalR2KeyForDisc,
  normalizeAllDiscsForGame,
  resolveDiscUploadArtifact,
} from "../scripts/sync-games";
import { serveCloudMediaWithRange } from "@/lib/storage/range-stream";
import { GET as getRomStream } from "@/app/api/rom/[id]/route";
import { POST as postPrepareRom } from "@/app/api/rom/[id]/prepare/route";
import { getLibraryCatalog } from "@/lib/catalog/load-catalog";
import { parseIso9660VolumeFromBlockZero } from "@/lib/emulation/ps2-block-cache";
import { extractFileNameFromContentDisposition } from "@/lib/emulation/libretro-adapter";
import { VIRTUAL_CONTROL_TO_PLAYJS_CODE } from "@/lib/emulation/ps2-wasm-adapter";
import {
  buildDefaultControllerProfile,
  GUITAR_HERO_GAMEPAD_MAP,
  GUITAR_HERO_KEYBOARD_MAP,
} from "@/lib/input/keybindings";
import type { CloudMediaDescriptor } from "@/types/library";

describe("Issue 2 — Exact r2Key Extensions (.bin/.pbp/.iso/.chd/.bin.ecm) & Multi-Disc Normalization", () => {
  it("resolves exact r2Key extensions without hardcoding .chd when chdman is absent and never falls through .bin.ecm to .rar", () => {
    const ecmNoChd = resolveArtifactNormalizationPlan({
      consoleId: "ps1",
      rawFileName: "Crash Bandicoot [NTSC-U] [SCUS-94900].rar",
      innerExt: ".bin.ecm",
      primaryInnerFile: "Crash Bandicoot [NTSC-U] [SCUS-94900].bin.ecm",
      innerFiles: [
        "Crash Bandicoot [NTSC-U] [SCUS-94900].bin.ecm",
        "Crash Bandicoot [NTSC-U] [SCUS-94900].cue",
      ],
      containerFormat: "7z",
      chdmanAvailable: false,
    });
    expect(ecmNoChd.normalizationFormat).toBe("unecm-bin");
    expect(ecmNoChd.targetExt).toBe(".bin");

    const ecmWithChd = resolveArtifactNormalizationPlan({
      consoleId: "ps1",
      rawFileName: "Crash Bandicoot [NTSC-U] [SCUS-94900].rar",
      innerExt: ".bin.ecm",
      primaryInnerFile: "Crash Bandicoot [NTSC-U] [SCUS-94900].bin.ecm",
      innerFiles: [
        "Crash Bandicoot [NTSC-U] [SCUS-94900].bin.ecm",
        "Crash Bandicoot [NTSC-U] [SCUS-94900].cue",
      ],
      containerFormat: "7z",
      chdmanAvailable: true,
    });
    expect(ecmWithChd.normalizationFormat).toBe("chd");
    expect(ecmWithChd.targetExt).toBe(".chd");

    const ps1Bin = resolveArtifactNormalizationPlan({
      consoleId: "ps1",
      rawFileName: "Crash Bash (USA).7z",
      innerExt: ".cue",
      primaryInnerFile: "Crash Bash (USA).cue",
      innerFiles: ["Crash Bash (USA).bin", "Crash Bash (USA).cue"],
      containerFormat: "7z",
      chdmanAvailable: false,
    });
    expect(ps1Bin.normalizationFormat).toBe("bin");
    expect(ps1Bin.targetExt).toBe(".bin");

    const ps1Pbp = resolveArtifactNormalizationPlan({
      consoleId: "ps1",
      rawFileName: "Space Invaders [SLUS-00928].rar",
      innerExt: ".pbp",
      primaryInnerFile: "SLUS00928/EBOOT.PBP",
      innerFiles: ["SLUS00928/EBOOT.PBP"],
      containerFormat: "rar4",
      chdmanAvailable: false,
    });
    expect(ps1Pbp.normalizationFormat).toBe("pbp");
    expect(ps1Pbp.targetExt).toBe(".pbp");

    const ps2CdBin = resolveArtifactNormalizationPlan({
      consoleId: "ps2",
      rawFileName: "Bomberman Kart (Japan).zip",
      innerExt: ".cue",
      primaryInnerFile: "Bomberman Kart (Japan).cue",
      innerFiles: ["Bomberman Kart (Japan).bin", "Bomberman Kart (Japan).cue"],
      containerFormat: "zip",
      chdmanAvailable: false,
    });
    expect(ps2CdBin.targetExt).toBe(".bin");

    const ps2DvdIso = resolveArtifactNormalizationPlan({
      consoleId: "ps2",
      rawFileName: "God of War (USA).zip",
      innerExt: ".iso",
      primaryInnerFile: "God of War (USA).iso",
      innerFiles: ["God of War (USA).iso"],
      containerFormat: "zip64",
      chdmanAvailable: false,
    });
    expect(ps2DvdIso.targetExt).toBe(".iso");
  });

  it("normalizes and resolves upload artifacts for ALL discs (Disc 1 + Disc 2) of multi-disc games", async () => {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), "bgn-multidisc-test-"));
    try {
      const ps1Dir = path.join(tmpRoot, "PlayStation 1");
      await mkdir(ps1Dir, { recursive: true });

      await writeFile(
        path.join(ps1Dir, "Resident_Evil_2(E)(Disc_1)(Leon)[SLES-00972].iso"),
        Buffer.alloc(4096, 0xaa)
      );
      await writeFile(
        path.join(ps1Dir, "Resident_Evil_2(E)(Disc_2)(Claire)[SLES-00973].iso"),
        Buffer.alloc(4096, 0xbb)
      );

      const syncRes = await runLibrarySyncPipeline({
        workspaceRoot: tmpRoot,
        writeOutputs: true,
        chdmanAvailable: false,
      });

      const re2 = syncRes.catalog.games.find((g) => g.consoleId === "ps1")!;
      expect(re2).toBeDefined();
      expect(re2.isMultiDisc).toBe(true);
      expect(re2.discs).toHaveLength(2);
      expect(re2.discs[0]!.r2Key).toMatch(/-disc1\.iso$/);
      expect(re2.discs[1]!.r2Key).toMatch(/-disc2\.iso$/);
      expect(re2.discs[0]!.r2Key).not.toBe(re2.discs[1]!.r2Key);

      await normalizeAllDiscsForGame(tmpRoot, re2, syncRes.lockFile);

      const disc1Lock = syncRes.lockFile.entries[re2.discs[0]!.relativePath];
      const disc2Lock = syncRes.lockFile.entries[re2.discs[1]!.relativePath];
      expect(disc1Lock?.normalizedPath).toBeTruthy();
      expect(disc2Lock?.normalizedPath).toBeTruthy();

      const art1 = await resolveDiscUploadArtifact(
        tmpRoot,
        re2,
        re2.discs[0]!,
        syncRes.lockFile
      );
      const art2 = await resolveDiscUploadArtifact(
        tmpRoot,
        re2,
        re2.discs[1]!,
        syncRes.lockFile
      );
      expect(art1).not.toBe(art2);
      expect(
        buildCanonicalR2KeyForDisc(re2, 2, "Resident Evil 2 Disc 2.bin")
      ).toMatch(/-disc2\.bin$/);
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });
});

describe("Issue 1 — Multi-Part Cloud Media HTTP 206 Range Streamer & Redirect Recovery", () => {
  it("streams single-part, cross-boundary multi-part 206 slices, HEAD 206, 416, and recovers from expired signed redirects", async () => {
    const part0 = new Uint8Array(1024);
    const part1 = new Uint8Array(1024);
    for (let i = 0; i < 1024; i++) {
      part0[i] = i & 0xff;
      part1[i] = (255 - (i & 0xff)) & 0xff;
    }

    let expireFirstTokenOnce = false;
    let tokenGeneration = 1;

    const server = http.createServer((req, res) => {
      const u = new URL(req.url ?? "/", "http://127.0.0.1");

      if (u.pathname.startsWith("/release/")) {
        const partName = u.pathname.split("/").pop();
        const tok = tokenGeneration;
        res.writeHead(302, {
          Location: `http://127.0.0.1:${(server.address() as { port: number }).port}/cdn/${partName}?sig=${tok}`,
        });
        res.end();
        return;
      }

      if (u.pathname.startsWith("/cdn/")) {
        if (expireFirstTokenOnce && u.searchParams.get("sig") === "1") {
          expireFirstTokenOnce = false;
          tokenGeneration = 2;
          res.writeHead(403);
          res.end("Expired signature");
          return;
        }

        const data = u.pathname.endsWith("part0") ? part0 : part1;
        const range = req.headers.range;
        if (range && range.startsWith("bytes=")) {
          const [sStr, eStr] = range.slice(6).split("-");
          const s = Number(sStr);
          const e = Math.min(data.byteLength - 1, Number(eStr));
          const slice = data.subarray(s, e + 1);
          res.writeHead(206, {
            "Accept-Ranges": "bytes",
            "Content-Range": `bytes ${s}-${e}/${data.byteLength}`,
            "Content-Length": String(slice.byteLength),
          });
          res.end(Buffer.from(slice));
          return;
        }

        res.writeHead(200, { "Content-Length": String(data.byteLength) });
        res.end(Buffer.from(data));
        return;
      }

      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as { port: number }).port;

    try {
      const descriptor: CloudMediaDescriptor = {
        provider: "github-release",
        releaseTag: "media-ps2-v1",
        fileName: "ps2--test-dvd.iso",
        format: "iso",
        totalBytes: 2048,
        parts: [
          { url: `http://127.0.0.1:${port}/release/part0`, sizeBytes: 1024 },
          { url: `http://127.0.0.1:${port}/release/part1`, sizeBytes: 1024 },
        ],
        uploadedAt: "2026-12-05T00:00:00.000Z",
      };

      const headRes = await serveCloudMediaWithRange(
        descriptor,
        new Request("http://localhost:3000/api/rom/test.iso", {
          method: "HEAD",
          headers: { Range: "bytes=0-255" },
        })
      );
      expect(headRes.status).toBe(206);
      expect(headRes.headers.get("Content-Range")).toBe("bytes 0-255/2048");
      expect(headRes.headers.get("Content-Length")).toBe("256");

      const crossRes = await serveCloudMediaWithRange(
        descriptor,
        new Request("http://localhost:3000/api/rom/test.iso", {
          headers: { Range: "bytes=1000-1047" },
        })
      );
      expect(crossRes.status).toBe(206);
      expect(crossRes.headers.get("Content-Range")).toBe("bytes 1000-1047/2048");
      const crossBytes = new Uint8Array(await crossRes.arrayBuffer());
      expect(crossBytes.byteLength).toBe(48);
      expect(Array.from(crossBytes.subarray(0, 24))).toEqual(
        Array.from(part0.subarray(1000, 1024))
      );
      expect(Array.from(crossBytes.subarray(24, 48))).toEqual(
        Array.from(part1.subarray(0, 24))
      );

      expireFirstTokenOnce = true;
      const retryRes = await serveCloudMediaWithRange(
        descriptor,
        new Request("http://localhost:3000/api/rom/test.iso", {
          headers: { Range: "bytes=0-15" },
        })
      );
      expect(retryRes.status).toBe(206);
      const retryBytes = new Uint8Array(await retryRes.arrayBuffer());
      expect(Array.from(retryBytes)).toEqual(Array.from(part0.subarray(0, 16)));

      const res416 = await serveCloudMediaWithRange(
        descriptor,
        new Request("http://localhost:3000/api/rom/test.iso", {
          headers: { Range: "bytes=4096-5000" },
        })
      );
      expect(res416.status).toBe(416);
      expect(res416.headers.get("Content-Range")).toBe("bytes */2048");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

describe("Issue 3 — Real Play!.js WebAssembly Core Bundle, CD-ROM XA PVD & DualShock 2 Bindings", () => {
  it("bundles genuine Play.wasm (\\0asm v1 binary) and Play.js ES module with discImageDevice hooks", async () => {
    const wasmPath = path.join(process.cwd(), "public", "cores", "ps2", "Play.wasm");
    const jsPath = path.join(process.cwd(), "public", "cores", "ps2", "Play.js");

    const wasmBytes = await readFile(wasmPath);
    expect(wasmBytes.byteLength).toBeGreaterThan(1_500_000);
    expect(Array.from(wasmBytes.subarray(0, 8))).toEqual([
      0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
    ]);

    const jsText = await readFile(jsPath, "utf8");
    expect(jsText).toContain("Module.discImageDevice.read");
    expect(jsText).toContain("Module.discImageDevice.isDone");
    expect(jsText).toContain("export default Play;");
  });

  it("parses 2352-byte raw CD-ROM XA Mode 2 Form 1 (.bin) PVD in addition to 2048-byte DVD (.iso)", () => {
    const block0 = new Uint8Array(64 * 1024);
    const cdXaPvdOffset = 16 * 2352 + 24;
    block0[cdXaPvdOffset] = 0x01;
    block0.set(new TextEncoder().encode("CD001"), cdXaPvdOffset + 1);
    block0.set(new TextEncoder().encode("PLAYSTATION"), cdXaPvdOffset + 8);
    block0.set(new TextEncoder().encode("WRATH_OF_CORTEX"), cdXaPvdOffset + 40);
    block0.set(
      new TextEncoder().encode("BOOT2 = cdrom0:\\SLUS_202.38;1\r\n"),
      18 * 2352 + 24
    );

    const parsed = parseIso9660VolumeFromBlockZero(block0);
    expect(parsed.isValidIso9660).toBe(true);
    expect(parsed.volumeIdentifier).toBe("WRATH_OF_CORTEX");
    expect(parsed.bootElfHint).toBe("SLUS_202.38");

    expect(VIRTUAL_CONTROL_TO_PLAYJS_CODE.b).toBe("KeyZ");
    expect(VIRTUAL_CONTROL_TO_PLAYJS_CODE.a).toBe("KeyX");
    expect(VIRTUAL_CONTROL_TO_PLAYJS_CODE.ls_left).toBe("KeyF");
    expect(VIRTUAL_CONTROL_TO_PLAYJS_CODE.rs_up).toBe("KeyI");
  });

  it("rejects malformed or nonexistent disc numbers cleanly on /api/rom/[id]", async () => {
    const sample = getLibraryCatalog().games.find((g) => g.playable)!;

    const badNan = await getRomStream(
      new Request(`http://localhost:3000/api/rom/${sample.id}?disc=abc`),
      { params: Promise.resolve({ id: sample.id }) }
    );
    expect(badNan.status).toBe(400);

    const badZero = await getRomStream(
      new Request(`http://localhost:3000/api/rom/${sample.id}?disc=0`),
      { params: Promise.resolve({ id: sample.id }) }
    );
    expect(badZero.status).toBe(400);

    const missingDisc = await getRomStream(
      new Request(`http://localhost:3000/api/rom/${sample.id}?disc=99`),
      { params: Promise.resolve({ id: sample.id }) }
    );
    expect(missingDisc.status).toBe(404);

    const prepNan = await postPrepareRom(
      new Request(`http://localhost:3000/api/rom/${sample.id}/prepare?disc=abc`, {
        method: "POST",
      }),
      { params: Promise.resolve({ id: sample.id }) }
    );
    expect(prepNan.status).toBe(400);

    const prepMissing = await postPrepareRom(
      new Request(`http://localhost:3000/api/rom/${sample.id}/prepare?disc=99`, {
        method: "POST",
      }),
      { params: Promise.resolve({ id: sample.id }) }
    );
    expect(prepMissing.status).toBe(404);
  });

  it("maps Guitar Hero 5-Fret Orange Fret (Digit5 / South button 0) to PS2 Cross (b -> KeyZ) and extracts Content-Disposition filenames accurately", () => {
    expect(GUITAR_HERO_KEYBOARD_MAP.l2).toBe("Digit1");
    expect(GUITAR_HERO_KEYBOARD_MAP.l).toBe("Digit2");
    expect(GUITAR_HERO_KEYBOARD_MAP.r).toBe("Digit3");
    expect(GUITAR_HERO_KEYBOARD_MAP.r2).toBe("Digit4");
    expect(GUITAR_HERO_KEYBOARD_MAP.b).toBe("Digit5");
    expect(VIRTUAL_CONTROL_TO_PLAYJS_CODE.b).toBe("KeyZ");
    expect(GUITAR_HERO_KEYBOARD_MAP.a).toBe("KeyX");
    expect(GUITAR_HERO_GAMEPAD_MAP.b).toBe(0);
    expect(GUITAR_HERO_GAMEPAD_MAP.a).toBe(1);

    const ghProfile = buildDefaultControllerProfile("ps2", true);
    expect(ghProfile.keyboardMap.b).toBe("Digit5");
    expect(ghProfile.gamepadMap.b).toBe(0);

    expect(
      extractFileNameFromContentDisposition(
        "inline; filename*=UTF-8''Pepsiman%20(Japan).bin"
      )
    ).toBe("Pepsiman (Japan).bin");
    expect(
      extractFileNameFromContentDisposition('inline; filename="EBOOT.PBP"')
    ).toBe("EBOOT.PBP");
    expect(extractFileNameFromContentDisposition(null)).toBeNull();
  });
});
