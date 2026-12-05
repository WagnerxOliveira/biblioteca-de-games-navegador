import type { CatalogEntry } from "@/types/library";

/**
 * Computes the canonical streaming filename (preserving the exact binary extension
 * expected by RetroArch/EmulatorJS & PS2 ISO9660 streamers) so `EJS_gameUrl` never
 * resolves to an extensionless opaque hash ID.
 */
export function resolveExpectedStreamFileName(
  entry: CatalogEntry,
  discNumber = 1
): string {
  const discMember =
    entry.discs.find((d) => d.discNumber === discNumber) ?? entry.discs[0];
  const discSuffix = entry.discs.length > 1 ? `-disc${discNumber}` : "";
  const base = `${entry.slug}${discSuffix}`;

  // 1. If cloudMedia is already published for this disc/game, match its exact artifact extension
  const cloudFile = discMember?.cloudMedia?.fileName ?? entry.cloudMedia?.fileName;
  if (cloudFile) {
    const extMatch = /(\.[a-z0-9]+)$/i.exec(cloudFile.trim());
    if (extMatch?.[1]) {
      return `${base}${extMatch[1].toLowerCase()}`;
    }
  }

  // 2. PS1 archives in local/hybrid mode auto-normalize 7z/rar/.ecm into direct .pbp/.chd/.bin/.img
  if (entry.consoleId === "ps1") {
    if (entry.normalizationFormat === "pbp") {
      return entry.containerFormat === "zip" ? `${base}.zip` : `${base}.pbp`;
    }
    if (entry.normalizationFormat === "chd" || entry.containerFormat === "chd") {
      return `${base}.chd`;
    }
    if (
      entry.containerFormat === "7z" ||
      entry.containerFormat === "rar4" ||
      entry.containerFormat === "rar5" ||
      entry.innerExtension === ".bin.ecm"
    ) {
      const r2Ext = /(\.[a-z0-9]+)$/i.exec(discMember?.r2Key ?? entry.r2Key)?.[1];
      return `${base}${r2Ext?.toLowerCase() || ".bin"}`;
    }
    if (entry.containerFormat === "zip") return `${base}.zip`;
  }

  switch (entry.containerFormat) {
    case "nes":
      return `${base}.nes`;
    case "snes-rom": {
      const ext = entry.innerExtension || ".smc";
      return `${base}${ext}`;
    }
    case "gba":
      return `${base}.gba`;
    case "iso9660":
      return `${base}.iso`;
    case "chd":
      return `${base}.chd`;
    case "pbp":
      return `${base}.pbp`;
    case "zip":
    case "zip64":
      return `${base}.zip`;
    case "7z":
      return `${base}.7z`;
    case "rar4":
    case "rar5":
      return `${base}.rar`;
    default: {
      const trimmed = entry.rawFileName.trim().replace(/\s+(\.[a-z0-9]+)$/i, "$1");
      const extMatch = /(\.[a-z0-9]+)$/i.exec(trimmed);
      return `${base}${extMatch?.[1]?.toLowerCase() ?? ".rom"}`;
    }
  }
}

/**
 * Resolves the browser-facing stream URL for a catalog entry.
 * Uses direct Cloudflare R2 Edge URL when `NEXT_PUBLIC_R2_PUBLIC_URL` is configured,
 * or the local/hybrid HTTP 206 Route Handler with explicit filename extension.
 */
export function buildRomStreamUrl(
  entry: CatalogEntry,
  options?: { discNumber?: number; m3uPlaylist?: boolean }
): string {
  const discNum = options?.discNumber ?? 1;
  const r2Base = process.env.NEXT_PUBLIC_R2_PUBLIC_URL?.trim();

  if (r2Base && !options?.m3uPlaylist) {
    const cleanBase = r2Base.replace(/\/+$/, "");
    const discMember =
      entry.discs.find((d) => d.discNumber === discNum) ?? entry.discs[0];
    const r2Key = discMember?.r2Key ?? entry.r2Key;
    return `${cleanBase}/${r2Key}`;
  }

  if (options?.m3uPlaylist && entry.isMultiDisc && entry.discs.length > 1) {
    return `/api/rom/${encodeURIComponent(entry.id)}/${encodeURIComponent(entry.slug)}.m3u?m3u=1`;
  }

  const fileName = resolveExpectedStreamFileName(entry, discNum);
  const query = discNum > 1 ? `?disc=${discNum}` : "";
  return `/api/rom/${encodeURIComponent(entry.id)}/${encodeURIComponent(fileName)}${query}`;
}
