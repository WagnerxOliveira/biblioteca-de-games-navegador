import type { CatalogEntry, ConsoleId } from "@/types/library";
import { normalizeComparableText, normalizedEditSimilarity } from "./dp";

export interface SearchFilterOptions {
  query?: string;
  consoleId?: ConsoleId | "all";
  genre?: string | "all";
  region?: string | "all";
  onlyFavorites?: boolean;
  onlyMultiDisc?: boolean;
  onlyGuitarHero?: boolean;
  includeQuarantined?: boolean;
  favoriteIds?: ReadonlySet<string>;
}

interface IndexedDoc {
  entry: CatalogEntry;
  normTitle: string;
  normSerial: string;
  tokens: string[];
}

/**
 * Sub-millisecond (< 1ms) in-memory inverted prefix + trigram search index
 * with DP edit-distance typo recovery for instant 60fps UI filtering.
 */
export class GameSearchIndex {
  private readonly docs: IndexedDoc[] = [];
  private readonly tokenToDocIndices = new Map<string, number[]>();
  private readonly trigramToDocIndices = new Map<string, number[]>();

  constructor(entries: readonly CatalogEntry[]) {
    for (let idx = 0; idx < entries.length; idx++) {
      const entry = entries[idx];
      if (!entry) continue;

      const searchable = `${entry.title} ${entry.cleanTitle} ${entry.genre} ${entry.serialCode ?? ""} ${entry.consoleId} ${entry.developer}`;
      const norm = normalizeComparableText(searchable);
      const tokens = Array.from(new Set(norm.split(" ").filter(Boolean)));

      this.docs.push({
        entry,
        normTitle: normalizeComparableText(entry.title),
        normSerial: normalizeComparableText(entry.serialCode ?? ""),
        tokens,
      });

      for (const token of tokens) {
        // Index prefixes up to 10 chars for O(1) prefix autocomplete
        const maxPrefix = Math.min(token.length, 10);
        for (let len = 1; len <= maxPrefix; len++) {
          const prefix = token.slice(0, len);
          let bucket = this.tokenToDocIndices.get(prefix);
          if (!bucket) {
            bucket = [];
            this.tokenToDocIndices.set(prefix, bucket);
          }
          if (bucket[bucket.length - 1] !== idx) {
            bucket.push(idx);
          }
        }
      }

      // Trigrams on clean title for instant substring & fuzzy candidate pruning
      const padded = `  ${normalizeComparableText(entry.title)}  `;
      for (let i = 0; i <= padded.length - 3; i++) {
        const tri = padded.slice(i, i + 3);
        let triBucket = this.trigramToDocIndices.get(tri);
        if (!triBucket) {
          triBucket = [];
          this.trigramToDocIndices.set(tri, triBucket);
        }
        if (triBucket[triBucket.length - 1] !== idx) {
          triBucket.push(idx);
        }
      }
    }
  }

  public search(options: SearchFilterOptions = {}): CatalogEntry[] {
    const {
      query = "",
      consoleId = "all",
      genre = "all",
      region = "all",
      onlyFavorites = false,
      onlyMultiDisc = false,
      onlyGuitarHero = false,
      includeQuarantined = false,
      favoriteIds,
    } = options;

    const normQuery = normalizeComparableText(query);

    const passesFacets = (entry: CatalogEntry): boolean => {
      if (!includeQuarantined && !entry.playable) return false;
      if (consoleId !== "all" && entry.consoleId !== consoleId) return false;
      if (genre !== "all" && entry.genre !== genre) return false;
      if (region !== "all" && entry.region !== region) return false;
      if (onlyMultiDisc && !entry.isMultiDisc) return false;
      if (onlyGuitarHero && !entry.isGuitarHero) return false;
      if (onlyFavorites && (!favoriteIds || !favoriteIds.has(entry.id))) return false;
      return true;
    };

    if (!normQuery) {
      return this.docs
        .map((d) => d.entry)
        .filter(passesFacets);
    }

    const queryTokens = normQuery.split(" ").filter(Boolean);
    const candidateScores = new Map<number, number>();

    // Phase 1: O(1) Inverted Prefix Lookup
    for (const qToken of queryTokens) {
      const lookupKey = qToken.slice(0, 10);
      const hits = this.tokenToDocIndices.get(lookupKey);
      if (hits) {
        for (const docIdx of hits) {
          candidateScores.set(docIdx, (candidateScores.get(docIdx) ?? 0) + 10);
        }
      }
    }

    // Phase 2: Trigram Overlap + Typo Tolerance if prefix hits are sparse
    const paddedQ = `  ${normQuery}  `;
    for (let i = 0; i <= paddedQ.length - 3; i++) {
      const tri = paddedQ.slice(i, i + 3);
      const hits = this.trigramToDocIndices.get(tri);
      if (hits) {
        for (const docIdx of hits) {
          candidateScores.set(docIdx, (candidateScores.get(docIdx) ?? 0) + 2);
        }
      }
    }

    const scoredResults: Array<{ entry: CatalogEntry; score: number }> = [];

    for (const [docIdx, baseScore] of candidateScores.entries()) {
      const doc = this.docs[docIdx];
      if (!doc || !passesFacets(doc.entry)) continue;

      let finalScore = baseScore;
      if (doc.normTitle === normQuery || doc.normSerial === normQuery) {
        finalScore += 100;
      } else if (doc.normTitle.startsWith(normQuery)) {
        finalScore += 45;
      } else if (doc.normTitle.includes(normQuery)) {
        finalScore += 25;
      } else {
        const fuzzy = normalizedEditSimilarity(normQuery, doc.normTitle);
        if (fuzzy < 0.42 && baseScore < 6) {
          continue;
        }
        finalScore += fuzzy * 20;
      }

      scoredResults.push({ entry: doc.entry, score: finalScore });
    }

    // Fallback full DP typo scan if small query had zero prefix/trigram hits
    if (scoredResults.length === 0 && normQuery.length >= 3) {
      for (const doc of this.docs) {
        if (!passesFacets(doc.entry)) continue;
        const bestTokenSim = Math.max(
          normalizedEditSimilarity(normQuery, doc.normTitle),
          ...doc.tokens.map((t) => normalizedEditSimilarity(normQuery, t))
        );
        if (bestTokenSim >= 0.65) {
          scoredResults.push({ entry: doc.entry, score: bestTokenSim * 15 });
        }
      }
    }

    scoredResults.sort(
      (a, b) => b.score - a.score || a.entry.title.localeCompare(b.entry.title)
    );

    return scoredResults.map((r) => r.entry);
  }
}
