// Task checkboxes (FR-EDIT-10): a click changes exactly one character of the
// source, the one inside `[ ]`. The editor document stays the single source of
// truth: the rendered checkbox only asks for a transaction.

import type { ChangeSet, ChangeSpec, EditorState } from "@codemirror/state";

/**
 * Remembers, per marker position, whether a ticked box was `x` or `X` when it
 * was unticked, so ticking it again restores the case (until the next save).
 * Positions are mapped through the document's changes.
 */
export class TaskMemory {
  private cases = new Map<number, string>();

  remember(markerFrom: number, ch: string): void {
    this.cases.set(markerFrom, ch);
  }

  recall(markerFrom: number): string | undefined {
    return this.cases.get(markerFrom);
  }

  map(changes: ChangeSet): void {
    if (!this.cases.size) return;
    const next = new Map<number, string>();
    for (const [pos, ch] of this.cases) next.set(changes.mapPos(pos, -1), ch);
    this.cases = next;
  }

  clear(): void {
    this.cases.clear();
  }
}

/**
 * The change that toggles the task marker `[ ]` / `[x]` / `[X]` starting at
 * `markerFrom`, or null if the source there is not a task marker (the document
 * changed under a stale rendering). Ticking uses the remembered case, else `x`;
 * unticking remembers the case it removes.
 */
export function taskToggleChange(state: EditorState, markerFrom: number, memory?: TaskMemory): ChangeSpec | null {
  if (markerFrom < 0 || markerFrom + 3 > state.doc.length) return null;
  const marker = state.sliceDoc(markerFrom, markerFrom + 3);
  const m = /^\[([ xX])\]$/.exec(marker);
  if (!m) return null;
  const cur = m[1];
  let next: string;
  if (cur === " ") {
    next = memory?.recall(markerFrom) ?? "x";
  } else {
    memory?.remember(markerFrom, cur);
    next = " ";
  }
  return { from: markerFrom + 1, to: markerFrom + 2, insert: next };
}
