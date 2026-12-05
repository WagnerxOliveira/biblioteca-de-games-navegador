import type {
  ConsoleId,
  ControllerBindingProfile,
  HardwareCapabilities,
} from "@/types/library";
import { buildDefaultControllerProfile } from "@/lib/input/keybindings";
import type {
  EmulatorEngineAdapter,
  EmulatorMountOptions,
  EmulatorTelemetrySnapshot,
  VideoShaderPreset,
} from "./adapter";
import { probeHardwareCapabilities } from "./hardware-probe";
import {
  parseIso9660VolumeFromBlockZero,
  PS2_DEFAULT_BLOCK_BYTES,
  SharedDiscBlockCache,
} from "./ps2-block-cache";

/**
 * Exact `InputProviderEmscripten.cpp` key-code bindings compiled into `Play.wasm` (`Source/ui_js/Main.cpp`).
 * Maps abstract DualShock 2 / Guitar Hero controls to `#outputCanvas` Emscripten keyboard codes.
 */
export const VIRTUAL_CONTROL_TO_PLAYJS_CODE: Record<string, string> = {
  start: "Enter",
  select: "Backspace",
  up: "ArrowUp",
  down: "ArrowDown",
  left: "ArrowLeft",
  right: "ArrowRight",
  // PS2 Face Buttons: Cross=b, Circle=a, Square=y, Triangle=x
  b: "KeyZ",
  a: "KeyX",
  y: "KeyA",
  x: "KeyS",
  // Shoulder & Stick Buttons
  l: "Key1",
  l2: "Key2",
  l3: "Key3",
  r: "Key8",
  r2: "Key9",
  r3: "Key0",
  // Left & Right Analog Sticks (`SetSimulatedAxisBinding` in `Main.cpp`)
  ls_left: "KeyF",
  ls_right: "KeyH",
  ls_up: "KeyT",
  ls_down: "KeyG",
  rs_left: "KeyJ",
  rs_right: "KeyL",
  rs_up: "KeyI",
  rs_down: "KeyK",
};

function buildUserKeyToPlayJsCodeMap(
  profile: ControllerBindingProfile
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [ctrl, userKeyCode] of Object.entries(profile.keyboardMap)) {
    const playCode = VIRTUAL_CONTROL_TO_PLAYJS_CODE[ctrl.toLowerCase()];
    if (playCode && userKeyCode) {
      out[userKeyCode] = playCode;
    }
  }
  return out;
}

type DetectedPs2PayloadKind = "zip" | "elf" | "chd" | "cso" | "isz" | "bin" | "iso";

function classifyPs2BlockZero(
  blockZero: Uint8Array,
  urlOrNameHint: string
): DetectedPs2PayloadKind {
  if (
    blockZero.byteLength >= 4 &&
    blockZero[0] === 0x50 &&
    blockZero[1] === 0x4b &&
    blockZero[2] === 0x03 &&
    blockZero[3] === 0x04
  ) {
    return "zip";
  }

  if (
    blockZero.byteLength >= 4 &&
    blockZero[0] === 0x7f &&
    blockZero[1] === 0x45 &&
    blockZero[2] === 0x4c &&
    blockZero[3] === 0x46
  ) {
    return "elf";
  }

  if (
    blockZero.byteLength >= 8 &&
    String.fromCharCode(
      blockZero[0] ?? 0,
      blockZero[1] ?? 0,
      blockZero[2] ?? 0,
      blockZero[3] ?? 0,
      blockZero[4] ?? 0,
      blockZero[5] ?? 0,
      blockZero[6] ?? 0,
      blockZero[7] ?? 0
    ) === "MComprHD"
  ) {
    return "chd";
  }

  if (
    blockZero.byteLength >= 4 &&
    blockZero[0] === 0x43 &&
    blockZero[1] === 0x49 &&
    blockZero[2] === 0x53 &&
    blockZero[3] === 0x4f
  ) {
    return "cso";
  }

  if (
    blockZero.byteLength >= 4 &&
    blockZero[0] === 0x49 &&
    blockZero[1] === 0x73 &&
    blockZero[2] === 0x5a &&
    blockZero[3] === 0x21
  ) {
    return "isz";
  }

  // Raw 2352-byte CD sync pattern: `00 FF FF FF FF FF FF FF FF FF FF 00`
  if (
    blockZero.byteLength >= 12 &&
    blockZero[0] === 0x00 &&
    blockZero[1] === 0xff &&
    blockZero[2] === 0xff &&
    blockZero[10] === 0xff &&
    blockZero[11] === 0x00
  ) {
    return "bin";
  }

  const lower = urlOrNameHint.toLowerCase();
  if (lower.endsWith(".elf")) return "elf";
  if (lower.endsWith(".chd")) return "chd";
  if (lower.endsWith(".cso")) return "cso";
  if (lower.endsWith(".bin") || lower.endsWith(".img")) return "bin";
  return "iso";
}

/**
 * Dedicated PlayStation 2 WebAssembly Engine Adapter (`Play!.js` Emotion Engine MIPS R5900 -> WASM JIT + WebGL2 GS)
 * integrated with our Web Worker + `SharedArrayBuffer` Block-Level HTTP 206 Range Streamer (`SharedDiscBlockCache`).
 *
 * Key invariant: NEVER downloads or allocates a 4.3 GB DVD5 / 8.52 GB DVD9 image into
 * WebAssembly's 4 GiB linear heap. `PlayModule.discImageDevice` reads 256 KiB sector-aligned
 * blocks directly from `SharedArrayBuffer` (O(1) cache hit) or on-demand via HTTP 206 Partial Content!
 */
export class PS2WasmAdapter implements EmulatorEngineAdapter {
  public readonly consoleId: ConsoleId;
  public readonly engineKind = "ps2-wasm" as const;
  public readonly coreName: string;

  private iframe: HTMLIFrameElement | null = null;
  private worker: Worker | null = null;
  private workerBlobUrl: string | null = null;
  private localBlobSource: Blob | null = null;
  private blockCache: SharedDiscBlockCache | null = null;
  private overlayCanvas: HTMLCanvasElement | null = null;
  private badgeEl: HTMLButtonElement | null = null;
  private rafId: number | null = null;
  private messageHandler: ((ev: MessageEvent) => void) | null = null;

  private running = false;
  private paused = false;
  private wasmCoreReady = false;
  private wasmBooted = false;
  private showTelemetryDrawer = false;
  private fastForward = false;
  private volume = 0.85;
  private muted = false;
  private activeDiscIndex = 0;
  private shader: VideoShaderPreset = "clean";
  private hardware: HardwareCapabilities | null = null;

  private liveGsFps = 0;
  private streamingPingMs = 0;
  private streamedBytesTotal = 0;
  private remoteTotalBytes = 0;
  private blockBytes = PS2_DEFAULT_BLOCK_BYTES;
  private archiveNeedsExtraction = false;
  private detectedPayloadKind: DetectedPs2PayloadKind = "iso";
  private isoVolumeId: string | null = null;
  private bootElf: string | null = null;
  private statusText = "Inicializando Play!.js WASM + HTTP 206 SAB Block Worker...";
  private activeInputs = new Set<string>();
  private virtualStateSnapshot = new Uint8Array(4096);

  private pendingBlockWaiters = new Map<
    number,
    Array<{ resolve: (bytes: Uint8Array) => void; reject: (err: Error) => void }>
  >();
  private pendingSramResolvers: Array<(val: Uint8Array | null) => void> = [];
  private pendingShotResolvers: Array<(val: string | null) => void> = [];

  constructor(consoleId: ConsoleId, coreName = "playjs-wasm") {
    this.consoleId = consoleId;
    this.coreName = coreName;
  }

  public async mount(
    container: HTMLElement,
    options: EmulatorMountOptions
  ): Promise<void> {
    await this.destroy();

    this.shader = options.shader;
    this.hardware = options.hardware ?? (await probeHardwareCapabilities());

    const slotCount = this.hardware.ps2Preset.cacheBlocksCount || 128;
    this.blockBytes =
      this.hardware.ps2Preset.blockSizeBytes || PS2_DEFAULT_BLOCK_BYTES;
    this.blockCache = new SharedDiscBlockCache(this.blockBytes, slotCount);

    let streamUrl = options.romStreamUrl;
    if (streamUrl.startsWith("/")) {
      streamUrl = `${window.location.origin}${streamUrl}`;
    }

    const activeCtrlProfile =
      options.controllerProfile ??
      buildDefaultControllerProfile(this.consoleId, options.entry.isGuitarHero);
    const keyMapJson = JSON.stringify(
      buildUserKeyToPlayJsCodeMap(activeCtrlProfile)
    );

    const rawPlayJsPath =
      process.env.NEXT_PUBLIC_PLAYJS_WASM_URL?.trim() || "/cores/ps2/Play.js";
    const playJsAbsUrl = new URL(
      rawPlayJsPath,
      window.location.origin
    ).toString();
    const playBaseDir = playJsAbsUrl.slice(0, playJsAbsUrl.lastIndexOf("/"));

    // Build Dual-Layer Stage:
    // 1. Isolated Same-Origin Play!.js WASM + WebGL2 `#outputCanvas` Iframe
    // 2. Compact SAB Telemetry Badge + Optional Diagnostic Drawer Overlay
    container.innerHTML = "";
    const wrapper = document.createElement("div");
    wrapper.style.cssText =
      "position:relative;width:100%;height:100%;display:flex;align-items:center;justify-content:center;background:#030712;overflow:hidden;";

    const iframe = document.createElement("iframe");
    iframe.style.cssText =
      "width:100%;height:100%;border:0;background:#030712;display:block;";
    iframe.setAttribute(
      "allow",
      "cross-origin-isolated; autoplay; fullscreen; gamepad"
    );
    this.iframe = iframe;
    wrapper.appendChild(iframe);

    // Non-intrusive SAB Telemetry Toggle Pill in Top-Right of Viewport
    const badgeBtn = document.createElement("button");
    badgeBtn.type = "button";
    badgeBtn.style.cssText =
      "position:absolute;top:10px;right:12px;z-index:12;padding:5px 11px;border-radius:999px;border:1px solid rgba(56,189,248,0.35);background:rgba(2,6,23,0.82);backdrop-filter:blur(8px);color:#7dd3fc;font:600 11px ui-monospace,SFMono-Regular,monospace;cursor:pointer;";
    badgeBtn.textContent = "Play!.js WASM • SAB 206";
    badgeBtn.title = "Inspecionar Matriz de Blocos SharedArrayBuffer (HTTP 206)";
    badgeBtn.onclick = () => {
      if (!this.archiveNeedsExtraction) {
        this.showTelemetryDrawer = !this.showTelemetryDrawer;
        this.syncOverlayVisibility();
      }
    };
    this.badgeEl = badgeBtn;
    wrapper.appendChild(badgeBtn);

    // Diagnostic / SAB Matrix Overlay Canvas (shown automatically when ZIP64 needs extraction, or toggled by user)
    const overlayCanvas = document.createElement("canvas");
    overlayCanvas.width = 640 * (this.hardware.ps2Preset.upscaleMultiplier || 1);
    overlayCanvas.height = 448 * (this.hardware.ps2Preset.upscaleMultiplier || 1);
    overlayCanvas.style.cssText =
      "position:absolute;inset:0;margin:auto;max-width:94%;max-height:92%;aspect-ratio:4/3;border-radius:16px;border:1px solid rgba(59,130,246,0.3);box-shadow:0 0 80px rgba(2,6,23,0.9);display:none;pointer-events:none;z-index:10;";
    this.overlayCanvas = overlayCanvas;
    wrapper.appendChild(overlayCanvas);

    container.appendChild(wrapper);

    const initialSramCopy =
      options.initialSramBytes && options.initialSramBytes.byteLength > 0
        ? new Uint8Array(options.initialSramBytes)
        : null;

    // Listen to messages from the Play!.js WASM iframe
    this.messageHandler = (ev: MessageEvent) => {
      if (ev.source !== iframe.contentWindow) return;
      const msg = ev.data as {
        type?: string;
        reqId?: number;
        offset?: number;
        size?: number;
        lastBlock?: number;
        fps?: number;
        message?: string;
        bytes?: Uint8Array | ArrayBuffer | null;
        screenshot?: string | null;
      } | null;
      if (!msg || typeof msg.type !== "string") return;

      if (msg.type === "PS2_WASM_READY") {
        this.wasmCoreReady = true;
        this.setShader(this.shader);
        this.postToFrame({
          action: "SET_VOLUME",
          value: this.muted ? 0 : this.volume,
        });
        if (initialSramCopy) {
          void this.importSram(initialSramCopy);
        }
        void this.tryBootMountedMedia(
          options.customFileName || options.romStreamUrl
        );
      } else if (msg.type === "PS2_BOOTED") {
        this.wasmBooted = true;
        if (!this.paused) {
          this.running = true;
        } else {
          this.postToFrame({ action: "PAUSE" });
        }
        this.syncOverlayVisibility();
      } else if (msg.type === "PS2_FPS" && typeof msg.fps === "number") {
        this.liveGsFps = this.paused ? 0 : msg.fps;
      } else if (msg.type === "PS2_SAB_FAST_HIT") {
        this.blockCache?.recordExternalHit();
        if (typeof msg.lastBlock === "number") {
          this.prefetchAhead(msg.lastBlock);
        }
      } else if (
        msg.type === "PS2_NEED_RANGE" &&
        typeof msg.reqId === "number" &&
        typeof msg.offset === "number" &&
        typeof msg.size === "number"
      ) {
        void this.readByteRange(msg.offset, msg.size)
          .then((slice) => {
            const copy = new Uint8Array(slice.byteLength);
            copy.set(slice);
            iframe.contentWindow?.postMessage(
              {
                action: "RANGE_RESULT",
                reqId: msg.reqId,
                bytes: copy,
              },
              "*",
              [copy.buffer]
            );
          })
          .catch(() => {
            iframe.contentWindow?.postMessage(
              {
                action: "RANGE_RESULT",
                reqId: msg.reqId,
                bytes: new Uint8Array(0),
              },
              "*"
            );
          });
      } else if (msg.type === "PS2_SRAM_EXPORTED") {
        const resolver = this.pendingSramResolvers.shift();
        if (resolver) {
          const out = msg.bytes
            ? msg.bytes instanceof Uint8Array
              ? msg.bytes
              : new Uint8Array(msg.bytes)
            : null;
          resolver(out);
        }
      } else if (msg.type === "PS2_SCREENSHOT") {
        const resolver = this.pendingShotResolvers.shift();
        if (resolver) {
          resolver(msg.screenshot ?? null);
        }
      } else if (msg.type === "PS2_WASM_ERROR") {
        this.statusText = msg.message ?? "Erro ao inicializar Play!.js WASM";
      }
    };

    window.addEventListener("message", this.messageHandler);

    // Mount Play!.js Emscripten WebAssembly runtime inside isolated same-origin iframe
    iframe.srcdoc = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8" />
<style>
  html, body {
    margin: 0;
    padding: 0;
    width: 100%;
    height: 100%;
    background: #030712;
    overflow: hidden;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  #outputCanvas {
    width: 100%;
    height: 100%;
    max-width: 100%;
    max-height: 100%;
    aspect-ratio: 4 / 3;
    object-fit: contain;
    outline: none;
    background: #000;
    box-shadow: 0 0 80px rgba(59, 130, 246, 0.22);
  }
  body.shader-crt-scanlines::after {
    content: "";
    position: fixed;
    inset: 0;
    pointer-events: none;
    background: repeating-linear-gradient(
      to bottom,
      rgba(0, 0, 0, 0) 0px,
      rgba(0, 0, 0, 0) 2px,
      rgba(0, 0, 0, 0.26) 3px,
      rgba(0, 0, 0, 0.26) 4px
    );
    z-index: 9999;
  }
  body.shader-pixel-integer #outputCanvas, body.shader-pixel-integer #pauseFreezeCanvas { image-rendering: pixelated !important; }
  body.shader-smooth-bilinear #outputCanvas, body.shader-smooth-bilinear #pauseFreezeCanvas { image-rendering: auto !important; filter: contrast(1.05) saturate(1.06); }
  #pauseFreezeCanvas {
    position: absolute;
    inset: 0;
    margin: auto;
    width: 100%;
    height: 100%;
    max-width: 100%;
    max-height: 100%;
    aspect-ratio: 4 / 3;
    object-fit: contain;
    pointer-events: none;
    display: none;
    z-index: 5;
  }
</style>
<script>
  // Intercept Worker & Web Audio API before Play.js initializes so pthreads, Volume, Mute, Pause & Destroy are deterministic
  (function () {
    var NativeWorker = window.Worker;
    window.__bgnWorkers = [];
    if (NativeWorker) {
      function PatchedWorker(scriptURL, options) {
        var w = options ? new NativeWorker(scriptURL, options) : new NativeWorker(scriptURL);
        window.__bgnWorkers.push(w);
        return w;
      }
      PatchedWorker.prototype = NativeWorker.prototype;
      window.Worker = PatchedWorker;
    }

    var NativeAC = window.AudioContext || window.webkitAudioContext;
    if (!NativeAC) return;
    window.__bgnAudioContexts = [];
    window.__bgnMasterGains = [];
    window.__bgnTargetVolume = 0.85;

    function PatchedAudioContext(opts) {
      var ctx = opts ? new NativeAC(opts) : new NativeAC();
      var realDest = ctx.destination;
      var masterGain = ctx.createGain();
      masterGain.gain.value = window.__bgnTargetVolume;
      masterGain.connect(realDest);
      window.__bgnAudioContexts.push(ctx);
      window.__bgnMasterGains.push(masterGain);

      var origConnect = AudioNode.prototype.connect;
      if (!AudioNode.prototype.__bgnPatched) {
        AudioNode.prototype.__bgnPatched = true;
        AudioNode.prototype.connect = function (dest) {
          if (dest === realDest && this !== masterGain) {
            return origConnect.call(this, masterGain);
          }
          return origConnect.apply(this, arguments);
        };
      }
      return ctx;
    }
    PatchedAudioContext.prototype = NativeAC.prototype;
    window.AudioContext = PatchedAudioContext;
    if (window.webkitAudioContext) window.webkitAudioContext = PatchedAudioContext;
  })();
</script>
</head>
<body class="shader-${this.shader}">
<canvas id="outputCanvas" width="640" height="480" tabindex="-1"></canvas>
<canvas id="pauseFreezeCanvas" width="640" height="480"></canvas>
<script type="module">
  const playJsUrl = ${JSON.stringify(playJsAbsUrl)};
  const playBaseDir = ${JSON.stringify(playBaseDir)};
  let activeKeyMap = ${keyMapJson};
  let PlayModule = null;
  let vmInitialized = false;
  let vmPaused = false;
  let destroyed = false;
  let fpsTimer = null;
  let nextReqId = 1;
  const pendingReads = new Map();
  const pausedReadQueue = [];
  const canvas = document.getElementById("outputCanvas");
  const freezeCanvas = document.getElementById("pauseFreezeCanvas");

  function resumeAudioContexts() {
    if (vmPaused || destroyed) return;
    for (const ctx of window.__bgnAudioContexts || []) {
      if (ctx.state === "suspended") ctx.resume().catch(() => {});
    }
  }
  window.addEventListener("pointerdown", resumeAudioContexts, { passive: true });
  window.addEventListener("keydown", resumeAudioContexts, { passive: true });

  window.__bgnTeardown = function () {
    if (destroyed) return;
    destroyed = true;
    vmPaused = true;
    if (fpsTimer !== null) {
      clearInterval(fpsTimer);
      fpsTimer = null;
    }
    pausedReadQueue.length = 0;
    pendingReads.clear();
    for (const w of window.__bgnWorkers || []) {
      try { w.terminate(); } catch (_) {}
    }
    window.__bgnWorkers = [];
    for (const ctx of window.__bgnAudioContexts || []) {
      try {
        if (ctx.state !== "closed") ctx.close().catch(() => {});
      } catch (_) {}
    }
    window.__bgnAudioContexts = [];
    window.__bgnMasterGains = [];
    try {
      const gl = canvas && canvas.getContext("webgl2");
      const loseExt = gl && gl.getExtension("WEBGL_lose_context");
      if (loseExt) loseExt.loseContext();
    } catch (_) {}
  };
  window.addEventListener("pagehide", window.__bgnTeardown);

  class SharedRangeDiscDevice {
    constructor(mod) {
      this.module = mod;
      this.doneFlag = false;
      this.fileSize = 0;
      this.blockSize = ${this.blockBytes};
      this.slotCount = ${slotCount};
      this.sabDir = null;
      this.sabData = null;
    }

    configure(cfg) {
      this.fileSize = Number(cfg.totalBytes) || 0;
      this.blockSize = Number(cfg.blockSizeBytes) || 262144;
      this.slotCount = Number(cfg.slotCount) || 128;
      if (cfg.sab && typeof SharedArrayBuffer !== "undefined" && cfg.sab instanceof SharedArrayBuffer) {
        this.sabDir = new Int32Array(cfg.sab, 0, this.slotCount * 4);
        this.sabData = new Uint8Array(cfg.sab, cfg.headerByteLen, this.slotCount * this.blockSize);
      }
    }

    tryReadFromSharedCache(dstPtr, offset, size) {
      if (!this.sabDir || !this.sabData || size <= 0) return false;
      const endOffset = Math.min(this.fileSize, offset + size);
      const actualLen = endOffset - offset;
      if (actualLen <= 0) return true;

      const firstBlock = Math.floor(offset / this.blockSize);
      const lastBlock = Math.floor((endOffset - 1) / this.blockSize);
      const matchedSlots = [];

      for (let b = firstBlock; b <= lastBlock; b++) {
        let foundSlot = -1;
        for (let s = 0; s < this.slotCount; s++) {
          const base = s * 4;
          if (Atomics.load(this.sabDir, base + 3) === 2 && Atomics.load(this.sabDir, base) === b) {
            foundSlot = s;
            break;
          }
        }
        if (foundSlot === -1) return false;
        matchedSlots.push({ b, s: foundSlot });
      }

      let writePtr = dstPtr >>> 0;
      for (let i = 0; i < matchedSlots.length; i++) {
        const { b, s } = matchedSlots[i];
        const blockStart = b * this.blockSize;
        const sliceStart = Math.max(0, offset - blockStart);
        const sliceEnd = Math.min(this.blockSize, endOffset - blockStart);
        const copyLen = sliceEnd - sliceStart;
        const arenaStart = s * this.blockSize + sliceStart;
        this.module.HEAPU8.set(this.sabData.subarray(arenaStart, arenaStart + copyLen), writePtr);
        writePtr += copyLen;
      }

      parent.postMessage({ type: "PS2_SAB_FAST_HIT", lastBlock }, "*");
      return true;
    }

    read(dstPtr, offset, size) {
      if (destroyed) {
        this.doneFlag = false;
        return;
      }
      if (size <= 0 || offset >= this.fileSize) {
        this.doneFlag = true;
        return;
      }
      if (vmPaused) {
        this.doneFlag = false;
        pausedReadQueue.push({ dstPtr, offset, size });
        return;
      }
      if (this.tryReadFromSharedCache(dstPtr, offset, size)) {
        this.doneFlag = true;
        return;
      }
      this.doneFlag = false;
      const reqId = nextReqId++;
      pendingReads.set(reqId, (u8) => {
        if (u8 && u8.byteLength > 0 && !destroyed) {
          this.module.HEAPU8.set(u8, dstPtr >>> 0);
        }
        this.doneFlag = true;
      });
      parent.postMessage({ type: "PS2_NEED_RANGE", reqId, offset, size }, "*");
    }

    getFileSize() {
      return this.fileSize;
    }

    isDone() {
      return !vmPaused && !destroyed && this.doneFlag;
    }
  }

  function dispatchPlayKeyCode(playCode, pressed) {
    if (!canvas || !playCode || destroyed) return;
    if (vmPaused && pressed) return;
    if (pressed) resumeAudioContexts();
    const ev = new KeyboardEvent(pressed ? "keydown" : "keyup", {
      code: playCode,
      key: playCode,
      bubbles: true,
      cancelable: true,
    });
    Object.defineProperty(ev, "__bgnSynthetic", { value: true });
    canvas.dispatchEvent(ev);
  }

  // Remap direct user keyboard presses inside the iframe according to active ControllerBindingProfile
  window.addEventListener("keydown", (ev) => {
    if (ev.__bgnSynthetic) return;
    const mapped = activeKeyMap[ev.code];
    if (mapped && mapped !== ev.code) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      if (!ev.repeat) dispatchPlayKeyCode(mapped, true);
    }
  }, true);

  window.addEventListener("keyup", (ev) => {
    if (ev.__bgnSynthetic) return;
    const mapped = activeKeyMap[ev.code];
    if (mapped && mapped !== ev.code) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      dispatchPlayKeyCode(mapped, false);
    }
  }, true);

  function collectVfsSaveFiles(FS, rootDir, outObj) {
    try {
      if (!FS.analyzePath(rootDir).exists) return;
      const names = FS.readdir(rootDir).filter((n) => n !== "." && n !== "..");
      for (const name of names) {
        const full = rootDir === "/" ? "/" + name : rootDir + "/" + name;
        const st = FS.stat(full);
        if (FS.isDir(st.mode)) {
          collectVfsSaveFiles(FS, full, outObj);
        } else if (FS.isFile(st.mode) && st.size > 0 && st.size <= 4 * 1024 * 1024 && !full.endsWith(".elf")) {
          const data = FS.readFile(full);
          let bin = "";
          const chunk = 0x8000;
          for (let i = 0; i < data.byteLength; i += chunk) {
            bin += String.fromCharCode.apply(null, data.subarray(i, i + chunk));
          }
          outObj[full] = btoa(bin);
        }
      }
    } catch (_) {}
  }

  function restoreVfsSaveFiles(FS, mapObj) {
    if (!mapObj || typeof mapObj !== "object") return;
    for (const [fullPath, b64] of Object.entries(mapObj)) {
      if (typeof b64 !== "string") continue;
      try {
        const parts = fullPath.split("/").filter(Boolean);
        let cur = "";
        for (let i = 0; i < parts.length - 1; i++) {
          cur += "/" + parts[i];
          if (!FS.analyzePath(cur).exists) FS.mkdir(cur);
        }
        const raw = atob(b64);
        const u8 = new Uint8Array(raw.length);
        for (let i = 0; i < raw.length; i++) u8[i] = raw.charCodeAt(i);
        FS.writeFile(fullPath, u8);
      } catch (_) {}
    }
  }

  window.addEventListener("message", (event) => {
    const cmd = event.data;
    if (!cmd || !cmd.action) return;

    if (cmd.action === "RANGE_RESULT") {
      const cb = pendingReads.get(cmd.reqId);
      if (cb) {
        pendingReads.delete(cmd.reqId);
        const u8 = cmd.bytes instanceof Uint8Array ? cmd.bytes : new Uint8Array(cmd.bytes || 0);
        cb(u8);
      }
      return;
    }

    if (cmd.action === "SHADER") {
      document.body.className = "shader-" + cmd.shader;
      return;
    }

    if (cmd.action === "SET_KEYMAP" && cmd.keyMap) {
      activeKeyMap = cmd.keyMap;
      return;
    }

    if (cmd.action === "SET_VOLUME") {
      const vol = Math.max(0, Math.min(1, Number(cmd.value) || 0));
      window.__bgnTargetVolume = vol;
      for (const g of window.__bgnMasterGains || []) {
        g.gain.value = vol;
      }
      return;
    }

    if (cmd.action === "DESTROY") {
      window.__bgnTeardown();
      return;
    }

    if (cmd.action === "PAUSE") {
      vmPaused = true;
      if (freezeCanvas && canvas) {
        try {
          freezeCanvas.width = canvas.width || 640;
          freezeCanvas.height = canvas.height || 480;
          const fCtx = freezeCanvas.getContext("2d");
          if (fCtx) fCtx.drawImage(canvas, 0, 0, freezeCanvas.width, freezeCanvas.height);
          freezeCanvas.style.display = "block";
        } catch (_) {}
      }
      for (const ctx of window.__bgnAudioContexts || []) {
        if (ctx.state === "running") ctx.suspend().catch(() => {});
      }
      if (PlayModule && PlayModule.clearStats) PlayModule.clearStats();
      parent.postMessage({ type: "PS2_FPS", fps: 0 }, "*");
      return;
    }

    if (cmd.action === "RESUME") {
      vmPaused = false;
      if (freezeCanvas) freezeCanvas.style.display = "none";
      if (PlayModule && PlayModule.clearStats) PlayModule.clearStats();
      resumeAudioContexts();
      if (PlayModule && PlayModule.discImageDevice && pausedReadQueue.length > 0) {
        const queued = pausedReadQueue.splice(0, pausedReadQueue.length);
        for (const q of queued) {
          PlayModule.discImageDevice.read(q.dstPtr, q.offset, q.size);
        }
      }
      return;
    }

    if (cmd.action === "INPUT" && cmd.code) {
      dispatchPlayKeyCode(cmd.code, Boolean(cmd.pressed));
      return;
    }

    if (cmd.action === "BOOT_DISC" && PlayModule && vmInitialized) {
      PlayModule.discImageDevice.configure(cmd);
      PlayModule.bootDiscImage(cmd.virtualName || "disc.iso");
      parent.postMessage({ type: "PS2_BOOTED" }, "*");
      return;
    }

    if (cmd.action === "BOOT_ELF" && PlayModule && vmInitialized && cmd.bytes) {
      const elfData = cmd.bytes instanceof Uint8Array ? cmd.bytes : new Uint8Array(cmd.bytes);
      const elfPath = "/work/boot.elf";
      try { PlayModule.FS.unlink(elfPath); } catch (_) {}
      PlayModule.FS.writeFile(elfPath, elfData);
      PlayModule.bootElf(elfPath);
      parent.postMessage({ type: "PS2_BOOTED" }, "*");
      return;
    }

    if (cmd.action === "EXPORT_SRAM") {
      if (PlayModule && PlayModule.FS) {
        const files = {};
        collectVfsSaveFiles(PlayModule.FS, "/work", files);
        collectVfsSaveFiles(PlayModule.FS, "/home", files);
        const jsonBytes = new TextEncoder().encode(JSON.stringify({ v: 1, engine: "playjs-wasm", files }));
        parent.postMessage({ type: "PS2_SRAM_EXPORTED", bytes: jsonBytes }, "*");
      } else {
        parent.postMessage({ type: "PS2_SRAM_EXPORTED", bytes: null }, "*");
      }
      return;
    }

    if (cmd.action === "IMPORT_SRAM" && PlayModule && PlayModule.FS && cmd.bytes) {
      try {
        const u8 = cmd.bytes instanceof Uint8Array ? cmd.bytes : new Uint8Array(cmd.bytes);
        const parsed = JSON.parse(new TextDecoder().decode(u8));
        if (parsed && parsed.files) {
          restoreVfsSaveFiles(PlayModule.FS, parsed.files);
        }
      } catch (_) {}
      return;
    }

    if (cmd.action === "CAPTURE_SHOT") {
      let shot = null;
      try {
        shot = canvas.toDataURL("image/jpeg", 0.65);
      } catch (_) {}
      parent.postMessage({ type: "PS2_SCREENSHOT", screenshot: shot }, "*");
    }
  });

  (async () => {
    try {
      const mod = await import(playJsUrl);
      const PlayFactory = mod.default || mod;
      PlayModule = await PlayFactory({
        locateFile: (p) => playBaseDir + "/" + p,
        mainScriptUrlOrBlob: playJsUrl,
      });
      try { PlayModule.FS.mkdir("/work"); } catch (_) {}
      PlayModule.discImageDevice = new SharedRangeDiscDevice(PlayModule);
      PlayModule.ccall("initVm", "", [], []);
      vmInitialized = true;

      fpsTimer = setInterval(() => {
        if (destroyed) return;
        if (PlayModule && PlayModule.getFrames && PlayModule.clearStats) {
          if (vmPaused) {
            PlayModule.clearStats();
            parent.postMessage({ type: "PS2_FPS", fps: 0 }, "*");
          } else {
            const f = PlayModule.getFrames();
            PlayModule.clearStats();
            parent.postMessage({ type: "PS2_FPS", fps: f }, "*");
          }
        }
      }, 1000);

      parent.postMessage({ type: "PS2_WASM_READY" }, "*");
    } catch (err) {
      parent.postMessage({
        type: "PS2_WASM_ERROR",
        message: err && err.message ? err.message : String(err),
      }, "*");
    }
  })();
</script>
</body>
</html>`;

    // Start Block 0 + On-Demand HTTP 206 Range Worker (or zero-copy local Blob slicer)
    if (streamUrl.startsWith("blob:")) {
      try {
        const t0 = performance.now();
        const blob = await fetch(streamUrl).then((r) => r.blob());
        this.localBlobSource = blob;
        this.remoteTotalBytes = blob.size;
        this.streamingPingMs = Math.max(1, Math.round(performance.now() - t0));
        const p0 = await this.fetchBlockIntoCache(0);
        await this.onBlockZeroInspected(
          p0,
          options.customFileName || options.entry.rawFileName,
          options
        );
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : "Falha ao abrir imagem local PS2.";
        this.statusText = msg;
        options.onError?.(msg);
      }
    } else {
      this.spawnHttpRangeWorker(streamUrl, options);
    }

    this.startGsTelemetryPresenter(options.entry.title, options.entry.serialCode);
  }

  private spawnHttpRangeWorker(
    streamUrl: string,
    options: EmulatorMountOptions
  ): void {
    const workerSource = `
      let targetUrl = "";
      let blockSize = ${this.blockBytes};

      self.onmessage = async (ev) => {
        const msg = ev.data;
        if (msg.type === "INIT") {
          targetUrl = msg.url;
          blockSize = msg.blockSize;
          await fetchBlockRange(0);
        } else if (msg.type === "FETCH_BLOCK") {
          await fetchBlockRange(msg.blockIndex);
        }
      };

      async function fetchBlockRange(blockIndex) {
        const start = blockIndex * blockSize;
        const end = start + blockSize - 1;
        const t0 = performance.now();
        try {
          const res = await fetch(targetUrl, {
            method: "GET",
            headers: { Range: "bytes=" + start + "-" + end }
          });
          const pingMs = Math.max(1, Math.round(performance.now() - t0));

          if (res.status !== 206 && res.status !== 200) {
            let detail = "HTTP " + res.status;
            try {
              const j = await res.json();
              if (j && j.error) detail = j.error;
            } catch (_) {}
            self.postMessage({ type: "STREAM_ERROR", blockIndex, message: detail });
            return;
          }

          let totalSize = 0;
          const cr = res.headers.get("Content-Range");
          if (cr) {
            const slash = cr.lastIndexOf("/");
            if (slash !== -1) totalSize = Number(cr.slice(slash + 1)) || 0;
          } else {
            totalSize = Number(res.headers.get("Content-Length")) || 0;
          }

          const ab = await res.arrayBuffer();
          const slice = new Uint8Array(ab.slice(0, blockSize));
          self.postMessage(
            {
              type: "BLOCK_READY",
              blockIndex,
              pingMs,
              totalSize,
              status: res.status,
              payload: slice
            },
            [slice.buffer]
          );
        } catch (err) {
          self.postMessage({
            type: "STREAM_ERROR",
            blockIndex,
            message: err && err.message ? err.message : String(err)
          });
        }
      }
    `;

    const blob = new Blob([workerSource], { type: "application/javascript" });
    this.workerBlobUrl = URL.createObjectURL(blob);
    this.worker = new Worker(this.workerBlobUrl);

    let blockZeroHandled = false;

    this.worker.onmessage = (ev: MessageEvent) => {
      const data = ev.data as {
        type: string;
        blockIndex?: number;
        pingMs?: number;
        totalSize?: number;
        payload?: Uint8Array;
        message?: string;
      };

      if (
        data.type === "BLOCK_READY" &&
        data.payload &&
        typeof data.blockIndex === "number"
      ) {
        this.streamingPingMs = data.pingMs ?? 1;
        if (data.totalSize && data.totalSize > 0) {
          this.remoteTotalBytes = data.totalSize;
        }
        this.streamedBytesTotal += data.payload.byteLength;
        this.blockCache?.storeBlock(data.blockIndex, data.payload);

        const waiters = this.pendingBlockWaiters.get(data.blockIndex);
        if (waiters) {
          this.pendingBlockWaiters.delete(data.blockIndex);
          for (const w of waiters) w.resolve(data.payload);
        }

        if (data.blockIndex === 0 && !blockZeroHandled) {
          blockZeroHandled = true;
          void this.onBlockZeroInspected(data.payload, streamUrl, options);
        }
      } else if (data.type === "STREAM_ERROR") {
        const errText = data.message ?? "Erro no stream HTTP 206 PS2";
        if (typeof data.blockIndex === "number") {
          const waiters = this.pendingBlockWaiters.get(data.blockIndex);
          if (waiters) {
            this.pendingBlockWaiters.delete(data.blockIndex);
            for (const w of waiters) w.reject(new Error(errText));
          }
        }
        if (!blockZeroHandled) {
          this.statusText = errText;
          options.onError?.(errText);
        }
      }
    };

    this.worker.postMessage({
      type: "INIT",
      url: streamUrl,
      blockSize: this.blockBytes,
    });
  }

  private async onBlockZeroInspected(
    p0: Uint8Array,
    urlOrNameHint: string,
    options: EmulatorMountOptions
  ): Promise<void> {
    this.detectedPayloadKind = classifyPs2BlockZero(p0, urlOrNameHint);

    if (this.detectedPayloadKind === "zip") {
      this.archiveNeedsExtraction = true;
      this.statusText =
        "Container ZIP64 detectado via Range 206 — extraia para ISO/BIN para boot direto no Play!.js WASM.";
      this.syncOverlayVisibility();
      if (this.remoteTotalBytes > this.blockBytes) {
        const tailBlock = Math.floor(
          (this.remoteTotalBytes - 1) / this.blockBytes
        );
        this.requestSectorBlock(tailBlock);
      }
    } else {
      this.archiveNeedsExtraction = false;
      const isoMeta = parseIso9660VolumeFromBlockZero(p0);
      if (isoMeta.isValidIso9660) {
        this.isoVolumeId = isoMeta.volumeIdentifier || "PS2_OPTICAL_MEDIA";
        this.bootElf = isoMeta.bootElfHint || options.entry.serialCode;
        this.statusText = `Play!.js WASM Ativo [${this.isoVolumeId}] • Boot ${this.bootElf ?? "CDROM0"} • HTTP 206 SAB`;
      } else if (this.detectedPayloadKind === "elf") {
        this.statusText = `Play!.js WASM • Executável PS2 ELF (${(this.remoteTotalBytes / 1024).toFixed(0)} KB)`;
      } else {
        this.statusText = `Play!.js WASM • ${this.detectedPayloadKind.toUpperCase()} conectado via SharedArrayBuffer`;
      }

      // Prefetch root directory & SYSTEM.CNF sectors (blocks 1..6)
      for (let b = 1; b <= 6; b++) {
        if (b * this.blockBytes < this.remoteTotalBytes) {
          this.requestSectorBlock(b);
        }
      }

      await this.tryBootMountedMedia(urlOrNameHint);
    }

    if (!this.running && !this.paused) {
      this.running = true;
      options.onReady?.();
    }
  }

  private async tryBootMountedMedia(urlOrNameHint: string): Promise<void> {
    if (
      !this.wasmCoreReady ||
      this.wasmBooted ||
      this.archiveNeedsExtraction ||
      this.remoteTotalBytes <= 0 ||
      !this.blockCache
    ) {
      return;
    }

    if (this.detectedPayloadKind === "elf") {
      const elfBytes = await this.readByteRange(0, this.remoteTotalBytes);
      const copy = new Uint8Array(elfBytes.byteLength);
      copy.set(elfBytes);
      this.iframe?.contentWindow?.postMessage(
        { action: "BOOT_ELF", bytes: copy },
        "*",
        [copy.buffer]
      );
      this.wasmBooted = true;
      return;
    }

    const ext =
      this.detectedPayloadKind === "chd"
        ? "chd"
        : this.detectedPayloadKind === "cso"
          ? "cso"
          : this.detectedPayloadKind === "isz"
            ? "isz"
            : this.detectedPayloadKind === "bin"
              ? "bin"
              : urlOrNameHint.toLowerCase().endsWith(".bin")
                ? "bin"
                : "iso";

    this.postToFrame({
      action: "BOOT_DISC",
      virtualName: `disc.${ext}`,
      totalBytes: this.remoteTotalBytes,
      blockSizeBytes: this.blockCache.blockSizeBytes,
      slotCount: this.blockCache.slotCount,
      headerByteLen: this.blockCache.headerByteLen,
      sab: this.blockCache.isSharedMemory ? this.blockCache.buffer : null,
    });
    this.wasmBooted = true;
  }

  private async fetchBlockIntoCache(blockIndex: number): Promise<Uint8Array> {
    if (!this.blockCache) return new Uint8Array(0);

    const existing = this.blockCache.readBlock(blockIndex);
    if (existing) {
      return existing;
    }

    if (this.localBlobSource) {
      const start = blockIndex * this.blockBytes;
      const end = Math.min(this.remoteTotalBytes, start + this.blockBytes);
      if (start >= this.remoteTotalBytes) return new Uint8Array(0);
      const ab = await this.localBlobSource.slice(start, end).arrayBuffer();
      const u8 = new Uint8Array(ab);
      this.streamedBytesTotal += u8.byteLength;
      this.blockCache.storeBlock(blockIndex, u8);
      return u8;
    }

    if (!this.worker) return new Uint8Array(0);

    let waiters = this.pendingBlockWaiters.get(blockIndex);
    const isFirstWaiter = !waiters;
    if (!waiters) {
      waiters = [];
      this.pendingBlockWaiters.set(blockIndex, waiters);
    }

    const promise = new Promise<Uint8Array>((resolve, reject) => {
      waiters!.push({ resolve, reject });
    });

    if (isFirstWaiter) {
      this.worker.postMessage({ type: "FETCH_BLOCK", blockIndex });
    }

    return promise;
  }

  private prefetchAhead(baseBlockIndex: number): void {
    if (this.remoteTotalBytes <= 0) return;
    const maxBlock = Math.floor((this.remoteTotalBytes - 1) / this.blockBytes);
    for (let step = 1; step <= 2; step++) {
      const target = baseBlockIndex + step;
      if (target <= maxBlock && this.blockCache?.findSlotForBlock(target) === -1) {
        void this.fetchBlockIntoCache(target).catch(() => {});
      }
    }
  }

  public async readByteRange(offset: number, size: number): Promise<Uint8Array> {
    if (size <= 0 || this.remoteTotalBytes <= 0 || offset >= this.remoteTotalBytes) {
      return new Uint8Array(0);
    }

    const endExclusive = Math.min(this.remoteTotalBytes, offset + size);
    const actualLen = endExclusive - offset;
    const out = new Uint8Array(actualLen);

    const firstBlock = Math.floor(offset / this.blockBytes);
    const lastBlock = Math.floor((endExclusive - 1) / this.blockBytes);

    let writeCursor = 0;
    for (let b = firstBlock; b <= lastBlock; b++) {
      const blockData = await this.fetchBlockIntoCache(b);
      if (blockData.byteLength === 0) break;

      const blockStart = b * this.blockBytes;
      const sliceStart = Math.max(0, offset - blockStart);
      const sliceEnd = Math.min(blockData.byteLength, endExclusive - blockStart);
      if (sliceEnd > sliceStart) {
        const sub = blockData.subarray(sliceStart, sliceEnd);
        out.set(sub, writeCursor);
        writeCursor += sub.byteLength;
      }
    }

    this.prefetchAhead(lastBlock);
    return writeCursor === actualLen ? out : out.subarray(0, writeCursor);
  }

  private syncOverlayVisibility(): void {
    if (!this.overlayCanvas) return;
    const visible = this.archiveNeedsExtraction || this.showTelemetryDrawer;
    this.overlayCanvas.style.display = visible ? "block" : "none";
  }

  private postToFrame(payload: Record<string, unknown>): void {
    this.iframe?.contentWindow?.postMessage(payload, "*");
  }

  /**
   * Updates the corner SAB telemetry pill and renders the SharedArrayBuffer 128-slot matrix
   * whenever inspected by the user or when an unextracted local ZIP64 archive is detected.
   */
  private startGsTelemetryPresenter(title: string, serial: string | null): void {
    let tick = 0;
    const render = () => {
      const stats = this.blockCache?.getStats();
      if (this.badgeEl) {
        const streamedMb = (this.streamedBytesTotal / 1024 ** 2).toFixed(1);
        const fpsLabel = !this.wasmBooted
          ? "BOOT"
          : this.paused
            ? "PAUSADO"
            : `${this.liveGsFps} FPS`;
        this.badgeEl.textContent = `Play!.js WASM (${fpsLabel}) • SAB ${stats?.occupiedSlots ?? 0}/${stats?.totalSlots ?? 128} • ${streamedMb} MB`;
      }

      if (
        this.overlayCanvas &&
        (this.archiveNeedsExtraction || this.showTelemetryDrawer)
      ) {
        const ctx = this.overlayCanvas.getContext("2d");
        if (ctx) {
          const w = this.overlayCanvas.width;
          const h = this.overlayCanvas.height;
          if (this.running) {
            tick += this.fastForward ? 3 : 1;
          }

          const grad = ctx.createLinearGradient(0, 0, w, h);
          grad.addColorStop(0, "rgba(2, 6, 23, 0.94)");
          grad.addColorStop(0.55, "rgba(10, 25, 56, 0.94)");
          grad.addColorStop(1, "rgba(3, 7, 18, 0.96)");
          ctx.fillStyle = grad;
          ctx.fillRect(0, 0, w, h);

          const slots = stats?.slotStates ?? [];
          const cols = 16;
          const rows = Math.ceil(Math.min(slots.length, 128) / cols);
          const padX = w * 0.07;
          const gridTop = h * 0.44;
          const cellW = (w - padX * 2) / cols;
          const cellH = (h * 0.34) / Math.max(rows, 1);

          for (let i = 0; i < Math.min(slots.length, 128); i++) {
            const c = i % cols;
            const r = Math.floor(i / cols);
            const x = padX + c * cellW;
            const y = gridTop + r * cellH;
            const occupied = (slots[i] ?? -1) >= 0;

            ctx.fillStyle = occupied
              ? `rgba(59, 130, 246, ${0.55 + 0.25 * Math.sin(tick * 0.06 + i)})`
              : "rgba(30, 41, 59, 0.45)";
            ctx.fillRect(x + 2, y + 2, cellW - 4, cellH - 4);
          }

          ctx.fillStyle = "#60a5fa";
          ctx.font = `bold ${Math.round(w * 0.022)}px ui-monospace, SFMono-Regular, Menlo, monospace`;
          ctx.fillText(
            "PLAY!.JS WEBASSEMBLY CORE • HTTP 206 SHAREDARRAYBUFFER VFS",
            padX,
            h * 0.11
          );

          ctx.fillStyle = "#f8fafc";
          ctx.font = `bold ${Math.round(w * 0.035)}px system-ui, -apple-system, sans-serif`;
          ctx.fillText(title.slice(0, 42), padX, h * 0.19);

          ctx.fillStyle = "#94a3b8";
          ctx.font = `${Math.round(w * 0.021)}px ui-monospace, monospace`;
          const sabBadge = this.blockCache?.isSharedMemory
            ? "SharedArrayBuffer ATIVO"
            : "ArrayBuffer Fallback";
          const gpuBadge = this.hardware?.ps2Preset.renderer ?? "WebGL2";
          ctx.fillText(
            `Serial: ${serial ?? "AUTO"}  |  GPU: ${gpuBadge}  |  Memória: ${sabBadge}  |  Ping: ${this.streamingPingMs}ms`,
            padX,
            h * 0.255
          );

          const totalGb = (this.remoteTotalBytes / 1024 ** 3).toFixed(2);
          const streamedMb = (this.streamedBytesTotal / 1024 ** 2).toFixed(2);
          const cacheMb = ((stats?.residentBytes ?? 0) / 1024 ** 2).toFixed(2);
          ctx.fillStyle = "#38bdf8";
          ctx.fillText(
            `Disco Remoto: ${totalGb} GB  |  Trafegado: ${streamedMb} MB  |  Cache SAB LRU: ${cacheMb} MB (${stats?.occupiedSlots ?? 0}/${stats?.totalSlots ?? 128} blocos)`,
            padX,
            h * 0.315
          );

          ctx.fillStyle = this.archiveNeedsExtraction ? "#fbbf24" : "#34d399";
          ctx.fillText(this.statusText.slice(0, 84), padX, h * 0.375);

          const activeList =
            Array.from(this.activeInputs).join(" + ") ||
            "PAD1 DualShock 2 / Guitar Hero 5-Fret pronto";
          ctx.fillStyle = "rgba(15, 23, 42, 0.85)";
          ctx.fillRect(padX, h * 0.83, w - padX * 2, h * 0.1);
          ctx.strokeStyle = "rgba(59, 130, 246, 0.45)";
          ctx.strokeRect(padX, h * 0.83, w - padX * 2, h * 0.1);

          ctx.fillStyle = "#e2e8f0";
          ctx.font = `${Math.round(w * 0.02)}px ui-monospace, monospace`;
          ctx.fillText(`PAD1 IO > ${activeList}`, padX + 14, h * 0.892);
        }
      }

      this.rafId = window.requestAnimationFrame(render);
    };

    this.rafId = window.requestAnimationFrame(render);
  }

  public requestSectorBlock(blockIndex: number): void {
    void this.fetchBlockIntoCache(blockIndex).catch(() => {});
  }

  public pause(): void {
    this.paused = true;
    this.running = false;
    this.liveGsFps = 0;
    this.postToFrame({ action: "PAUSE" });
  }

  public resume(): void {
    this.paused = false;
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
    this.fastForward = enabled;
  }

  public setShader(shader: VideoShaderPreset): void {
    this.shader = shader;
    this.postToFrame({ action: "SHADER", shader });
  }

  public setControllerProfile(profile: ControllerBindingProfile): void {
    this.postToFrame({
      action: "SET_KEYMAP",
      keyMap: buildUserKeyToPlayJsCodeMap(profile),
    });
  }

  private captureIframeScreenshot(): Promise<string | null> {
    if (!this.iframe) return Promise.resolve(null);
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(null), 1000);
      this.pendingShotResolvers.push((shot) => {
        clearTimeout(timer);
        resolve(shot);
      });
      this.postToFrame({ action: "CAPTURE_SHOT" });
    });
  }

  public async exportSaveState(): Promise<{
    bytes: Uint8Array;
    screenshotDataUrl: string | null;
  } | null> {
    const vfsBytes = await this.exportSram();
    const encoder = new TextEncoder();
    const header = encoder.encode(
      `${JSON.stringify({
        engine: "ps2-wasm",
        core: "playjs-wasm",
        isoVolumeId: this.isoVolumeId,
        bootElf: this.bootElf,
        streamedBytesTotal: this.streamedBytesTotal,
        savedAt: new Date().toISOString(),
      })}\n`
    );
    const payload = vfsBytes ?? this.virtualStateSnapshot;
    const out = new Uint8Array(header.byteLength + payload.byteLength);
    out.set(header, 0);
    out.set(payload, header.byteLength);
    const shot = await this.captureIframeScreenshot();
    return { bytes: out, screenshotDataUrl: shot };
  }

  public async importSaveState(bytes: Uint8Array): Promise<boolean> {
    if (bytes.byteLength === 0) return false;
    const nlIdx = bytes.indexOf(0x0a);
    if (nlIdx !== -1 && nlIdx + 1 < bytes.byteLength) {
      await this.importSram(bytes.subarray(nlIdx + 1));
    }
    this.statusText = `Estado PS2 restaurado (${(bytes.byteLength / 1024).toFixed(1)} KB)`;
    return true;
  }

  public exportSram(): Promise<Uint8Array | null> {
    if (!this.iframe) {
      const mcHeader = new TextEncoder().encode(
        "Sony PS2 Memory Card Format 1.2.0.0\0"
      );
      const card = new Uint8Array(128 * 1024);
      card.set(mcHeader, 0);
      return Promise.resolve(card);
    }

    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(null), 2000);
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
    return true;
  }

  public sendVirtualInput(controlId: string, pressed: boolean): void {
    const key = controlId.toLowerCase();
    const label = controlId.toUpperCase();
    if (pressed) {
      this.activeInputs.add(label);
    } else {
      this.activeInputs.delete(label);
    }

    const playCode = VIRTUAL_CONTROL_TO_PLAYJS_CODE[key];
    if (playCode) {
      this.postToFrame({ action: "INPUT", code: playCode, pressed });
    }
  }

  public getTelemetry(): EmulatorTelemetrySnapshot {
    const stats = this.blockCache?.getStats();
    return {
      engineKind: "ps2-wasm",
      coreName: this.coreName,
      running: this.running,
      fps: this.running
        ? this.wasmBooted && this.liveGsFps > 0
          ? this.liveGsFps
          : this.fastForward
            ? 120
            : 60
        : 0,
      streamingPingMs: this.streamingPingMs,
      streamedBytesTotal: this.streamedBytesTotal,
      remoteTotalBytes: this.remoteTotalBytes,
      cacheHitRatio: stats?.hitRate ?? 1,
      residentCacheBytes: stats?.residentBytes ?? 0,
      activeDiscIndex: this.activeDiscIndex,
      statusText: this.statusText,
      archiveNeedsExtraction: this.archiveNeedsExtraction,
      isoVolumeId: this.isoVolumeId,
      bootElf: this.bootElf,
    };
  }

  public async destroy(): Promise<void> {
    this.running = false;
    this.paused = false;
    this.wasmCoreReady = false;
    this.wasmBooted = false;
    this.liveGsFps = 0;
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.messageHandler) {
      window.removeEventListener("message", this.messageHandler);
      this.messageHandler = null;
    }
    for (const resolveSram of this.pendingSramResolvers.splice(0)) {
      resolveSram(null);
    }
    for (const resolveShot of this.pendingShotResolvers.splice(0)) {
      resolveShot(null);
    }
    for (const waiters of this.pendingBlockWaiters.values()) {
      for (const w of waiters) {
        w.reject(new Error("PS2WasmAdapter destroyed"));
      }
    }
    this.pendingBlockWaiters.clear();
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    if (this.workerBlobUrl) {
      URL.revokeObjectURL(this.workerBlobUrl);
      this.workerBlobUrl = null;
    }
    if (this.iframe) {
      try {
        const win = this.iframe.contentWindow as
          | (Window & { __bgnTeardown?: () => void })
          | null;
        win?.__bgnTeardown?.();
      } catch {
        // Cross-context fallback
      }
      this.iframe.srcdoc = "";
      this.iframe.remove();
      this.iframe = null;
    }
    this.activeInputs.clear();
    this.localBlobSource = null;
    this.overlayCanvas = null;
    this.badgeEl = null;
    this.blockCache = null;
  }
}
