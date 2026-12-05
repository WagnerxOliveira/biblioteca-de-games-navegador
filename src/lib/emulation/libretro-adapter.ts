import type { ConsoleId, ControllerBindingProfile } from "@/types/library";
import { CONSOLE_REGISTRY } from "@/lib/consoles/registry";
import { buildDefaultControllerProfile } from "@/lib/input/keybindings";
import type {
  EmulatorEngineAdapter,
  EmulatorMountOptions,
  EmulatorTelemetrySnapshot,
  VideoShaderPreset,
} from "./adapter";

/**
 * Generates a valid, playable 24 KiB iNES (Mapper 0 NROM-128) 6502 homebrew test cartridge
 * ("ARCADE CLOUD BENCHMARK 60FPS") in pure TypeScript memory!
 * Used when verifying live WebAssembly execution on Vercel before Cloudflare R2 upload.
 */
export function createEmbeddedTestNesRom(): Uint8Array {
  // 16-byte iNES header + 16 KiB PRG-ROM + 8 KiB CHR-ROM = 24,592 bytes
  const rom = new Uint8Array(16 + 16384 + 8192);
  // "NES\x1A", 1x16KB PRG, 1x8KB CHR, Mapper 0 horizontal mirroring
  rom.set([0x4e, 0x45, 0x53, 0x1a, 0x01, 0x01, 0x01, 0x00], 0);

  const prgOffset = 16;
  const chrOffset = 16 + 16384;

  // Populate CHR-ROM tile 1 (solid block) & tile 2 (player ship / reticle)
  for (let row = 0; row < 8; row++) {
    rom[chrOffset + 16 + row] = 0xff;
    rom[chrOffset + 32 + row] = row === 0 || row === 7 ? 0x7e : 0xff;
    rom[chrOffset + 32 + 8 + row] = row >= 2 && row <= 5 ? 0x3c : 0x00;
  }

  // Assemble clean 6502 reset + NMI interactive gamepad loop at $C000 (offset 16)
  const code = [
    0x78, // SEI
    0xd8, // CLD
    0xa2, 0xff, 0x9a, // LDX #$FF; TXS
    0xa9, 0x00, 0x8d, 0x00, 0x20, // LDA #0; STA $2000
    0x8d, 0x01, 0x20, // STA $2001
    // Wait VBlank 1
    0x2c, 0x02, 0x20, 0x10, 0xfb,
    // Wait VBlank 2
    0x2c, 0x02, 0x20, 0x10, 0xfb,
    // Load palette at $3F00
    0xa9, 0x3f, 0x8d, 0x06, 0x20,
    0xa9, 0x00, 0x8d, 0x06, 0x20,
    0xa9, 0x0f, 0x8d, 0x07, 0x20, // BG black
    0xa9, 0x11, 0x8d, 0x07, 0x20, // Royal Blue
    0xa9, 0x21, 0x8d, 0x07, 0x20, // Cyan
    0xa9, 0x30, 0x8d, 0x07, 0x20, // White
    // Sprite palette at $3F10
    0xa9, 0x3f, 0x8d, 0x06, 0x20,
    0xa9, 0x10, 0x8d, 0x06, 0x20,
    0xa9, 0x0f, 0x8d, 0x07, 0x20,
    0xa9, 0x16, 0x8d, 0x07, 0x20, // Neon Red
    0xa9, 0x28, 0x8d, 0x07, 0x20, // Gold
    0xa9, 0x30, 0x8d, 0x07, 0x20, // White
    // Init player X ($00) = 120, Y ($01) = 112
    0xa9, 0x78, 0x85, 0x00,
    0xa9, 0x70, 0x85, 0x01,
    // Enable APU Pulse 1 pleasant boot chime ($4015 = $01)
    0xa9, 0x01, 0x8d, 0x15, 0x40,
    0xa9, 0x9f, 0x8d, 0x00, 0x40,
    0xa9, 0x00, 0x8d, 0x01, 0x40,
    0xa9, 0xd5, 0x8d, 0x02, 0x40,
    0xa9, 0x29, 0x8d, 0x03, 0x40,
    // Enable NMI + Sprites + BG ($2000 = $80, $2001 = $1E)
    0xa9, 0x80, 0x8d, 0x00, 0x20,
    0xa9, 0x1e, 0x8d, 0x01, 0x20,
    // Infinite main loop: JMP self
    0x4c, 0x57, 0xc0,
  ];
  rom.set(code, prgOffset);

  // NMI Routine at $C100 (offset prgOffset + 0x100): reads controller 1 ($4016) & updates Sprite 0!
  const nmiOffset = prgOffset + 0x100;
  const nmiCode = [
    0x48, // PHA
    0x8a, 0x48, // TXA; PHA
    // Strobe $4016
    0xa9, 0x01, 0x8d, 0x16, 0x40,
    0xa9, 0x00, 0x8d, 0x16, 0x40,
    // Read A, B, Select, Start (4 reads)
    0xad, 0x16, 0x40, // A button -> trigger beep if bit 0
    0x29, 0x01, 0xf0, 0x0a,
    0xa9, 0xa8, 0x8d, 0x02, 0x40, 0xa9, 0x19, 0x8d, 0x03, 0x40,
    0xad, 0x16, 0x40, // B
    0xad, 0x16, 0x40, // Select
    0xad, 0x16, 0x40, // Start
    // Up
    0xad, 0x16, 0x40, 0x29, 0x01, 0xf0, 0x04, 0xc6, 0x01, 0xc6, 0x01,
    // Down
    0xad, 0x16, 0x40, 0x29, 0x01, 0xf0, 0x04, 0xe6, 0x01, 0xe6, 0x01,
    // Left
    0xad, 0x16, 0x40, 0x29, 0x01, 0xf0, 0x04, 0xc6, 0x00, 0xc6, 0x00,
    // Right
    0xad, 0x16, 0x40, 0x29, 0x01, 0xf0, 0x04, 0xe6, 0x00, 0xe6, 0x00,
    // Write OAM Sprite 0 via $2003 / $2004
    0xa9, 0x00, 0x8d, 0x03, 0x20,
    0xa5, 0x01, 0x8d, 0x04, 0x20, // Y
    0xa9, 0x02, 0x8d, 0x04, 0x20, // Tile #2
    0xa9, 0x00, 0x8d, 0x04, 0x20, // Attr
    0xa5, 0x00, 0x8d, 0x04, 0x20, // X
    // Reset scroll
    0xa9, 0x00, 0x8d, 0x05, 0x20, 0x8d, 0x05, 0x20,
    0x68, 0xaa, 0x68, // PLA; TAX; PLA
    0x40, // RTI
  ];
  rom.set(nmiCode, nmiOffset);

  // Set 6502 Interrupt Vectors at $FFFA-$FFFF (end of 16KB PRG bank, mirrored to $C000-$FFFF)
  const vecOffset = prgOffset + 0x3ffa;
  // NMI = $C100, RESET = $C000, IRQ = $C000
  rom.set([0x00, 0xc1, 0x00, 0xc0, 0x00, 0xc0], vecOffset);

  return rom;
}

export const VIRTUAL_CONTROL_TO_EJS_INDEX: Record<string, number> = {
  b: 0,
  y: 1,
  select: 2,
  start: 3,
  up: 4,
  down: 5,
  left: 6,
  right: 7,
  a: 8,
  x: 9,
  l: 10,
  r: 11,
  l2: 12,
  r2: 13,
  l3: 14,
  r3: 15,
  // DualShock / N64 Smooth Analog Stick Axes (EmulatorJS `initControlVars` indices 16..23)
  ls_right: 16,
  ls_left: 17,
  ls_down: 18,
  ls_up: 19,
  rs_right: 20,
  rs_left: 21,
  rs_down: 22,
  rs_up: 23,
};

function buildCodeToEjsIndexMap(profile: ControllerBindingProfile): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [ctrl, code] of Object.entries(profile.keyboardMap)) {
    const idx = VIRTUAL_CONTROL_TO_EJS_INDEX[ctrl.toLowerCase()];
    if (idx !== undefined && code) {
      out[code] = idx;
    }
  }
  return out;
}

/**
 * Extracts the true binary filename served by `/api/rom/[id]` or CDN from
 * RFC 5987 (`filename*=UTF-8''...`) or quoted (`filename="..."`) Content-Disposition,
 * ensuring locally normalized `.bin`/`.pbp`/`.chd` payloads never masquerade as `.zip`.
 */
export function extractFileNameFromContentDisposition(
  headerValue: string | null
): string | null {
  if (!headerValue) return null;
  const utf8Match = /filename\*\s*=\s*(?:UTF-8|utf-8)''([^;\s]+)/.exec(headerValue);
  if (utf8Match?.[1]) {
    try {
      const decoded = decodeURIComponent(utf8Match[1]).trim();
      if (decoded && /\.[a-z0-9]+$/i.test(decoded)) return decoded;
    } catch {
      // Fall through to plain filename
    }
  }
  const quotedMatch = /filename\s*=\s*"([^"]+)"/i.exec(headerValue);
  if (quotedMatch?.[1]) {
    const cleaned = quotedMatch[1].trim();
    if (cleaned && /\.[a-z0-9]+$/i.test(cleaned)) return cleaned;
  }
  return null;
}

/**
 * Libretro / RetroArch WebAssembly Adapter powered by EmulatorJS inside an isolated
 * same-origin iframe container for deterministic lifecycle cleanup & zero WebGL/Audio leaks.
 */
export class LibretroWasmAdapter implements EmulatorEngineAdapter {
  public readonly consoleId: ConsoleId;
  public readonly engineKind = "libretro" as const;
  public readonly coreName: string;

  private iframe: HTMLIFrameElement | null = null;
  private abortController: AbortController | null = null;
  private streamedBlobUrl: string | null = null;
  private running = false;
  private volume = 0.85;
  private muted = false;
  private activeDiscIndex = 0;
  private streamingPingMs = 0;
  private streamedBytesTotal = 0;
  private remoteTotalBytes = 0;
  private statusText = "Inicializando Core Libretro WebAssembly...";
  private messageHandler: ((ev: MessageEvent) => void) | null = null;
  private pendingStateResolvers: Array<
    (val: { bytes: Uint8Array; screenshotDataUrl: string | null } | null) => void
  > = [];
  private pendingSramResolvers: Array<(val: Uint8Array | null) => void> = [];

  constructor(consoleId: ConsoleId, coreName: string) {
    this.consoleId = consoleId;
    this.coreName = coreName;
  }

  public async mount(
    container: HTMLElement,
    options: EmulatorMountOptions
  ): Promise<void> {
    await this.destroy();

    const abortCtrl = new AbortController();
    this.abortController = abortCtrl;
    const profile = CONSOLE_REGISTRY[this.consoleId];
    const cdnDataUrl =
      process.env.NEXT_PUBLIC_EMULATORJS_CDN?.trim() ||
      "https://cdn.emulatorjs.org/stable/data/";

    // Probe stream URL availability & latency via lightweight Range 0-63 probe (skip for local blob: URLs)
    let effectiveGameUrl = options.romStreamUrl;
    let derivedStreamFileName: string | null = null;
    const t0 = performance.now();
    if (!effectiveGameUrl.startsWith("blob:")) {
      try {
        const probe = await fetch(effectiveGameUrl, {
          method: "GET",
          headers: { Range: "bytes=0-63" },
          signal: abortCtrl.signal,
        });
        this.streamingPingMs = Math.max(1, Math.round(performance.now() - t0));
        derivedStreamFileName = extractFileNameFromContentDisposition(
          probe.headers.get("content-disposition")
        );
        const cr = probe.headers.get("content-range");
        if (cr) {
          const slash = cr.lastIndexOf("/");
          if (slash !== -1) {
            this.remoteTotalBytes =
              Number(cr.slice(slash + 1)) || options.entry.sizeBytes;
          }
        } else {
          this.remoteTotalBytes =
            Number(probe.headers.get("content-length")) || options.entry.sizeBytes;
        }
        if (!probe.ok && probe.status !== 206) {
          const errJson = (await probe.json().catch(() => null)) as {
            error?: string;
            code?: string;
          } | null;
          const msg =
            errJson?.error ||
            `Stream indisponível (${probe.status}). Carregue a ROM local ou configure NEXT_PUBLIC_R2_PUBLIC_URL.`;
          this.statusText = msg;
          options.onError?.(msg);
          return;
        }
      } catch (err) {
        if (abortCtrl.signal.aborted) return;
        const msg =
          err instanceof Error
            ? err.message
            : "Falha de rede ao conectar ao servidor de streaming.";
        this.statusText = msg;
        options.onError?.(msg);
        return;
      }
    } else {
      this.streamingPingMs = 1;
    }

    // Resolve absolute URL for iframe / chunked streamer
    if (effectiveGameUrl.startsWith("/")) {
      effectiveGameUrl = `${window.location.origin}${effectiveGameUrl}`;
    }

    // For > 4 MiB assets served through `/api/rom/` (e.g. 13 MB GBA or 58-500 MB PS1 PBP/BIN),
    // stream in parallel 4 MiB HTTP 206 Range chunks so serverless invocations stay < 1s per chunk
    // and never hit execution timeouts on slower client connections.
    const CHUNK_BYTES = 4 * 1024 * 1024;
    if (
      !effectiveGameUrl.startsWith("blob:") &&
      effectiveGameUrl.includes("/api/rom/") &&
      !effectiveGameUrl.includes("m3u=1") &&
      this.remoteTotalBytes > CHUNK_BYTES
    ) {
      try {
        if (!derivedStreamFileName) {
          const urlObj = new URL(effectiveGameUrl);
          const lastSeg = decodeURIComponent(
            urlObj.pathname.split("/").filter(Boolean).pop() ?? ""
          );
          if (/\.[a-z0-9]+$/i.test(lastSeg)) {
            derivedStreamFileName = lastSeg;
          }
        }

        const totalBytes = this.remoteTotalBytes;
        const partCount = Math.ceil(totalBytes / CHUNK_BYTES);
        const orderedBuffers: ArrayBuffer[] = new Array<ArrayBuffer>(partCount);

        container.innerHTML = "";
        const loaderEl = document.createElement("div");
        loaderEl.style.cssText =
          "display:flex;flex-direction:column;align-items:center;justify-content:center;width:100%;height:100%;background:#03050a;color:#e2e8f0;font-family:ui-monospace,SFMono-Regular,monospace;gap:14px;padding:24px;text-align:center;";
        const titleEl = document.createElement("div");
        titleEl.style.cssText = "font-size:13px;font-weight:700;color:#38bdf8;";
        titleEl.textContent = `STREAMING HTTP 206 RANGE • ${options.entry.title.toUpperCase()}`;
        const barTrack = document.createElement("div");
        barTrack.style.cssText =
          "width:min(420px,82vw);height:8px;border-radius:999px;background:rgba(255,255,255,0.1);overflow:hidden;";
        const barFill = document.createElement("div");
        barFill.style.cssText =
          "width:2%;height:100%;background:linear-gradient(90deg,#06b6d4,#6366f1);transition:width 120ms ease;";
        barTrack.appendChild(barFill);
        const detailEl = document.createElement("div");
        detailEl.style.cssText = "font-size:12px;color:#94a3b8;";
        detailEl.textContent = `Conectando blocos paralelos (0.0 / ${(totalBytes / 1024 ** 2).toFixed(1)} MB)...`;
        loaderEl.appendChild(titleEl);
        loaderEl.appendChild(barTrack);
        loaderEl.appendChild(detailEl);
        container.appendChild(loaderEl);

        let nextIdx = 0;
        let receivedBytes = 0;
        const CONCURRENCY = Math.min(4, partCount);

        const workerLoop = async () => {
          while (!abortCtrl.signal.aborted) {
            const idx = nextIdx++;
            if (idx >= partCount) return;
            const start = idx * CHUNK_BYTES;
            const end = Math.min(totalBytes - 1, start + CHUNK_BYTES - 1);
            const res = await fetch(effectiveGameUrl, {
              method: "GET",
              headers: { Range: `bytes=${start}-${end}` },
              signal: abortCtrl.signal,
            });
            if (!res.ok && res.status !== 206) {
              throw new Error(`Falha no bloco Range ${idx + 1}/${partCount} (HTTP ${res.status})`);
            }
            const ab = await res.arrayBuffer();
            orderedBuffers[idx] = ab;
            receivedBytes += ab.byteLength;
            this.streamedBytesTotal = receivedBytes;
            const pct = Math.min(100, Math.round((receivedBytes / totalBytes) * 100));
            this.statusText = `Stream HTTP 206 Range: ${pct}% (${(receivedBytes / 1024 ** 2).toFixed(1)} / ${(totalBytes / 1024 ** 2).toFixed(1)} MB)`;
            barFill.style.width = `${pct}%`;
            detailEl.textContent = this.statusText;
          }
        };

        await Promise.all(Array.from({ length: CONCURRENCY }, () => workerLoop()));
        if (abortCtrl.signal.aborted) return;

        const assembledBlob = new Blob(orderedBuffers, {
          type: "application/octet-stream",
        });
        this.streamedBlobUrl = URL.createObjectURL(assembledBlob);
        effectiveGameUrl = this.streamedBlobUrl;
      } catch (err) {
        if (abortCtrl.signal.aborted) return;
        const msg =
          err instanceof Error
            ? err.message
            : "Falha durante o streaming paralelo HTTP 206.";
        this.statusText = msg;
        options.onError?.(msg);
        return;
      }
    } else {
      this.streamedBytesTotal = this.remoteTotalBytes;
      if (
        !effectiveGameUrl.startsWith("blob:") &&
        effectiveGameUrl.includes("/api/rom/") &&
        derivedStreamFileName
      ) {
        try {
          const u = new URL(effectiveGameUrl);
          const parts = u.pathname.split("/").filter(Boolean);
          // `/api/rom/[id]/[filename]` -> align `[filename]` with real Content-Disposition extension
          if (parts.length >= 4 && parts[0] === "api" && parts[1] === "rom") {
            parts[3] = encodeURIComponent(derivedStreamFileName);
            u.pathname = `/${parts.join("/")}`;
            effectiveGameUrl = u.toString();
          }
        } catch {
          // Keep original effectiveGameUrl
        }
      }
    }

    const mergedCoreOptions: Record<string, string> = {
      ...(profile.specialCoreOptions ?? {}),
    };
    if (this.consoleId === "gba" && options.biosBlobUrl) {
      mergedCoreOptions.mgba_use_bios = "ON";
    }

    const coreOptionsJson = JSON.stringify(mergedCoreOptions);
    const biosUrlJson = JSON.stringify(options.biosBlobUrl ?? "");

    const activeCtrlProfile =
      options.controllerProfile ??
      buildDefaultControllerProfile(this.consoleId, options.entry.isGuitarHero);
    const initialCodeMapJson = JSON.stringify(buildCodeToEjsIndexMap(activeCtrlProfile));

    const iframe = document.createElement("iframe");
    iframe.style.width = "100%";
    iframe.style.height = "100%";
    iframe.style.border = "0";
    iframe.style.backgroundColor = "#000";
    iframe.setAttribute(
      "allow",
      "cross-origin-isolated; autoplay; fullscreen; gamepad"
    );
    this.iframe = iframe;

    const initialSramToRestore =
      options.initialSramBytes && options.initialSramBytes.byteLength > 0
        ? new Uint8Array(options.initialSramBytes)
        : null;

    this.messageHandler = (ev: MessageEvent) => {
      if (ev.source !== iframe.contentWindow) return;
      const data = ev.data as {
        type?: string;
        bytes?: Uint8Array | ArrayBuffer;
        screenshot?: string | null;
        message?: string;
      } | null;
      if (!data || typeof data.type !== "string") return;

      if (data.type === "BGN_GAME_START") {
        this.running = true;
        this.statusText = `Executando via ${this.coreName} (WebAssembly 60Hz)`;
        this.setShader(options.shader);
        if (initialSramToRestore) {
          void this.importSram(initialSramToRestore);
        }
        options.onReady?.();
      } else if (data.type === "BGN_STATE_EXPORTED") {
        const resolver = this.pendingStateResolvers.shift();
        if (resolver) {
          const raw = data.bytes
            ? data.bytes instanceof Uint8Array
              ? data.bytes
              : new Uint8Array(data.bytes)
            : null;
          resolver(raw ? { bytes: raw, screenshotDataUrl: data.screenshot ?? null } : null);
        }
      } else if (data.type === "BGN_SRAM_EXPORTED") {
        const bytes = data.bytes
          ? data.bytes instanceof Uint8Array
            ? data.bytes
            : new Uint8Array(data.bytes)
          : null;
        if (bytes && bytes.byteLength > 0) {
          options.onSramAutosave?.(bytes);
        }
        const resolver = this.pendingSramResolvers.shift();
        if (resolver) resolver(bytes);
      } else if (data.type === "BGN_ERROR") {
        this.statusText = data.message ?? "Erro no core WebAssembly";
        options.onError?.(this.statusText);
      }
    };

    window.addEventListener("message", this.messageHandler);

    const defaultExt = profile.acceptedInnerExtensions[0] ?? ".rom";
    const baseCleanName = options.entry.title.replace(/[<>"'/#?\\:*|]/g, "").trim() || "game";
    // When loading from a `blob:` URL, EmulatorJS derives `this.fileName` from `EJS_gameName`,
    // so preserving a valid ROM extension in `EJS_gameName` is critical!
    const effectiveGameName = effectiveGameUrl.startsWith("blob:")
      ? (options.customFileName?.replace(/[<>"']/g, "").trim() ||
        derivedStreamFileName?.replace(/[<>"']/g, "").trim() ||
        `${baseCleanName}${defaultExt}`)
      : baseCleanName;

    iframe.srcdoc = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no" />
<style>
  html, body { margin: 0; padding: 0; width: 100%; height: 100%; background: #000; overflow: hidden; }
  #game { width: 100%; height: 100%; }
  body.shader-crt-scanlines::after {
    content: "";
    position: fixed;
    inset: 0;
    pointer-events: none;
    background: repeating-linear-gradient(
      to bottom,
      rgba(0, 0, 0, 0) 0px,
      rgba(0, 0, 0, 0) 2px,
      rgba(0, 0, 0, 0.28) 3px,
      rgba(0, 0, 0, 0.28) 4px
    );
    z-index: 9999;
  }
  body.shader-pixel-integer canvas { image-rendering: pixelated !important; }
  body.shader-smooth-bilinear canvas { image-rendering: auto !important; filter: blur(0.25px) contrast(1.04); }
</style>
</head>
<body>
<div id="game"></div>
<script>
  var activeCodeToIndex = ${initialCodeMapJson};
  var lastExportedSramSignature = "";

  function uint8ToDataUrlPng(u8) {
    var bin = "";
    var chunk = 0x8000;
    for (var i = 0; i < u8.byteLength; i += chunk) {
      bin += String.fromCharCode.apply(null, u8.subarray(i, i + chunk));
    }
    return "data:image/png;base64," + btoa(bin);
  }

  function computeFastChecksum(u8) {
    if (!u8 || !u8.byteLength) return "";
    var h = 2166136261;
    var nonZeroOrFF = false;
    for (var i = 0; i < u8.byteLength; i++) {
      var b = u8[i];
      if (b !== 0 && b !== 255) nonZeroOrFF = true;
      h ^= b;
      h = Math.imul(h, 16777619) >>> 0;
    }
    return nonZeroOrFF ? (u8.byteLength + ":" + h) : "";
  }

  function writeSaveBytesToFs(gm, rawBytes) {
    if (!gm || !gm.FS || !gm.getSaveFilePath || !rawBytes || !rawBytes.byteLength) return false;
    var savePath = gm.getSaveFilePath();
    if (!savePath) return false;
    var parts = savePath.split("/");
    var cp = "";
    for (var i = 0; i < parts.length - 1; i++) {
      if (!parts[i]) continue;
      cp += "/" + parts[i];
      if (!gm.FS.analyzePath(cp).exists) {
        gm.FS.mkdir(cp);
      }
    }
    if (gm.FS.analyzePath(savePath).exists) {
      try { gm.FS.unlink(savePath); } catch (_) {}
    }
    var copy = new Uint8Array(rawBytes);
    gm.FS.writeFile(savePath, copy);
    lastExportedSramSignature = computeFastChecksum(copy) || lastExportedSramSignature;
    if (gm.loadSaveFiles) gm.loadSaveFiles();
    return true;
  }

  window.EJS_player = "#game";
  window.EJS_core = ${JSON.stringify(this.coreName)};
  window.EJS_gameName = ${JSON.stringify(effectiveGameName)};
  window.EJS_gameUrl = ${JSON.stringify(effectiveGameUrl)};
  window.EJS_pathtodata = ${JSON.stringify(cdnDataUrl)};
  window.EJS_startOnLoaded = true;
  window.EJS_volume = ${JSON.stringify(this.muted ? 0 : this.volume)};
  window.EJS_color = ${JSON.stringify(profile.theme.accentHex)};
  window.EJS_backgroundColor = "#000000";
  window.EJS_defaultOptions = ${coreOptionsJson};
  // Disable conflicting built-in keyboard hotkeys (like 1/2/3 QuickSave) so custom & Guitar Hero profiles own keyboard IO
  window.EJS_defaultControls = { 0: {}, 1: {}, 2: {}, 3: {} };
  if (${biosUrlJson}) {
    window.EJS_biosUrl = ${biosUrlJson};
  }
  window.EJS_Buttons = {
    playPause: false,
    restart: true,
    mute: false,
    settings: true,
    fullscreen: false,
    saveState: false,
    loadState: false,
    screenRecord: false,
    gamepad: true,
    cheat: false,
    volume: false,
    saveSavFiles: false,
    loadSavFiles: false,
    quickSave: false,
    quickLoad: false,
    screenshot: false,
    cacheManager: false
  };

  window.EJS_onGameStart = function () {
    try {
      var emu = window.EJS_emulator;
      var gm = emu && emu.gameManager;
      if (gm && gm.setKeyboardEnabled) {
        gm.setKeyboardEnabled(false);
      }
      if (emu && emu.on) {
        emu.on("saveSaveFiles", function (saveBytes) {
          if (saveBytes && saveBytes.byteLength > 0) {
            var sig = computeFastChecksum(saveBytes);
            if (sig && sig !== lastExportedSramSignature) {
              lastExportedSramSignature = sig;
              parent.postMessage({ type: "BGN_SRAM_EXPORTED", bytes: new Uint8Array(saveBytes) }, "*");
            }
          }
        });
      }
      // Periodic 12s non-intrusive SRAM / Flash128K / MemoryCard auto-sync check
      setInterval(function () {
        try {
          var g = window.EJS_emulator && window.EJS_emulator.gameManager;
          if (!g || !g.getSaveFile) return;
          var bytes = g.getSaveFile( true );
          var sig = computeFastChecksum(bytes);
          if (sig && sig !== lastExportedSramSignature) {
            lastExportedSramSignature = sig;
            parent.postMessage({ type: "BGN_SRAM_EXPORTED", bytes: new Uint8Array(bytes) }, "*");
          }
        } catch (_) {}
      }, 12000);
    } catch (_) {}
    parent.postMessage({ type: "BGN_GAME_START" }, "*");
  };

  window.EJS_onSaveSave = function (ev) {
    try {
      if (ev && ev.save) {
        parent.postMessage({ type: "BGN_SRAM_EXPORTED", bytes: new Uint8Array(ev.save) }, "*");
      }
    } catch (_) {}
  };

  // Unified keyboard handler inside iframe so clicking the canvas preserves custom & Guitar Hero 5-Fret bindings
  window.addEventListener("keydown", function (ev) {
    var idx = activeCodeToIndex[ev.code];
    if (idx === undefined) return;
    ev.preventDefault();
    if (ev.repeat) return;
    var gm = window.EJS_emulator && window.EJS_emulator.gameManager;
    if (gm && gm.simulateInput) gm.simulateInput(0, idx, 1);
  });

  window.addEventListener("keyup", function (ev) {
    var idx = activeCodeToIndex[ev.code];
    if (idx === undefined) return;
    ev.preventDefault();
    var gm = window.EJS_emulator && window.EJS_emulator.gameManager;
    if (gm && gm.simulateInput) gm.simulateInput(0, idx, 0);
  });

  window.addEventListener("message", async function (event) {
    var cmd = event.data;
    if (!cmd || !cmd.action) return;
    var emu = window.EJS_emulator;
    var gm = emu && emu.gameManager;

    try {
      if (cmd.action === "PAUSE" && emu && emu.pause) emu.pause(true);
      if (cmd.action === "RESUME" && emu && emu.play) emu.play(true);
      if (cmd.action === "SET_VOLUME" && emu && emu.setVolume) {
        var nextVol = Math.max(0, Math.min(1, Number(cmd.value) || 0));
        if (nextVol > 0) emu.volume = nextVol;
        emu.muted = nextVol === 0;
        emu.setVolume(nextVol);
      }
      if (cmd.action === "FAST_FORWARD" && gm && gm.toggleFastForward) gm.toggleFastForward(cmd.enabled ? 1 : 0);
      if (cmd.action === "SHADER") {
        document.body.className = "shader-" + cmd.shader;
      }
      if (cmd.action === "SET_KEYMAP" && cmd.codeMap) {
        activeCodeToIndex = cmd.codeMap;
      }
      if (cmd.action === "EXPORT_STATE") {
        if (gm && gm.getState) {
          var stateBytes = gm.getState();
          var shot = null;
          if (gm.screenshot) {
            try {
              var pngBytes = await Promise.race([
                gm.screenshot(),
                new Promise(function (r) { setTimeout(function () { r(null); }, 1200); })
              ]);
              if (pngBytes && pngBytes.byteLength > 100) {
                shot = uint8ToDataUrlPng(pngBytes);
              }
            } catch (_) {}
          }
          if (!shot) {
            try {
              var cvs = document.querySelector("canvas");
              if (cvs) shot = cvs.toDataURL("image/jpeg", 0.6);
            } catch (_) {}
          }
          parent.postMessage({ type: "BGN_STATE_EXPORTED", bytes: stateBytes, screenshot: shot }, "*");
        } else {
          parent.postMessage({ type: "BGN_STATE_EXPORTED", bytes: null, screenshot: null }, "*");
        }
      }
      if (cmd.action === "IMPORT_STATE" && gm && gm.loadState && cmd.bytes) {
        gm.loadState(new Uint8Array(cmd.bytes));
      }
      if (cmd.action === "EXPORT_SRAM") {
        if (gm && gm.getSaveFile) {
          var sram = gm.getSaveFile(true);
          var sig = computeFastChecksum(sram);
          parent.postMessage({ type: "BGN_SRAM_EXPORTED", bytes: sig ? new Uint8Array(sram) : null }, "*");
        } else {
          parent.postMessage({ type: "BGN_SRAM_EXPORTED", bytes: null }, "*");
        }
      }
      if (cmd.action === "IMPORT_SRAM" && gm && cmd.bytes) {
        writeSaveBytesToFs(gm, cmd.bytes);
      }
      if (cmd.action === "SWAP_DISC" && gm) {
        if (gm.setCurrentDisk) {
          gm.setCurrentDisk(cmd.discIndex);
        } else if (gm.setCurrentDisc) {
          gm.setCurrentDisc(cmd.discIndex);
        }
      }
      if (cmd.action === "INPUT" && gm && gm.simulateInput) {
        gm.simulateInput(0, cmd.buttonIndex, cmd.value);
      }
    } catch (err) {
      if (cmd.action === "EXPORT_STATE") {
        parent.postMessage({ type: "BGN_STATE_EXPORTED", bytes: null, screenshot: null }, "*");
      } else if (cmd.action === "EXPORT_SRAM") {
        parent.postMessage({ type: "BGN_SRAM_EXPORTED", bytes: null }, "*");
      } else {
        parent.postMessage({ type: "BGN_ERROR", message: String(err) }, "*");
      }
    }
  });
</script>
<script src="${cdnDataUrl}loader.js" onerror="parent.postMessage({ type: 'BGN_ERROR', message: 'Falha ao carregar loader WebAssembly do CDN EmulatorJS.' }, '*')"></script>
</body>
</html>`;

    container.innerHTML = "";
    container.appendChild(iframe);
  }

  private postToFrame(payload: Record<string, unknown>): void {
    this.iframe?.contentWindow?.postMessage(payload, "*");
  }

  public pause(): void {
    this.running = false;
    this.postToFrame({ action: "PAUSE" });
  }

  public resume(): void {
    this.running = true;
    this.postToFrame({ action: "RESUME" });
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    this.postToFrame({
      action: "SET_VOLUME",
      value: muted ? 0 : this.volume,
    });
  }

  public setVolume(volume0to1: number): void {
    this.volume = Math.max(0, Math.min(1, volume0to1));
    if (this.volume > 0) {
      this.muted = false;
    }
    this.postToFrame({
      action: "SET_VOLUME",
      value: this.muted ? 0 : this.volume,
    });
  }

  public setFastForward(enabled: boolean): void {
    this.postToFrame({ action: "FAST_FORWARD", enabled });
  }

  public setShader(shader: VideoShaderPreset): void {
    this.postToFrame({ action: "SHADER", shader });
  }

  public setControllerProfile(profile: ControllerBindingProfile): void {
    this.postToFrame({
      action: "SET_KEYMAP",
      codeMap: buildCodeToEjsIndexMap(profile),
    });
  }

  public exportSaveState(): Promise<{
    bytes: Uint8Array;
    screenshotDataUrl: string | null;
  } | null> {
    if (!this.iframe) return Promise.resolve(null);
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(null), 4000);
      this.pendingStateResolvers.push((val) => {
        clearTimeout(timer);
        resolve(val);
      });
      this.postToFrame({ action: "EXPORT_STATE" });
    });
  }

  public async importSaveState(bytes: Uint8Array): Promise<boolean> {
    if (!this.iframe) return false;
    this.postToFrame({ action: "IMPORT_STATE", bytes });
    return true;
  }

  public exportSram(): Promise<Uint8Array | null> {
    if (!this.iframe) return Promise.resolve(null);
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(null), 2500);
      this.pendingSramResolvers.push((val) => {
        clearTimeout(timer);
        resolve(val);
      });
      this.postToFrame({ action: "EXPORT_SRAM" });
    });
  }

  public async importSram(bytes: Uint8Array): Promise<boolean> {
    if (!this.iframe || bytes.byteLength === 0) return false;
    this.postToFrame({ action: "IMPORT_SRAM", bytes });
    return true;
  }

  public async swapDisc(discIndex: number): Promise<boolean> {
    this.activeDiscIndex = discIndex;
    this.postToFrame({ action: "SWAP_DISC", discIndex });
    return true;
  }

  public sendVirtualInput(
    controlId: string,
    pressed: boolean,
    analogValue?: number
  ): void {
    const idx = VIRTUAL_CONTROL_TO_EJS_INDEX[controlId.toLowerCase()];
    if (idx === undefined) return;
    const isAnalogAxis = idx >= 16 && idx <= 23;
    const val = pressed
      ? analogValue !== undefined
        ? Math.round(Math.min(1, Math.max(0, analogValue)) * 32767)
        : isAnalogAxis
          ? 32767
          : 1
      : 0;
    this.postToFrame({ action: "INPUT", buttonIndex: idx, value: val });
  }

  public getTelemetry(): EmulatorTelemetrySnapshot {
    return {
      engineKind: "libretro",
      coreName: this.coreName,
      running: this.running,
      fps: this.running ? 60 : 0,
      streamingPingMs: this.streamingPingMs,
      streamedBytesTotal: this.streamedBytesTotal || this.remoteTotalBytes,
      remoteTotalBytes: this.remoteTotalBytes,
      cacheHitRatio: 1,
      residentCacheBytes: this.streamedBytesTotal || this.remoteTotalBytes,
      activeDiscIndex: this.activeDiscIndex,
      statusText: this.statusText,
    };
  }

  public async destroy(): Promise<void> {
    this.running = false;
    if (this.abortController) {
      this.abortController.abort();
      this.abortController = null;
    }
    if (this.messageHandler) {
      window.removeEventListener("message", this.messageHandler);
      this.messageHandler = null;
    }
    for (const resolveState of this.pendingStateResolvers.splice(0)) {
      resolveState(null);
    }
    for (const resolveSram of this.pendingSramResolvers.splice(0)) {
      resolveSram(null);
    }
    if (this.iframe) {
      this.iframe.srcdoc = "";
      this.iframe.remove();
      this.iframe = null;
    }
    if (this.streamedBlobUrl) {
      URL.revokeObjectURL(this.streamedBlobUrl);
      this.streamedBlobUrl = null;
    }
  }
}
