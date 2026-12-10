// The outline sidebar (FR-NAV-01 to -08, -10): a foldable tree of the active
// document's headings, exactly as written. It jumps, follows the scroll
// position, keeps its fold state across edits, can be filtered, resized and
// hidden.
//
// Cost control (NFR-02): the tree is rebuilt 150 ms after the last edit, and
// only when the heading texts really changed (otherwise just the offsets are
// refreshed); the rows are a windowed list (a 2 MB document has 10,000
// headings), so the DOM holds only the rows in view.

import { shortcutTitle } from "../ui/shortcutTitles";
import type { Text } from "@codemirror/state";
import { ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown, createElement, PanelLeft } from "lucide";
import type { Doc } from "../core/doc";
import type { SettingsStore } from "../core/settings";
import type { Workspace } from "../core/workspace";
import type { Layout } from "../ui/layout";
import type { Panes } from "../ui/panes";
import {
  buildTree,
  collapseAllKeys,
  currentHeadingIndex,
  expandToLevelKeys,
  headingsFromState,
  reconcileFolds,
  sameOutline,
  visibleRows,
  type Heading,
  type OutlineNode,
  type OutlineRow,
} from "./headings";

export const OUTLINE_DEBOUNCE_MS = 150;
export const MIN_WIDTH = 160;
const ROW_H = 24;
const BUFFER = 8;

interface Model {
  text: Text;
  headings: Heading[];
  roots: OutlineNode[];
  nodes: OutlineNode[];
}

export interface OutlineHandle {
  /** Texts of the rows now listed (all of them, not only those in the DOM). */
  rowTexts(): string[];
  /** Rebuilds the tree from the active document right now (`reset` also redraws the rows and scrolls them to the top). */
  refresh(reset?: boolean): void;
  /** The number of rebuilds that changed the rows, and of cheap offset-only refreshes (tests). */
  stats: { rebuilds: number; offsetOnly: number };
  /** Shows or hides the sidebar. */
  toggle(): void;
}

function icon(node: Parameters<typeof createElement>[0], size = 16): SVGElement {
  return createElement(node, { width: size, height: size });
}

export function mountOutline(layout: Layout, ws: Workspace, settings: SettingsStore, panes: Panes): OutlineHandle {
  const root = layout.outline;

  // ---- DOM
  const head = document.createElement("div");
  head.className = "outline-head";
  const title = document.createElement("span");
  title.className = "outline-title";
  title.textContent = "Outline";
  const button = (id: string, label: string, svg: SVGElement) => {
    const b = document.createElement("button");
    b.type = "button";
    b.id = id;
    b.className = "icon-button outline-button";
    b.title = label;
    b.setAttribute("aria-label", label);
    b.append(svg);
    return b;
  };
  const collapseBtn = button("outline-collapse", "Collapse all", icon(ChevronsDownUp));
  const expandBtn = button("outline-expand", "Expand all", icon(ChevronsUpDown));
  const levelSel = document.createElement("select");
  levelSel.id = "outline-level";
  levelSel.title = "Expand to level";
  levelSel.setAttribute("aria-label", "Expand to level");
  const ph = new Option("Level", "");
  ph.disabled = true;
  levelSel.append(ph);
  for (let i = 1; i <= 6; i++) levelSel.append(new Option(`H${i}`, String(i)));
  levelSel.value = "";
  head.append(title, collapseBtn, expandBtn, levelSel);

  const filterRow = document.createElement("div");
  filterRow.className = "outline-filter-row";
  const filter = document.createElement("input");
  filter.id = "outline-filter";
  filter.type = "search";
  filter.placeholder = "Filter headings";
  filter.setAttribute("aria-label", "Filter headings");
  filter.spellcheck = false;
  filterRow.append(filter);

  const tree = document.createElement("div");
  tree.id = "outline-tree";
  tree.setAttribute("role", "tree");
  tree.tabIndex = 0;
  const spacer = document.createElement("div");
  spacer.className = "ol-spacer";
  const win = document.createElement("div");
  win.className = "ol-window";
  spacer.append(win);
  tree.append(spacer);
  const empty = document.createElement("div");
  empty.id = "outline-empty";
  empty.textContent = "No headings";

  root.replaceChildren(head, filterRow, tree, empty);

  const resizer = document.createElement("div");
  resizer.id = "outline-resizer";
  resizer.setAttribute("role", "separator");
  resizer.setAttribute("aria-orientation", "vertical");
  root.after(resizer);

  const toggleBtn = document.createElement("button");
  toggleBtn.type = "button";
  toggleBtn.id = "outline-toggle";
  toggleBtn.className = "icon-button";
  shortcutTitle(toggleBtn, "Outline", "outline.toggle");
  toggleBtn.setAttribute("aria-label", "Outline");
  toggleBtn.append(icon(PanelLeft, 18));
  const menuWrap = layout.toolbar.querySelector("#app-menu-button")?.parentElement;
  if (menuWrap) menuWrap.after(toggleBtn);
  else layout.toolbar.prepend(toggleBtn);

  // ---- state
  const models = new WeakMap<Doc, Model>();
  const stats = { rebuilds: 0, offsetOnly: 0 };
  let cur: Doc | null = null;
  let rows: OutlineRow[] = [];
  let rowIndex = new Map<OutlineNode, number>();
  let current: OutlineNode | null = null;
  let cursor = -1; // the row the keyboard is on
  let rebuildTimer: ReturnType<typeof setTimeout> | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;

  const visible = () => settings.get("outline.visible");
  const modelOf = (d: Doc | null): Model | null => (d ? (models.get(d) ?? null) : null);

  // ---- model
  /** Brings the model of `doc` up to date. Returns true if the listed rows changed, null if the parse isn't ready. */
  function updateModel(doc: Doc): boolean | null {
    const state = doc.view.state;
    const old = models.get(doc);
    if (old && old.text === state.doc) return false;
    const headings = headingsFromState(state);
    if (!headings) return null;
    if (old && sameOutline(old.headings, headings)) {
      // Same rows, new offsets: nothing to redraw.
      for (let i = 0; i < headings.length; i++) old.nodes[i].h = headings[i];
      old.headings = headings;
      old.text = state.doc;
      stats.offsetOnly++;
      return false;
    }
    const { roots, nodes } = buildTree(headings);
    models.set(doc, { text: state.doc, headings, roots, nodes });
    // Keys that no longer exist lose their state; everything else keeps it (FR-NAV-05).
    const kept = reconcileFolds(doc.fold.outline, nodes);
    if (kept.size !== doc.fold.outline.size) {
      doc.fold.outline.clear();
      for (const k of kept) doc.fold.outline.add(k);
      ws.saveSession();
    }
    stats.rebuilds++;
    return true;
  }

  // ---- rows
  function buildRows(): void {
    const m = modelOf(cur);
    rows = m && cur ? visibleRows(m.roots, cur.fold.outline, filter.value) : [];
    rowIndex = new Map(rows.map((r, i) => [r.node, i]));
    spacer.style.height = `${rows.length * ROW_H}px`;
    tree.hidden = rows.length === 0;
    empty.hidden = rows.length > 0;
    empty.textContent = filter.value.trim() ? "No matching headings" : "No headings";
    if (cursor >= rows.length) cursor = rows.length - 1;
  }

  function paint(): void {
    const first = Math.max(0, Math.floor(tree.scrollTop / ROW_H) - BUFFER);
    const last = Math.min(rows.length, Math.ceil((tree.scrollTop + tree.clientHeight) / ROW_H) + BUFFER);
    win.style.transform = `translateY(${first * ROW_H}px)`;
    const folded = cur?.fold.outline ?? new Set<string>();
    const filtering = !!filter.value.trim();
    const els: HTMLElement[] = [];
    for (let i = first; i < last; i++) {
      const { node, matches } = rows[i];
      const row = document.createElement("div");
      row.className = "ol-row";
      row.dataset.index = String(i);
      row.dataset.level = String(node.h.level);
      row.setAttribute("role", "treeitem");
      row.style.paddingLeft = `${6 + (node.depth - 1) * 14}px`;
      row.title = node.h.text;
      const hasKids = node.children.length > 0;
      if (hasKids) {
        const isFolded = !filtering && folded.has(node.key);
        row.setAttribute("aria-expanded", String(!isFolded));
        row.dataset.folded = String(isFolded);
      }
      if (node === current) row.classList.add("current");
      if (i === cursor) row.classList.add("focused");
      if (!matches) row.classList.add("dim");
      const chev = document.createElement("span");
      chev.className = "ol-chev";
      if (hasKids) {
        chev.append(icon(!filtering && folded.has(node.key) ? ChevronRight : ChevronDown, 14));
        chev.dataset.toggle = "1";
      }
      const label = document.createElement("span");
      label.className = "ol-label";
      label.textContent = node.h.text; // exactly as written: no numbering (FR-NAV-02)
      row.append(chev, label);
      els.push(row);
    }
    win.replaceChildren(...els);
  }

  function render(resetScroll = false): void {
    buildRows();
    if (resetScroll) tree.scrollTop = 0;
    paint();
  }

  function ensureRowVisible(i: number): void {
    const top = i * ROW_H;
    if (top < tree.scrollTop) tree.scrollTop = top;
    else if (top + ROW_H > tree.scrollTop + tree.clientHeight) tree.scrollTop = top + ROW_H - tree.clientHeight;
  }

  tree.addEventListener("scroll", () => paint(), { passive: true });

  // ---- refresh
  /** The model the rows were last built from: a new one means the doc changed or its headings did. */
  let rowsModel: Model | null = null;
  function refresh(reset = false): void {
    if (rebuildTimer) clearTimeout(rebuildTimer);
    if (retryTimer) clearTimeout(retryTimer);
    rebuildTimer = retryTimer = null;
    if (!cur) {
      rowsModel = null;
      render(true);
      return;
    }
    if (!visible()) return;
    if (updateModel(cur) === null) {
      // The parse isn't finished: keep what is shown and try again soon.
      retryTimer = setTimeout(() => refresh(), 250);
      return;
    }
    const m = modelOf(cur);
    if (reset || m !== rowsModel) {
      rowsModel = m;
      render(reset);
    }
    updateCurrent();
  }

  function scheduleRebuild(): void {
    if (rebuildTimer) clearTimeout(rebuildTimer);
    rebuildTimer = setTimeout(refresh, OUTLINE_DEBOUNCE_MS);
  }

  // ---- the current section (FR-NAV-06)
  let currentQueued = false;
  function scheduleCurrent(): void {
    if (currentQueued) return;
    currentQueued = true;
    requestAnimationFrame(() => {
      currentQueued = false;
      updateCurrent();
    });
  }

  // What decides the current section: the first visible line (scrolling) or the cursor (it moved last).
  // Scrolling caused by a cursor move (keeping it in view) doesn't hand the decision back to the scroll.
  let driver: "scroll" | "cursor" = "scroll";
  let ignoreScrollUntil = 0;
  ws.onSelection((doc) => {
    if (doc !== cur) return;
    driver = "cursor";
    ignoreScrollUntil = performance.now() + 250;
    scheduleCurrent();
  });
  // Scrolls that follow a key press (the panes keeping the caret in view or in step with each other) are not
  // the reader scrolling: while typing, the highlighted row must not flip between the caret and the top line.
  let lastKeyAt = -1e9;
  document.addEventListener("keydown", () => (lastKeyAt = performance.now()), { capture: true, passive: true });
  function onScroll(): void {
    const now = performance.now();
    if (now > ignoreScrollUntil && now - lastKeyAt > 800) driver = "scroll";
    scheduleCurrent();
  }

  function updateCurrent(): void {
    const m = modelOf(cur);
    let next: OutlineNode | null = null;
    if (m && cur && visible()) {
      const pos = driver === "cursor" ? Math.min(cur.view.state.selection.main.head, cur.view.state.doc.length) : panes.topPos();
      const idx = currentHeadingIndex(m.headings, pos);
      next = idx >= 0 ? m.nodes[idx] : null;
      // Hidden by a fold or the filter: the nearest ancestor that is listed shows it.
      while (next && !rowIndex.has(next)) next = next.parent;
    }
    if (next === current) return; // nothing changed: no DOM work
    current = next;
    if (next) {
      const i = rowIndex.get(next)!;
      const before = tree.scrollTop;
      ensureRowVisible(i);
      if (tree.scrollTop === before) paint();
    } else paint();
  }

  // ---- jumping, folding
  function jump(node: OutlineNode, focusDoc: boolean): void {
    if (!cur) return;
    panes.jumpTo(cur, node.h.from, { flash: true });
    current = node;
    driver = "scroll"; // the jump put the heading at the top
    ignoreScrollUntil = 0;
    paint();
    if (focusDoc) {
      if (cur.mode === "rendered") cur.rendered.el.focus({ preventScroll: true });
      else cur.view.focus();
    }
  }

  function setFolded(keys: Set<string>): void {
    if (!cur) return;
    cur.fold.outline.clear();
    for (const k of keys) cur.fold.outline.add(k);
    ws.saveSession();
    render(false);
    updateCurrent();
  }

  function toggleNode(node: OutlineNode, want?: boolean): void {
    if (!cur || !node.children.length) return;
    const set = cur.fold.outline;
    const fold = want ?? !set.has(node.key);
    if (fold === set.has(node.key)) return;
    if (fold) set.add(node.key);
    else set.delete(node.key);
    ws.saveSession();
    render(false);
    updateCurrent();
  }

  collapseBtn.addEventListener("click", () => {
    const m = modelOf(cur);
    if (m) setFolded(collapseAllKeys(m.nodes));
  });
  expandBtn.addEventListener("click", () => setFolded(new Set()));
  levelSel.addEventListener("change", () => {
    const m = modelOf(cur);
    const n = Number(levelSel.value);
    levelSel.value = "";
    if (m && n >= 1 && n <= 6) setFolded(expandToLevelKeys(m.nodes, n));
  });

  // ---- mouse
  tree.addEventListener("click", (e) => {
    const rowEl = (e.target as Element).closest<HTMLElement>(".ol-row");
    if (!rowEl) return;
    const i = Number(rowEl.dataset.index);
    const r = rows[i];
    if (!r) return;
    cursor = i;
    if ((e.target as Element).closest("[data-toggle]")) toggleNode(r.node);
    else jump(r.node, true);
  });

  // ---- keyboard: Up/Down move, Left/Right fold and unfold, Enter jumps
  // No repaint on focus: replacing the rows between the mouse press and release would lose the click.
  const markFocused = () => {
    for (const r of win.children) (r as HTMLElement).classList.toggle("focused", Number((r as HTMLElement).dataset.index) === cursor);
  };
  tree.addEventListener("focus", () => {
    if (cursor < 0 && rows.length) cursor = current ? (rowIndex.get(current) ?? 0) : 0;
    markFocused();
  });
  tree.addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.altKey || e.metaKey || !rows.length) return;
    const r = rows[cursor];
    let handled = true;
    switch (e.key) {
      case "ArrowDown":
        cursor = Math.min(rows.length - 1, cursor + 1);
        break;
      case "ArrowUp":
        cursor = Math.max(0, cursor - 1);
        break;
      case "Home":
        cursor = 0;
        break;
      case "End":
        cursor = rows.length - 1;
        break;
      case "ArrowRight":
        if (r && r.node.children.length) {
          if (cur?.fold.outline.has(r.node.key) && !filter.value.trim()) toggleNode(r.node, false);
          else if (cursor + 1 < rows.length) cursor++;
        }
        break;
      case "ArrowLeft":
        if (r) {
          if (r.node.children.length && !cur?.fold.outline.has(r.node.key) && !filter.value.trim()) toggleNode(r.node, true);
          else if (r.node.parent && rowIndex.has(r.node.parent)) cursor = rowIndex.get(r.node.parent)!;
        }
        break;
      case "Enter":
      case " ":
        if (r) jump(r.node, false);
        break;
      default:
        handled = false;
    }
    if (!handled) return;
    e.preventDefault();
    if (cursor >= 0) ensureRowVisible(cursor);
    paint();
  });

  // ---- filter (FR-NAV-08)
  filter.addEventListener("input", () => {
    cursor = -1;
    render(true);
    updateCurrent();
  });
  filter.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (filter.value) {
        filter.value = "";
        cursor = -1;
        render(true);
        updateCurrent();
        // The current section is brought back into view.
        if (current) ensureRowVisible(rowIndex.get(current) ?? 0);
        paint();
      }
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      tree.focus();
    }
  });

  // ---- visibility and width (FR-NAV-07)
  const syncVisible = () => {
    const v = visible();
    toggleBtn.setAttribute("aria-pressed", String(v));
    toggleBtn.classList.toggle("active", v);
    resizer.hidden = !v;
    if (v) refresh();
  };
  toggleBtn.addEventListener("click", () => toggle());
  function toggle(): void {
    settings.set("outline.visible", !visible());
  }
  settings.onChange("outline.visible", syncVisible);

  resizer.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    resizer.setPointerCapture(e.pointerId);
    resizer.classList.add("dragging");
    const left = root.getBoundingClientRect().left;
    const clamp = (x: number) => Math.round(Math.min(window.innerWidth * 0.5, Math.max(MIN_WIDTH, x - left)));
    const move = (ev: PointerEvent) => layout.root.style.setProperty("--outline-width", `${clamp(ev.clientX)}px`);
    const up = (ev: PointerEvent) => {
      resizer.removeEventListener("pointermove", move);
      resizer.removeEventListener("pointerup", up);
      resizer.removeEventListener("pointercancel", up);
      resizer.classList.remove("dragging");
      settings.set("outline.width", clamp(ev.clientX));
    };
    resizer.addEventListener("pointermove", move);
    resizer.addEventListener("pointerup", up);
    resizer.addEventListener("pointercancel", up);
  });

  // ---- following the workspace
  ws.onChange(() => {
    const doc = ws.active ?? null;
    if (doc !== cur) {
      cur = doc;
      cursor = -1;
      current = null;
      driver = "scroll";
      refresh(true);
      return;
    }
    if (!doc || !visible()) return;
    if (models.get(doc)?.text !== doc.view.state.doc) scheduleRebuild();
    else scheduleCurrent();
  });
  // Scrolling in any pane (the editor and the rendered pane both scroll inside #content).
  layout.content.addEventListener("scroll", onScroll, { capture: true, passive: true });
  window.addEventListener("resize", () => paint());

  cur = ws.active ?? null;
  syncVisible();
  refresh(true);

  return {
    rowTexts: () => rows.map((r) => r.node.h.text),
    refresh,
    stats,
    toggle,
  };
}
