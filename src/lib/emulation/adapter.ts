import type {
  CatalogEntry,
  ConsoleId,
  ControllerBindingProfile,
  EngineKind,
  HardwareCapabilities,
} from "@/types/library";
import { CONSOLE_REGISTRY } from "@/lib/consoles/registry";

export type VideoShaderPreset = "clean" | "crt-scanlines" | "pixel-integer" | "smooth-bilinear";

export interface EmulatorTelemetrySnapshot {
  engineKind: EngineKind;
  coreName: string;
  running: boolean;
  fps: number;
  streamingPingMs: number;
  streamedBytesTotal: number;
  remoteTotalBytes: number;
  cacheHitRatio: number;
  residentCacheBytes: number;
  activeDiscIndex: number;
  statusText: string;
  archiveNeedsExtraction?: boolean;
  isoVolumeId?: string | null;
  bootElf?: string | null;
}

export interface EmulatorMountOptions {
  entry: CatalogEntry;
  romStreamUrl: string;
  customFileName?: string | null;
  discUrls?: string[];
  shader: VideoShaderPreset;
  biosBlobUrl?: string | null;
  initialSramBytes?: Uint8Array | null;
  controllerProfile?: ControllerBindingProfile;
  hardware?: HardwareCapabilities;
  onReady?: () => void;
  onError?: (message: string) => void;
  onSramAutosave?: (bytes: Uint8Array) => void;
}

/**
 * Abstract polymorphic contract decoupling Libretro/EmulatorJS cores (NES, SNES, GBA, PS1, etc.)
 * from the dedicated PlayStation 2 WebAssembly Block-Streaming Engine.
 */
export interface EmulatorEngineAdapter {
  readonly consoleId: ConsoleId;
  readonly engineKind: EngineKind;
  readonly coreName: string;

  mount(container: HTMLElement, options: EmulatorMountOptions): Promise<void>;
  pause(): void;
  resume(): void;
  setMuted(muted: boolean): void;
  setVolume(volume0to1: number): void;
  setFastForward(enabled: boolean): void;
  setShader(shader: VideoShaderPreset): void;
  setControllerProfile(profile: ControllerBindingProfile): void;
  exportSaveState(): Promise<{ bytes: Uint8Array; screenshotDataUrl: string | null } | null>;
  importSaveState(bytes: Uint8Array): Promise<boolean>;
  exportSram(): Promise<Uint8Array | null>;
  importSram(bytes: Uint8Array): Promise<boolean>;
  swapDisc(discIndex: number): Promise<boolean>;
  sendVirtualInput(controlId: string, pressed: boolean, analogValue?: number): void;
  getTelemetry(): EmulatorTelemetrySnapshot;
  destroy(): Promise<void>;
}

export async function createEmulatorAdapter(
  consoleId: ConsoleId
): Promise<EmulatorEngineAdapter> {
  const profile = CONSOLE_REGISTRY[consoleId];
  if (profile.engine === "ps2-wasm") {
    const { PS2WasmAdapter } = await import("./ps2-wasm-adapter");
    return new PS2WasmAdapter(consoleId, profile.primaryCore);
  }
  const { LibretroWasmAdapter } = await import("./libretro-adapter");
  return new LibretroWasmAdapter(consoleId, profile.primaryCore);
}
