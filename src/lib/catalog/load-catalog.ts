import catalogJson from "@/data/catalog.generated.json";
import type { CatalogEntry, ConsoleId, LibraryCatalog } from "@/types/library";

const typedCatalog = catalogJson as unknown as LibraryCatalog;

export function getLibraryCatalog(): LibraryCatalog {
  return typedCatalog;
}

export function findGameByIdOrSlug(idOrSlug: string): CatalogEntry | null {
  const clean = decodeURIComponent(idOrSlug).trim().toLowerCase();
  const found = typedCatalog.games.find(
    (g) => g.id.toLowerCase() === clean || g.slug.toLowerCase() === clean
  );
  return found ?? null;
}

export function getPlayableGamesByConsole(consoleId: ConsoleId): CatalogEntry[] {
  return typedCatalog.games.filter((g) => g.consoleId === consoleId && g.playable);
}

export function formatHumanBytes(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${bytes} B`;
}
