export type ConsoleId =
  | "nes"
  | "snes"
  | "gba"
  | "ps1"
  | "ps2"
  | "n64"
  | "megadrive"
  | "gbc"
  | "nds"
  | "psp"
  | "atari2600"
  | "arcade";

export type EngineKind = "libretro" | "ps2-wasm";

export type CoverAspect = "vertical" | "landscape" | "square" | "jewel" | "dvd";

export type TouchLayoutKind =
  | "nes-2btn"
  | "snes-4btn"
  | "gba-handheld"
  | "dualshock-analog"
  | "n64-trident"
  | "sega-6btn"
  | "arcade-fightstick";

export interface ConsoleProfile {
  id: ConsoleId;
  slug: string;
  name: string;
  shortName: string;
  manufacturer: string;
  releaseYear: number;
  bits: string;
  cpuSpec: string;
  mediaFormat: string;
  nativeResolution: { width: number; height: number };
  coverAspect: CoverAspect;
  engine: EngineKind;
  primaryCore: string;
  fallbackCore?: string;
  libretroThumbnailRepo: string;
  folderAliases: string[];
  acceptedInnerExtensions: string[];
  touchLayout: TouchLayoutKind;
  supportsMultiDisc: boolean;
  requiresBiosOptional: boolean;
  specialCoreOptions?: Record<string, string>;
  theme: {
    accentHex: string;
    glowHex: string;
    gradientFrom: string;
    gradientTo: string;
    badgeText: string;
  };
}

export type ContainerMagicFormat =
  | "zip"
  | "zip64"
  | "7z"
  | "rar4"
  | "rar5"
  | "nes"
  | "gba"
  | "snes-rom"
  | "iso9660"
  | "chd"
  | "pbp"
  | "ecm"
  | "ips"
  | "pe-exe"
  | "unknown";

export type AnomalyKind =
  | "misplaced-console"
  | "duplicate-rom"
  | "mismatched-extension"
  | "trailing-space-filename"
  | "double-extension"
  | "non-rom-executable"
  | "patch-only-archive"
  | "ecm-compressed-sector"
  | "nested-archive-audio"
  | "bundled-extra-archive"
  | "goomba-emulator-wrapper"
  | "utility-disc";

export interface AnomalyReport {
  kind: AnomalyKind;
  severity: "info" | "warning" | "quarantine";
  filePath: string;
  declaredFolder: string;
  detectedConsole?: ConsoleId;
  message: string;
  remediation: string;
}

export interface CloudMediaPart {
  url: string;
  sizeBytes: number;
}

export interface CloudMediaDescriptor {
  provider: "github-release" | "r2";
  releaseTag?: string;
  fileName: string;
  format: "direct" | "iso" | "bin" | "chd" | "pbp" | "cso" | "zip";
  totalBytes: number;
  parts: CloudMediaPart[];
  uploadedAt: string;
}

export interface DiscMember {
  discNumber: number;
  label: string;
  relativePath: string;
  sizeBytes: number;
  r2Key: string;
  cloudMedia?: CloudMediaDescriptor;
}

export interface CatalogEntry {
  id: string;
  slug: string;
  title: string;
  cleanTitle: string;
  rawFileName: string;
  consoleId: ConsoleId;
  declaredFolder: string;
  relativePath: string;
  sizeBytes: number;
  uncompressedBytes: number;
  containerFormat: ContainerMagicFormat;
  primaryInnerFile: string;
  innerExtension: string;
  serialCode: string | null;
  region: "USA" | "Europe" | "Japan" | "World" | "Brazil" | "Unknown";
  languages: string[];
  releaseYear: number;
  genre: string;
  developer: string;
  players: number;
  specialHardware: string[];
  isGuitarHero: boolean;
  isMultiDisc: boolean;
  discCount: number;
  discNumber: number;
  discs: DiscMember[];
  playable: boolean;
  needsNormalization: boolean;
  normalizationFormat: "direct" | "chd" | "iso" | "bin" | "unecm-bin" | "pbp";
  quarantineReason: string | null;
  anomalies: AnomalyReport[];
  coverUrl: string;
  fallbackCoverSeed: string;
  r2Key: string;
  cloudMedia?: CloudMediaDescriptor;
  fingerprint: string;
}

export interface FolderAuditStat {
  folderName: string;
  matchedConsoleId: ConsoleId;
  matchConfidence: number;
  fileCount: number;
  totalBytes: number;
}

export interface LibraryCatalog {
  schemaVersion: "1.0.0";
  generatedAt: string;
  workspaceRootHint: string;
  totalPhysicalFilesScanned: number;
  totalPhysicalBytes: number;
  totalPlayableGames: number;
  activeConsoles: ConsoleId[];
  folderAudit: FolderAuditStat[];
  anomalies: AnomalyReport[];
  consoleCounts: Record<string, { games: number; rawFiles: number; totalBytes: number }>;
  games: CatalogEntry[];
}

export interface LockEntry {
  relativePath: string;
  sizeBytes: number;
  mtimeMs: number;
  partialSha256: string;
  containerFormat: ContainerMagicFormat;
  primaryInnerFile: string;
  innerFiles: string[];
  uncompressedBytes: number;
  detectedConsoleId: ConsoleId;
  r2UploadedAt?: string;
  r2Etag?: string;
  normalizedPath?: string;
  cloudMedia?: CloudMediaDescriptor;
}

export interface LibraryLockFile {
  schemaVersion: "1.0.0";
  updatedAt: string;
  entries: Record<string, LockEntry>;
}

export interface HardwareCapabilities {
  crossOriginIsolated: boolean;
  sharedArrayBuffer: boolean;
  webgpuAvailable: boolean;
  webgpuAdapterName: string | null;
  webgl2Available: boolean;
  webglRenderer: string | null;
  deviceMemoryGb: number | null;
  hardwareConcurrency: number;
  isMobileOrTablet: boolean;
  ps2Tier: "ultra" | "recommended" | "limited" | "unsupported";
  ps2Preset: {
    renderer: "WebGPU" | "WebGL2" | "Software-Fallback";
    upscaleMultiplier: 1 | 2 | 3;
    mtvu: boolean;
    blockSizeBytes: number;
    cacheBlocksCount: number;
    warningMessage: string | null;
  };
}

export interface SaveSlotRecord {
  id: string;
  gameId: string;
  consoleId: ConsoleId;
  slotIndex: number;
  kind: "state" | "sram" | "flash128k" | "memcard";
  label: string;
  byteLength: number;
  checksumSha256: string;
  screenshotDataUrl: string | null;
  updatedAt: string;
  syncedToCloud: boolean;
  payloadBase64: string;
}

export interface PlayHistoryItem {
  gameId: string;
  slug?: string;
  consoleId: ConsoleId;
  title: string;
  coverUrl: string;
  lastPlayedAt: string;
  totalSecondsPlayed: number;
}

export interface ControllerBindingProfile {
  id: string;
  name: string;
  consoleId: ConsoleId | "global";
  presetKind: "standard" | "guitar-hero" | "custom";
  keyboardMap: Record<string, string>;
  gamepadMap: Record<string, number>;
  touchScale: number;
  touchOpacity: number;
  hapticsEnabled: boolean;
  updatedAt: string;
}
