// Fuzzy matching for the command palette (FR-APP-01) and the fence language list (FR-CODE-09).
//
// A query matches a text when its characters occur in order (case-insensitive). The score prefers
// an exact or prefix match, then a contiguous substring, then matches that start at word starts and
// run together. Higher is better; null means no match.

const SEPARATORS = /[\s._\-/:()]/;

function isWordStart(text: string, i: number): boolean {
  return i === 0 || SEPARATORS.test(text[i - 1]) || (text[i - 1] === text[i - 1].toLowerCase() && text[i] !== text[i].toLowerCase());
}

/** Score of `query` against `text`, or null if it is not a subsequence. An empty query scores 0. */
export function fuzzyScore(query: string, text: string): number | null {
  const q = query.trim().toLowerCase();
  if (!q) return 0;
  const t = text.toLowerCase();
  if (t === q) return 1000;
  if (t.startsWith(q)) return 900 - t.length;
  const sub = t.indexOf(q);
  if (sub >= 0) return (isWordStart(text, sub) ? 800 : 700) - sub - t.length / 10;

  // Subsequence: greedy from the left, rewarding runs and word starts.
  let score = 0;
  let ti = 0;
  let run = 0;
  for (const ch of q) {
    const found = t.indexOf(ch, ti);
    if (found < 0) return null;
    const gap = found - ti;
    if (gap === 0 && run > 0) run++;
    else run = 1;
    score += run * 3 + (isWordStart(text, found) ? 8 : 0) - Math.min(gap, 6);
    ti = found + 1;
  }
  return score - t.length / 20;
}

/** Best score over several texts (a label and an id, a tag and its aliases). */
export function fuzzyBest(query: string, texts: readonly string[]): number | null {
  let best: number | null = null;
  for (const t of texts) {
    const s = fuzzyScore(query, t);
    if (s !== null && (best === null || s > best)) best = s;
  }
  return best;
}

/** Items that match, best first; equal scores keep their original order. */
export function rankFuzzy<T>(items: readonly T[], query: string, texts: (item: T) => readonly string[]): T[] {
  const scored: { item: T; score: number; index: number }[] = [];
  items.forEach((item, index) => {
    const score = fuzzyBest(query, texts(item));
    if (score !== null) scored.push({ item, score, index });
  });
  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  return scored.map((s) => s.item);
}
