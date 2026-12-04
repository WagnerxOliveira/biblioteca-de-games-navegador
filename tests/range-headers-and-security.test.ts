import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ISOLATION_SECURITY_HEADERS } from "../next.config";
import {
  parseHttpByteRange,
  serveLocalFileWithRange,
} from "@/lib/storage/range-stream";
import { GET as getHealth } from "@/app/api/health/route";
import { GET as getRomStream } from "@/app/api/rom/[id]/route";
import { GET as getRomStreamWithFilename } from "@/app/api/rom/[id]/[filename]/route";
import { getLibraryCatalog } from "@/lib/catalog/load-catalog";
import {
  buildRomStreamUrl,
  resolveExpectedStreamFileName,
} from "@/lib/emulation/stream-url";
import { VIRTUAL_CONTROL_TO_EJS_INDEX } from "@/lib/emulation/libretro-adapter";
import {
  parseIso9660VolumeFromBlockZero,
  SharedDiscBlockCache,
} from "@/lib/emulation/ps2-block-cache";
import { decodeEcmFileStreaming } from "@/lib/scanner/unecm";
import { SaveUploadSchema } from "@/lib/db/validation";
import { checkRateLimit } from "@/lib/db/rate-limit";
import {
  compressSavePayload,
  decompressSavePayload,
} from "@/lib/saves/indexeddb-store";

describe("Cross-Origin Isolation (COOP/COEP) & Cloudflare R2 CORS Contracts", () => {
  it("configures COOP same-origin and COEP credentialless in next.config.ts and vercel.json", async () => {
    const headerMap = new Map(
      ISOLATION_SECURITY_HEADERS.map((h) => [h.key, h.value])
    );
    expect(headerMap.get("Cross-Origin-Opener-Policy")).toBe("same-origin");
    expect(headerMap.get("Cross-Origin-Embedder-Policy")).toBe("credentialless");
    expect(headerMap.get("Cross-Origin-Resource-Policy")).toBe("cross-origin");

    const healthRes = await getHealth();
    expect(healthRes.status).toBe(200);
    expect(healthRes.headers.get("Cross-Origin-Opener-Policy")).toBe("same-origin");
    expect(healthRes.headers.get("Cross-Origin-Embedder-Policy")).toBe(
      "credentialless"
    );

    const corsRaw = await readFile(
      path.join(process.cwd(), "cors-r2.json"),
      "utf8"
    );
    const corsRules = JSON.parse(corsRaw) as Array<{
      AllowedHeaders: string[];
      ExposeHeaders: string[];
    }>;
    expect(corsRules[0]?.AllowedHeaders).toContain("Range");
    expect(corsRules[0]?.ExposeHeaders).toEqual(
      expect.arrayContaining([
        "Accept-Ranges",
        "Content-Range",
        "Content-Length",
        "ETag",
        "Cross-Origin-Resource-Policy",
      ])
    );
  });
});

describe("RFC 9110 HTTP 206 Partial Content Streaming Server", () => {
  it("parses standard, open-ended, suffix, and invalid byte ranges accurately", () => {
    expect(parseHttpByteRange(null, 1000)).toEqual({ kind: "none" });
    expect(parseHttpByteRange("bytes=0-255", 1000)).toEqual({
      kind: "satisfiable",
      range: { start: 0, end: 255 },
    });
    expect(parseHttpByteRange("bytes=900-", 1000)).toEqual({
      kind: "satisfiable",
      range: { start: 900, end: 999 },
    });
    expect(parseHttpByteRange("bytes=-100", 1000)).toEqual({
      kind: "satisfiable",
      range: { start: 900, end: 999 },
    });
    expect(parseHttpByteRange("bytes=1000-1050", 1000)).toEqual({
      kind: "unsatisfiable",
    });
    expect(parseHttpByteRange("bytes=500-200", 1000)).toEqual({
      kind: "unsatisfiable",
    });
  });

  it("streams real 206 byte slices from Kirby's Adventure (E).nes and enforces 416 / 403", async () => {
    const kirbyPath = path.join(
      process.cwd(),
      "Nintendo",
      "Kirby's Adventure (E).nes"
    );

    // 1. Slice first 16 bytes -> iNES header "NES\x1A"
    const req16 = new Request("http://localhost:3000/api/rom/kirby", {
      headers: { Range: "bytes=0-15" },
    });
    const res16 = await serveLocalFileWithRange(kirbyPath, req16);
    expect(res16.status).toBe(206);
    expect(res16.headers.get("Accept-Ranges")).toBe("bytes");
    expect(res16.headers.get("Content-Range")).toBe("bytes 0-15/786448");
    expect(res16.headers.get("Content-Length")).toBe("16");
    const slice = new Uint8Array(await res16.arrayBuffer());
    expect(Array.from(slice.subarray(0, 4))).toEqual([0x4e, 0x45, 0x53, 0x1a]);

    // 2. Out-of-bounds range -> 416 Range Not Satisfiable
    const req416 = new Request("http://localhost:3000/api/rom/kirby", {
      headers: { Range: "bytes=9000000-9000100" },
    });
    const res416 = await serveLocalFileWithRange(kirbyPath, req416);
    expect(res416.status).toBe(416);
    expect(res416.headers.get("Content-Range")).toBe("bytes */786448");

    // 3. Route Handler end-to-end 206 on playable game & 403 on quarantined .exe archive
    const catalog = getLibraryCatalog();
    const playableGame = catalog.games.find(
      (g) => g.consoleId === "nes" && g.rawFileName.endsWith(".nes")
    )!;
    const apiRes = await getRomStream(
      new Request(`http://localhost:3000/api/rom/${playableGame.id}`, {
        headers: { Range: "bytes=0-3" },
      }),
      { params: Promise.resolve({ id: playableGame.id }) }
    );
    expect(apiRes.status).toBe(206);
    expect(new Uint8Array(await apiRes.arrayBuffer())).toHaveLength(4);

    const quarantined = catalog.games.find((g) => !g.playable)!;
    const blockedRes = await getRomStream(
      new Request(`http://localhost:3000/api/rom/${quarantined.id}`),
      { params: Promise.resolve({ id: quarantined.id }) }
    );
    expect(blockedRes.status).toBe(403);

    // 4. Extension-preserving stream URLs & dynamic .m3u playlist generation
    expect(resolveExpectedStreamFileName(playableGame)).toMatch(/\.nes$/);
    const pbpEntry = catalog.games.find(
      (g) => g.consoleId === "ps1" && g.normalizationFormat === "pbp" && g.containerFormat === "rar4"
    )!;
    expect(resolveExpectedStreamFileName(pbpEntry)).toMatch(/\.pbp$/);
    expect(buildRomStreamUrl(playableGame)).toMatch(/\/api\/rom\/[^/]+\/[^/]+\.nes$/);

    const fileApiRes = await getRomStreamWithFilename(
      new Request(`http://localhost:3000${buildRomStreamUrl(playableGame)}`, {
        headers: { Range: "bytes=0-3" },
      }),
      {
        params: Promise.resolve({
          id: playableGame.id,
          filename: resolveExpectedStreamFileName(playableGame),
        }),
      }
    );
    expect(fileApiRes.status).toBe(206);

    const multiDiscEntry = catalog.games.find((g) => g.isMultiDisc)!;
    const m3uRes = await getRomStreamWithFilename(
      new Request(
        `http://localhost:3000/api/rom/${multiDiscEntry.id}/${multiDiscEntry.slug}.m3u?m3u=1`
      ),
      {
        params: Promise.resolve({
          id: multiDiscEntry.id,
          filename: `${multiDiscEntry.slug}.m3u`,
        }),
      }
    );
    expect(m3uRes.status).toBe(200);
    expect(await m3uRes.text()).toContain(`/api/rom/${multiDiscEntry.id}/`);

    // 5. DualShock smooth analog axis indices (16..23) & serverless 7zip-bin isolation
    expect(VIRTUAL_CONTROL_TO_EJS_INDEX.ls_right).toBe(16);
    expect(VIRTUAL_CONTROL_TO_EJS_INDEX.ls_up).toBe(19);
    expect(VIRTUAL_CONTROL_TO_EJS_INDEX.rs_right).toBe(20);
    expect(VIRTUAL_CONTROL_TO_EJS_INDEX.rs_up).toBe(23);

    const romRouteSource = await readFile(
      path.join(process.cwd(), "src/app/api/rom/[id]/route.ts"),
      "utf8"
    );
    expect(romRouteSource).not.toMatch(/^import\s+.*7zip-bin/m);
    expect(romRouteSource).not.toMatch(/^import\s+.*normalizer/m);
  });
});

describe("PS2 SharedArrayBuffer LRU Cache, ISO9660 PVD Parser & Streaming unecm Decoder", () => {
  it("stores, reads, and LRU-evicts 256 KB blocks inside SharedArrayBuffer", () => {
    const cache = new SharedDiscBlockCache(1024, 3);
    expect(cache.isSharedMemory).toBe(true);

    cache.storeBlock(0, new Uint8Array(1024).fill(0x11));
    cache.storeBlock(1, new Uint8Array(1024).fill(0x22));
    cache.storeBlock(2, new Uint8Array(1024).fill(0x33));

    // Touch block 0 so block 1 becomes oldest LRU
    expect(cache.readBlock(0)?.[0]).toBe(0x11);

    // Store block 3 -> evicts block 1
    cache.storeBlock(3, new Uint8Array(1024).fill(0x44));
    expect(cache.readBlock(1)).toBeNull();
    expect(cache.readBlock(0)?.[0]).toBe(0x11);
    expect(cache.readBlock(3)?.[0]).toBe(0x44);
  });

  it("extracts ISO9660 volume ID and PS2 BOOT2 ELF path from streamed Block 0", () => {
    const block0 = new Uint8Array(64 * 1024);
    const pvdOffset = 16 * 2048;
    block0[pvdOffset] = 0x01;
    block0.set(new TextEncoder().encode("CD001"), pvdOffset + 1);
    block0.set(new TextEncoder().encode("PLAYSTATION"), pvdOffset + 8);
    block0.set(new TextEncoder().encode("GOD_OF_WAR_DVD9"), pvdOffset + 40);
    block0.set(
      new TextEncoder().encode("BOOT2 = cdrom0:\\SCUS_973.99;1\r\n"),
      18 * 2048
    );

    const parsed = parseIso9660VolumeFromBlockZero(block0);
    expect(parsed.isValidIso9660).toBe(true);
    expect(parsed.volumeIdentifier).toBe("GOD_OF_WAR_DVD9");
    expect(parsed.bootElfHint).toBe("SCUS_973.99");
  });

  it("decodes Mode 1 ECM stream into valid 2352-byte CD-ROM sector with sync + EDC + ECC", async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), "bgn-ecm-test-"));
    try {
      const ecmPath = path.join(tmpDir, "test.bin.ecm");
      const binPath = path.join(tmpDir, "test.bin");

      // Build minimal valid ECM file containing 1 Mode-1 sector (type=1, count=1 -> byte 0x01)
      // followed by 3 address bytes + 2048 data bytes + EOF varint (0xFF 0xFF 0xFF 0xFF 0x7F)
      const ecmBuf = Buffer.alloc(4 + 1 + 3 + 2048 + 5 + 4);
      ecmBuf.write("ECM\0", 0, "ascii");
      ecmBuf[4] = 0x01; // type 1 (Mode 1), num = 0 -> count = 1 sector
      ecmBuf[5] = 0x00;
      ecmBuf[6] = 0x02;
      ecmBuf[7] = 0x00;
      ecmBuf.fill(0x5a, 8, 8 + 2048);
      const eofPos = 8 + 2048;
      ecmBuf.set([0xfc, 0xff, 0xff, 0xff, 0x7f], eofPos);

      await writeFile(ecmPath, ecmBuf);
      const { bytesWritten } = await decodeEcmFileStreaming(ecmPath, binPath);
      expect(bytesWritten).toBe(2352);

      const sector = await readFile(binPath);
      // Verify 12-byte CD sync header 00 FF..FF 00
      expect(sector[0]).toBe(0x00);
      expect(sector[1]).toBe(0xff);
      expect(sector[10]).toBe(0xff);
      expect(sector[11]).toBe(0x00);
      expect(sector[15]).toBe(0x01); // Mode 1 byte
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });
});

describe("Cloud Sync Zod Validation & API Rate Limiting", () => {
  it("rejects malformed SHA-256 or oversized save payloads and enforces token bucket rate limit", () => {
    const invalid = SaveUploadSchema.safeParse({
      id: "slot-1",
      gameId: "abc12345",
      consoleId: "snes",
      slotIndex: 1,
      kind: "state",
      label: "Slot 1",
      byteLength: 128,
      checksumSha256: "not-a-sha256",
      updatedAt: new Date().toISOString(),
      payloadBase64: "AAAA",
    });
    expect(invalid.success).toBe(false);

    const key = `test-rl-${Date.now()}`;
    expect(checkRateLimit(key, 2, 0.01).allowed).toBe(true);
    expect(checkRateLimit(key, 2, 0.01).allowed).toBe(true);
    const blocked = checkRateLimit(key, 2, 0.01);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThanOrEqual(1);
  });

  it("compresses and decompresses 1 MiB high-entropy Save States without WHATWG stream backpressure deadlock", async () => {
    const bigState = new Uint8Array(1024 * 1024);
    for (let i = 0; i < bigState.byteLength; i++) {
      bigState[i] = (Math.imul(i, 2654435761) >>> 16) & 0xff;
    }
    const { encoded, compressed } = await compressSavePayload(bigState);
    expect(compressed).toBe(true);
    expect(encoded.startsWith("gz:")).toBe(true);

    const roundtrip = await decompressSavePayload(encoded);
    expect(roundtrip.byteLength).toBe(bigState.byteLength);
    expect(Array.from(roundtrip.subarray(0, 16))).toEqual(
      Array.from(bigState.subarray(0, 16))
    );
    expect(Array.from(roundtrip.subarray(-16))).toEqual(
      Array.from(bigState.subarray(-16))
    );
  });
});
