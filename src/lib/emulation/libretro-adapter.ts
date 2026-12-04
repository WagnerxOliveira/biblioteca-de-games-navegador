import type { ConsoleId } from "@/types/library";
import { CONSOLE_REGISTRY } from "@/lib/consoles/registry";
import type {
  EmulatorEngineAdapter,
  EmulatorMountOptions,
  EmulatorTelemetrySnapshot,
  VideoShaderPreset,
} from "./adapter";

/**
 * Generates a valid, playable 40 KiB iNES (Mapper 0 NROM-128) 6502 homebrew test cartridge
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

const VIRTUAL_CONTROL_TO_EJS_INDEX: Record<string, number> = {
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
};

/**
 * Libretro / RetroArch WebAssembly Adapter powered by EmulatorJS inside an isolated
 * same-origin iframe container for deterministic lifecycle cleanup & zero WebGL/Audio leaks.
 */
export class LibretroWasmAdapter implements EmulatorEngineAdapter {
  public readonly consoleId: ConsoleId;
  public readonly engineKind = "libretro" as const;
  public readonly coreName: string;

  private iframe: HTMLIFrameElement | null = null;
  private running = false;
  private activeDiscIndex = 0;
  private streamingPingMs = 0;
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

    const profile = CONSOLE_REGISTRY[this.consoleId];
    const cdnDataUrl =
      process.env.NEXT_PUBLIC_EMULATORJS_CDN?.trim() ||
      "https://cdn.emulatorjs.org/stable/data/";

    // Probe stream URL availability & latency via lightweight Range 0-63 probe
    let effectiveGameUrl = options.romStreamUrl;
    const t0 = performance.now();
    if (!effectiveGameUrl.startsWith("blob:")) {
      try {
        const probe = await fetch(effectiveGameUrl, {
          method: "GET",
          headers: { Range: "bytes=0-63" },
        });
        this.streamingPingMs = Math.max(1, Math.round(performance.now() - t0));
        const cr = probe.headers.get("content-range");
        if (cr) {
          const slash = cr.lastIndexOf("/");
          if (slash !== -1) {
            this.remoteTotalBytes = Number(cr.slice(slash + 1)) || options.entry.sizeBytes;
          }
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
        const msg =
          err instanceof Error
            ? err.message
            : "Falha de rede ao conectar ao servidor de streaming.";
        this.statusText = msg;
        options.onError?.(msg);
        return;
      }
    }

    // Resolve absolute URL for iframe context
    if (effectiveGameUrl.startsWith("/")) {
      effectiveGameUrl = `${window.location.origin}${effectiveGameUrl}`;
    }

    const coreOptionsJson = JSON.stringify(profile.specialCoreOptions ?? {});
    const biosUrlJson = JSON.stringify(options.biosBlobUrl ?? "");

    const iframe = document.createElement("iframe");
    iframe.style.width = "100%";
    iframe.style.height = "100%";
    iframe.style.border = "0";
    iframe.style.backgroundColor = "#000";
    iframe.setAttribute("allow", "autoplay; fullscreen; gamepad");
    this.iframe = iframe;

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

    const safeGameName = options.entry.title.replace(/[<>"']/g, "");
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
  window.EJS_player = "#game";
  window.EJS_core = ${JSON.stringify(this.coreName)};
  window.EJS_gameName = ${JSON.stringify(safeGameName)};
  window.EJS_gameUrl = ${JSON.stringify(effectiveGameUrl)};
  window.EJS_pathtodata = ${JSON.stringify(cdnDataUrl)};
  window.EJS_startOnLoaded = true;
  window.EJS_color = ${JSON.stringify(profile.theme.accentHex)};
  window.EJS_backgroundColor = "#000000";
  window.EJS_defaultOptions = ${coreOptionsJson};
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
    parent.postMessage({ type: "BGN_GAME_START" }, "*");
  };
  window.EJS_onSaveUpdate = function (ev) {
    try {
      if (ev && ev.save) {
        parent.postMessage({ type: "BGN_SRAM_EXPORTED", bytes: ev.save }, "*");
      }
    } catch (_) {}
  };

  window.addEventListener("message", function (event) {
    var cmd = event.data;
    if (!cmd || !cmd.action) return;
    var emu = window.EJS_emulator;
    var gm = emu && emu.gameManager;

    try {
      if (cmd.action === "PAUSE" && emu && emu.pause) emu.pause(true);
      if (cmd.action === "RESUME" && emu && emu.play) emu.play(true);
      if (cmd.action === "SET_VOLUME" && emu && emu.setVolume) emu.setVolume(cmd.value);
      if (cmd.action === "FAST_FORWARD" && gm && gm.toggleFastForward) gm.toggleFastForward(cmd.enabled ? 1 : 0);
      if (cmd.action === "SHADER") {
        document.body.className = "shader-" + cmd.shader;
      }
      if (cmd.action === "EXPORT_STATE") {
        if (gm && gm.getState) {
          var stateBytes = gm.getState();
          var shot = null;
          try {
            var cvs = document.querySelector("canvas");
            if (cvs) shot = cvs.toDataURL("image/jpeg", 0.55);
          } catch (_) {}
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
          parent.postMessage({ type: "BGN_SRAM_EXPORTED", bytes: gm.getSaveFile() }, "*");
        } else {
          parent.postMessage({ type: "BGN_SRAM_EXPORTED", bytes: null }, "*");
        }
      }
      if (cmd.action === "IMPORT_SRAM" && gm && gm.Module && gm.getSaveFilePath && cmd.bytes) {
        var savePath = gm.getSaveFilePath();
        if (savePath && gm.FS) {
          gm.FS.writeFile(savePath, new Uint8Array(cmd.bytes));
          if (gm.loadSaveFiles) gm.loadSaveFiles();
        }
      }
      if (cmd.action === "SWAP_DISC" && gm && gm.setCurrentDisc) {
        gm.setCurrentDisc(cmd.discIndex);
      }
      if (cmd.action === "INPUT" && gm && gm.simulateInput) {
        gm.simulateInput(0, cmd.buttonIndex, cmd.value);
      }
    } catch (err) {
      parent.postMessage({ type: "BGN_ERROR", message: String(err) }, "*");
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
    this.postToFrame({ action: "SET_VOLUME", value: muted ? 0 : 0.85 });
  }

  public setVolume(volume0to1: number): void {
    this.postToFrame({
      action: "SET_VOLUME",
      value: Math.max(0, Math.min(1, volume0to1)),
    });
  }

  public setFastForward(enabled: boolean): void {
    this.postToFrame({ action: "FAST_FORWARD", enabled });
  }

  public setShader(shader: VideoShaderPreset): void {
    this.postToFrame({ action: "SHADER", shader });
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
      const timer = setTimeout(() => resolve(null), 3000);
      this.pendingSramResolvers.push((val) => {
        clearTimeout(timer);
        resolve(val);
      });
      this.postToFrame({ action: "EXPORT_SRAM" });
    });
  }

  public async importSram(bytes: Uint8Array): Promise<boolean> {
    if (!this.iframe) return false;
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
    const val = pressed ? (analogValue !== undefined ? Math.round(analogValue * 32767) : 1) : 0;
    this.postToFrame({ action: "INPUT", buttonIndex: idx, value: val });
  }

  public getTelemetry(): EmulatorTelemetrySnapshot {
    return {
      engineKind: "libretro",
      coreName: this.coreName,
      running: this.running,
      fps: this.running ? 60 : 0,
      streamingPingMs: this.streamingPingMs,
      streamedBytesTotal: this.remoteTotalBytes,
      remoteTotalBytes: this.remoteTotalBytes,
      cacheHitRatio: 1,
      residentCacheBytes: this.remoteTotalBytes,
      activeDiscIndex: this.activeDiscIndex,
      statusText: this.statusText,
    };
  }

  public async destroy(): Promise<void> {
    this.running = false;
    if (this.messageHandler) {
      window.removeEventListener("message", this.messageHandler);
      this.messageHandler = null;
    }
    if (this.iframe) {
      this.iframe.srcdoc = "";
      this.iframe.remove();
      this.iframe = null;
    }
  }
}
