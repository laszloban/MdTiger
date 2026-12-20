// The result list of "Search all open tabs" (FR-SEARCH-02), shown inside the
// find bar under its rows. One group per tab, one button per match; picking a
// row hands its tab and range back to the app.

import type { FindAllMatch, FindAllResult } from "../editor/findAll";

export interface FindAllPick {
  docId: string;
  from: number;
  to: number;
}

/** The summary line: "12 results in 3 tabs", "No results in the open tabs". */
export function findAllSummary(r: FindAllResult, hasText: boolean): string {
  if (!hasText) return "Type to search all open tabs";
  if (r.invalid) return "Invalid regex";
  if (r.total === 0) return "No results in the open tabs";
  const n = `${r.total}${r.capped ? "+" : ""}`;
  return `${n} result${r.total === 1 && !r.capped ? "" : "s"} in ${r.groups.length} tab${r.groups.length === 1 ? "" : "s"}`;
}

function row(m: FindAllMatch, docId: string, onPick: (p: FindAllPick) => void): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "find-all-row";
  b.dataset.doc = docId;
  b.dataset.from = String(m.from);
  const ln = document.createElement("span");
  ln.className = "find-all-line";
  ln.textContent = String(m.line);
  const text = document.createElement("span");
  text.className = "find-all-text";
  const hit = document.createElement("span");
  hit.className = "find-all-hit";
  hit.textContent = m.match;
  text.append(document.createTextNode(m.before), hit, document.createTextNode(m.after));
  b.append(ln, text);
  b.title = `Line ${m.line}`;
  b.addEventListener("click", () => onPick({ docId, from: m.from, to: m.to }));
  return b;
}

/** Replaces the list's content with `r`. `activeId` marks the active tab's group. */
export function renderFindAll(list: HTMLElement, r: FindAllResult, hasText: boolean, activeId: string | null, onPick: (p: FindAllPick) => void): void {
  const summary = document.createElement("div");
  summary.className = "find-all-summary";
  summary.id = "find-all-summary";
  summary.textContent = findAllSummary(r, hasText);
  const parts: HTMLElement[] = [summary];
  for (const g of r.groups) {
    const group = document.createElement("div");
    group.className = "find-all-group";
    group.dataset.doc = g.docId;
    if (g.docId === activeId) group.classList.add("active");
    const head = document.createElement("div");
    head.className = "find-all-title";
    const name = document.createElement("span");
    name.textContent = g.title;
    const count = document.createElement("span");
    count.className = "find-all-count";
    count.textContent = `${g.matches.length}${g.capped ? "+" : ""}`;
    head.append(name, count);
    group.append(head, ...g.matches.map((m) => row(m, g.docId, onPick)));
    parts.push(group);
  }
  list.replaceChildren(...parts);
}
