// Navigation history (FR-LINK-03): the places the reader jumped away from (an `#anchor` link, a linked
// document, a long outline jump), so Back and Forward return to them. Pure data: main.ts captures the
// current place, calls `push` before it jumps and `back` / `forward` to return.
//
// Two stacks, as in a browser: `push` stores the place just left and drops everything that was ahead;
// `back(current)` hands out the last stored place and keeps `current` for Forward.

export interface NavEntry {
  /** The tab at the time (a closed tab is reopened from `path`). */
  tabId: string;
  /** The file of that tab; null for an untitled document. */
  path: string | null;
  /** The source offset at the top of the view. */
  sourcePos: number;
}

/** History is per window session, at most this many entries. */
export const HISTORY_MAX = 100;

export class NavHistory {
  private back_: NavEntry[] = [];
  private forward_: NavEntry[] = [];

  get canBack(): boolean {
    return this.back_.length > 0;
  }

  get canForward(): boolean {
    return this.forward_.length > 0;
  }

  get size(): number {
    return this.back_.length + this.forward_.length;
  }

  /** The reader leaves `entry` for somewhere else: a new branch, the forward entries are gone. */
  push(entry: NavEntry): void {
    const top = this.back_[this.back_.length - 1];
    // Jumping twice from the same spot is one step back, not two.
    if (!(top && same(top, entry))) this.back_.push(entry);
    this.forward_.length = 0;
    if (this.back_.length > HISTORY_MAX) this.back_.splice(0, this.back_.length - HISTORY_MAX);
  }

  /** The place to go back to (null if there is none); `current` becomes the Forward target. */
  back(current: NavEntry): NavEntry | null {
    const e = this.back_.pop();
    if (!e) return null;
    this.forward_.push(current);
    return e;
  }

  forward(current: NavEntry): NavEntry | null {
    const e = this.forward_.pop();
    if (!e) return null;
    this.back_.push(current);
    return e;
  }

  /** Drops the entries `keep` refuses (their tab is gone for good: an untitled document that was closed). */
  prune(keep: (e: NavEntry) => boolean): void {
    this.back_ = this.back_.filter(keep);
    this.forward_ = this.forward_.filter(keep);
  }

  clear(): void {
    this.back_ = [];
    this.forward_ = [];
  }
}

function same(a: NavEntry, b: NavEntry): boolean {
  return a.tabId === b.tabId && a.path === b.path && a.sourcePos === b.sourcePos;
}
