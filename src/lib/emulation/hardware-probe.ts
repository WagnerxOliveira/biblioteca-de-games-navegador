import type { HardwareCapabilities } from "@/types/library";

interface NavigatorWithExtras extends Navigator {
  deviceMemory?: number;
  gpu?: {
    requestAdapter: () => Promise<{
      info?: { vendor?: string; architecture?: string; description?: string; device?: string };
    } | null>;
  };
}

/**
 * Performs browser hardware & Cross-Origin Isolation pre-flight telemetry
 * to determine SharedArrayBuffer availability, WebGPU/WebGL2 acceleration,
 * and optimal PlayStation 2 WASM presets.
 */
export async function probeHardwareCapabilities(): Promise<HardwareCapabilities> {
  if (typeof window === "undefined") {
    return {
      crossOriginIsolated: false,
      sharedArrayBuffer: false,
      webgpuAvailable: false,
      webgpuAdapterName: null,
      webgl2Available: false,
      webglRenderer: null,
      deviceMemoryGb: null,
      hardwareConcurrency: 4,
      isMobileOrTablet: false,
      ps2Tier: "unsupported",
      ps2Preset: {
        renderer: "Software-Fallback",
        upscaleMultiplier: 1,
        mtvu: false,
        blockSizeBytes: 262144,
        cacheBlocksCount: 64,
        warningMessage: "Ambiente SSR sem acesso a WebGPU/WebGL2.",
      },
    };
  }

  const nav = window.navigator as NavigatorWithExtras;
  const crossOriginIsolated = Boolean(window.crossOriginIsolated);
  const sharedArrayBuffer = typeof SharedArrayBuffer !== "undefined" && crossOriginIsolated;
  const deviceMemoryGb = typeof nav.deviceMemory === "number" ? nav.deviceMemory : null;
  const hardwareConcurrency = nav.hardwareConcurrency || 4;

  const ua = nav.userAgent || "";
  const isMobileOrTablet =
    /Android|iPhone|iPad|iPod|Mobile/i.test(ua) ||
    (nav.maxTouchPoints > 1 && window.innerWidth < 1024);

  // Probe WebGPU
  let webgpuAvailable = false;
  let webgpuAdapterName: string | null = null;
  if (nav.gpu && typeof nav.gpu.requestAdapter === "function") {
    try {
      const adapter = await nav.gpu.requestAdapter();
      if (adapter) {
        webgpuAvailable = true;
        const info = adapter.info;
        webgpuAdapterName =
          info?.description ||
          [info?.vendor, info?.architecture, info?.device].filter(Boolean).join(" ") ||
          "WebGPU Hardware Adapter";
      }
    } catch {
      webgpuAvailable = false;
    }
  }

  // Probe WebGL2
  let webgl2Available = false;
  let webglRenderer: string | null = null;
  try {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2");
    if (gl) {
      webgl2Available = true;
      const dbg = gl.getExtension("WEBGL_debug_renderer_info");
      if (dbg) {
        webglRenderer = String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || "");
      } else {
        webglRenderer = String(gl.getParameter(gl.RENDERER) || "WebGL2 Context");
      }
    }
  } catch {
    webgl2Available = false;
  }

  // Classify PS2 capability tier & auto-tune streaming + graphics preset
  let ps2Tier: HardwareCapabilities["ps2Tier"] = "recommended";
  let warningMessage: string | null = null;

  if (!webgl2Available && !webgpuAvailable) {
    ps2Tier = "unsupported";
    warningMessage =
      "Aceleração gráfica WebGPU/WebGL2 indisponível neste navegador. Ative aceleração de hardware.";
  } else if (!sharedArrayBuffer) {
    ps2Tier = "limited";
    warningMessage =
      "SharedArrayBuffer indisponível (isolamento COOP/COEP parcial no navegador atual). Streaming operará em modo fallback single-worker.";
  } else if (isMobileOrTablet || (deviceMemoryGb !== null && deviceMemoryGb <= 4) || hardwareConcurrency <= 4) {
    ps2Tier = "limited";
    warningMessage =
      "Dispositivo móvel ou memória limitada detectada: jogos DVD9 pesados (ex.: God of War I/II) usarão escala nativa 1x (640x448) e cache enxuto de 32 MB.";
  } else if (webgpuAvailable && hardwareConcurrency >= 8 && (deviceMemoryGb === null || deviceMemoryGb >= 8)) {
    ps2Tier = "ultra";
  }

  const renderer: HardwareCapabilities["ps2Preset"]["renderer"] = webgpuAvailable
    ? "WebGPU"
    : webgl2Available
      ? "WebGL2"
      : "Software-Fallback";

  const upscaleMultiplier: 1 | 2 | 3 =
    ps2Tier === "ultra" ? 2 : 1;

  const cacheBlocksCount = ps2Tier === "ultra" ? 256 : ps2Tier === "recommended" ? 192 : 128;

  return {
    crossOriginIsolated,
    sharedArrayBuffer,
    webgpuAvailable,
    webgpuAdapterName,
    webgl2Available,
    webglRenderer,
    deviceMemoryGb,
    hardwareConcurrency,
    isMobileOrTablet,
    ps2Tier,
    ps2Preset: {
      renderer,
      upscaleMultiplier,
      mtvu: sharedArrayBuffer && hardwareConcurrency >= 6,
      blockSizeBytes: 262144, // 256 KiB = 128 DVD sectors
      cacheBlocksCount,
      warningMessage,
    },
  };
}
