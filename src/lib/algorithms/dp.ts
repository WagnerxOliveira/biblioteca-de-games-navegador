/**
 * High-efficiency Dynamic Programming algorithms for folder auto-discovery,
 * No-Intro/Redump ROM title alignment, and canonical Libretro Box Art matching.
 *
 * All DP routines operate in O(M * N) time and optimal O(min(M, N)) auxiliary space.
 */

export function normalizeComparableText(input: string): string {
  return input
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

/**
 * Wagner-Fischer Levenshtein Edit Distance using a 2-row rolling buffer.
 * Time: O(M * N), Space: O(min(M, N)).
 */
export function levenshteinDistance(source: string, target: string): number {
  if (source === target) return 0;
  if (source.length === 0) return target.length;
  if (target.length === 0) return source.length;

  // Ensure `shorter` is always the column dimension for O(min(M, N)) memory.
  const [shorter, longer] =
    source.length <= target.length ? [source, target] : [target, source];

  const cols = shorter.length;
  const rows = longer.length;

  let prevRow = new Uint32Array(cols + 1);
  let currRow = new Uint32Array(cols + 1);

  for (let j = 0; j <= cols; j++) {
    prevRow[j] = j;
  }

  for (let i = 1; i <= rows; i++) {
    currRow[0] = i;
    const longChar = longer.charCodeAt(i - 1);

    for (let j = 1; j <= cols; j++) {
      const cost = longChar === shorter.charCodeAt(j - 1) ? 0 : 1;
      const deletion = (prevRow[j] ?? 0) + 1;
      const insertion = (currRow[j - 1] ?? 0) + 1;
      const substitution = (prevRow[j - 1] ?? 0) + cost;
      currRow[j] = Math.min(deletion, insertion, substitution);
    }

    const temp = prevRow;
    prevRow = currRow;
    currRow = temp;
  }

  return prevRow[cols] ?? 0;
}

/**
 * Normalized Levenshtein similarity in [0, 1].
 */
export function normalizedEditSimilarity(a: string, b: string): number {
  const normA = normalizeComparableText(a);
  const normB = normalizeComparableText(b);
  if (normA.length === 0 && normB.length === 0) return 1;
  if (normA.length === 0 || normB.length === 0) return 0;
  const maxLen = Math.max(normA.length, normB.length);
  return 1 - levenshteinDistance(normA, normB) / maxLen;
}

/**
 * Longest Common Subsequence (LCS) length via space-optimized DP.
 * Time: O(M * N), Space: O(min(M, N)).
 */
export function lcsLength(source: string, target: string): number {
  if (source.length === 0 || target.length === 0) return 0;

  const [shorter, longer] =
    source.length <= target.length ? [source, target] : [target, source];

  const cols = shorter.length;
  const rows = longer.length;

  let prevRow = new Uint32Array(cols + 1);
  let currRow = new Uint32Array(cols + 1);

  for (let i = 1; i <= rows; i++) {
    const longChar = longer.charCodeAt(i - 1);
    currRow[0] = 0;
    for (let j = 1; j <= cols; j++) {
      if (longChar === shorter.charCodeAt(j - 1)) {
        currRow[j] = (prevRow[j - 1] ?? 0) + 1;
      } else {
        const up = prevRow[j] ?? 0;
        const left = currRow[j - 1] ?? 0;
        currRow[j] = up >= left ? up : left;
      }
    }
    const temp = prevRow;
    prevRow = currRow;
    currRow = temp;
  }

  return prevRow[cols] ?? 0;
}

/**
 * Dice-Sørensen-style LCS similarity in [0, 1]: 2 * |LCS(A, B)| / (|A| + |B|).
 */
export function lcsSimilarity(a: string, b: string): number {
  const normA = normalizeComparableText(a);
  const normB = normalizeComparableText(b);
  if (normA.length === 0 && normB.length === 0) return 1;
  if (normA.length === 0 || normB.length === 0) return 0;
  if (normA === normB) return 1;
  return (2 * lcsLength(normA, normB)) / (normA.length + normB.length);
}

/**
 * Hybrid DP similarity combining edit distance, LCS subsequence alignment,
 * and token Jaccard overlap. Particularly effective for ROM titles such as
 * "Legend of Zelda, The - A Link to the Past" vs "The Legend of Zelda: A Link to the Past".
 */
export function computeTitleSimilarity(candidate: string, reference: string): number {
  const normCandidate = normalizeComparableText(candidate);
  const normReference = normalizeComparableText(reference);

  if (normCandidate === normReference) return 1;
  if (!normCandidate || !normReference) return 0;

  const editSim = normalizedEditSimilarity(normCandidate, normReference);
  const subseqSim = lcsSimilarity(normCandidate, normReference);

  const tokensA = new Set(normCandidate.split(" ").filter(Boolean));
  const tokensB = new Set(normReference.split(" ").filter(Boolean));
  let intersection = 0;
  for (const token of tokensA) {
    if (tokensB.has(token)) intersection++;
  }
  const union = tokensA.size + tokensB.size - intersection;
  const tokenJaccard = union > 0 ? intersection / union : 0;

  return Number((0.4 * editSim + 0.35 * subseqSim + 0.25 * tokenJaccard).toFixed(4));
}

export interface RankedMatch<T> {
  item: T;
  score: number;
  matchedAlias: string;
}

/**
 * Finds the highest-scoring item against a list of string aliases using DP similarity.
 */
export function findBestDpMatch<T>(
  query: string,
  candidates: readonly T[],
  getAliases: (item: T) => readonly string[],
  threshold = 0.62
): RankedMatch<T> | null {
  const normQuery = normalizeComparableText(query);
  if (!normQuery) return null;

  let best: RankedMatch<T> | null = null;

  for (const candidate of candidates) {
    const aliases = getAliases(candidate);
    for (const alias of aliases) {
      const normAlias = normalizeComparableText(alias);
      if (normAlias === normQuery) {
        return { item: candidate, score: 1, matchedAlias: alias };
      }

      const score = Math.max(
        normalizedEditSimilarity(normQuery, normAlias),
        computeTitleSimilarity(normQuery, normAlias)
      );

      if (score >= threshold && (!best || score > best.score)) {
        best = { item: candidate, score, matchedAlias: alias };
      }
    }
  }

  return best;
}
