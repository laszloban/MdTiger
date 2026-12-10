// The recent files list (FR-FILE-07): most recent first, no duplicates (Windows paths compare
// case-insensitively, either separator), at most `max` entries.

import { samePath } from "./paths";

/** `path` moved (or added) to the front of `list`; the list is cut to `max`. */
export function addRecent(list: readonly string[], path: string, max: number): string[] {
  const out = [path, ...list.filter((p) => !samePath(p, path))];
  return out.slice(0, Math.max(0, max));
}

export function removeRecent(list: readonly string[], path: string): string[] {
  return list.filter((p) => !samePath(p, path));
}

/** The list as stored: strings only, no duplicates, at most `max`. */
export function cleanRecent(value: unknown, max: number): string[] {
  if (!Array.isArray(value)) return [];
  let out: string[] = [];
  for (const p of value) if (typeof p === "string" && p) out = out.some((q) => samePath(q, p)) ? out : [...out, p];
  return out.slice(0, Math.max(0, max));
}
