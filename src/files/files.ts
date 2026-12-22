// The Files tab of the side panel (FR-FILE-08, S20): draws the tree of model.ts as a windowed list, like the outline, and
// connects it to the workspace, the settings and the shell. Browsing only. Loaded when the tab is first shown.

import { ChevronDown, ChevronRight, ChevronsDownUp, createElement, FileText, Folder, FolderOpen, type IconNode } from "lucide";
import type { SettingsStore } from "../core/settings";
import type { AppStateStore } from "../core/state";
import type { Workspace } from "../core/workspace";
import type { Host } from "../host/host";
import { FilesModel, type FileRow } from "./model";
import { folderLabel } from "./rules";

const ROW_H = 24;
const BUFFER = 8;

export interface FilesDeps {
  pane: HTMLElement;
  host: Pick<Host, "listDir" | "watchDirs" | "onDirEvent">;
  ws: Pick<Workspace, "active" | "onChange">;
  settings: Pick<SettingsStore, "get" | "onChange">;
  state: Pick<AppStateStore, "folder" | "setFolder">;
  /** Opens a file of the tree in a tab. */
  open(path: string): Promise<void>;
  /** Puts the keyboard focus on the document. */
  focusDoc(): void;
  /** Shows the Open folder dialog. */
  pickFolder(): void;
}

export interface FilesHandle {
  /** Makes a folder the root; it stays the root for the files inside it. */
  openFolder(path: string): void;
  closeFolder(): void;
  /** The user has just opened this file (it may have been the active one already). */
  opened(path: string): void;
  /** Reads the shown folders again. */
  refresh(): void;
  /** The root and the rows now listed, all of them, not only those in the DOM (tests). */
  root(): string | null;
  rows(): readonly FileRow[];
}

function icon(node: IconNode, size = 14): SVGElement {
  return createElement(node, { width: size, height: size });
}

export function mountFiles(d: FilesDeps): FilesHandle {
  // ---- DOM
  const head = document.createElement("div");
  head.className = "files-head";
  const title = document.createElement("span");
  title.id = "files-root";
  const button = (id: string, label: string, node: IconNode, run: () => void) => {
    const b = document.createElement("button");
    b.type = "button";
    b.id = id;
    b.className = "icon-button outline-button";
    b.title = label;
    b.setAttribute("aria-label", label);
    b.append(icon(node, 16));
    b.addEventListener("click", run);
    return b;
  };
  head.append(title, button("files-open-folder", "Open folder…", FolderOpen, () => d.pickFolder()), button("files-collapse", "Collapse folders", ChevronsDownUp, () => model.collapseAll()));

  const tree = document.createElement("div");
  tree.id = "files-tree";
  tree.setAttribute("role", "tree");
  tree.setAttribute("aria-label", "Files");
  tree.tabIndex = 0;
  const spacer = document.createElement("div");
  spacer.className = "ol-spacer";
  const win = document.createElement("div");
  win.className = "ol-window";
  spacer.append(win);
  tree.append(spacer);

  const empty = document.createElement("div");
  empty.id = "files-empty";
  const emptyText = document.createElement("p");
  const emptyButton = document.createElement("button");
  emptyButton.type = "button";
  emptyButton.className = "text-button";
  emptyButton.textContent = "Open folder…";
  emptyButton.addEventListener("click", () => d.pickFolder());
  empty.append(emptyText, emptyButton);

  d.pane.replaceChildren(head, tree, empty);

  // ---- rows
  let rows: FileRow[] = [];
  /** The row the keyboard is on, by path: rows move when a folder changes on disk. */
  let cursor: string | null = null;
  const cursorIndex = () => rows.findIndex((r) => r.path === cursor);

  function render(): void {
    rows = model.rows();
    const root = model.root;
    title.textContent = root === null ? "" : folderLabel(root);
    title.title = root ?? "";
    spacer.style.height = `${rows.length * ROW_H}px`;
    tree.hidden = rows.length === 0;
    const listing = model.rootListing;
    empty.hidden = rows.length > 0 || (root !== null && !listing); // nothing while the folder is being read
    emptyText.textContent = root === null ? "No folder open" : listing?.error ? "Cannot read this folder" : "No Markdown files here";
    emptyText.title = listing?.error ?? "";
    paint();
  }

  function paint(): void {
    const first = Math.max(0, Math.floor(tree.scrollTop / ROW_H) - BUFFER);
    const last = Math.min(rows.length, Math.ceil((tree.scrollTop + tree.clientHeight) / ROW_H) + BUFFER);
    win.style.transform = `translateY(${first * ROW_H}px)`;
    const els: HTMLElement[] = [];
    for (let i = first; i < last; i++) {
      const r = rows[i];
      const row = document.createElement("div");
      row.className = "ol-row";
      row.dataset.index = String(i);
      row.setAttribute("role", "treeitem");
      row.setAttribute("aria-level", String(r.depth + 1));
      row.style.paddingLeft = `${6 + r.depth * 14}px`;
      row.title = r.error ? `${r.path}\nCannot read this folder: ${r.error}` : r.path;
      if (r.dir) row.setAttribute("aria-expanded", String(r.expanded));
      if (r.current) {
        row.classList.add("current");
        row.setAttribute("aria-selected", "true");
      }
      if (r.path === cursor) row.classList.add("focused");
      if (r.error) row.classList.add("dim");
      const chev = document.createElement("span");
      chev.className = "ol-chev";
      if (r.dir) chev.append(icon(r.expanded ? ChevronDown : ChevronRight));
      const kind = document.createElement("span");
      kind.className = "files-icon";
      kind.append(icon(r.dir ? (r.expanded ? FolderOpen : Folder) : FileText));
      const label = document.createElement("span");
      label.className = "ol-label";
      label.textContent = r.name;
      row.append(chev, kind, label);
      els.push(row);
    }
    win.replaceChildren(...els);
  }

  function ensureRowVisible(i: number): void {
    if (i < 0) return;
    const top = i * ROW_H;
    if (top < tree.scrollTop) tree.scrollTop = top;
    else if (top + ROW_H > tree.scrollTop + tree.clientHeight) tree.scrollTop = top + ROW_H - tree.clientHeight;
  }

  const model = new FilesModel(d.host, d.state.folder, (what) => {
    render();
    if (what !== "revealed") return;
    const i = rows.findIndex((r) => r.current);
    ensureRowVisible(i);
    if (i >= 0) cursor = rows[i].path;
    paint();
  });

  async function activate(r: FileRow, focusDoc: boolean): Promise<void> {
    if (r.dir) {
      model.toggle(r.path);
      return;
    }
    model.keepRoot();
    await d.open(r.path);
    // Showing a tab gives its document the focus; the keyboard stays in the tree, as in the outline.
    if (focusDoc) d.focusDoc();
    else tree.focus({ preventScroll: true });
  }

  // ---- mouse
  tree.addEventListener("scroll", () => paint(), { passive: true });
  tree.addEventListener("click", (e) => {
    const el = (e.target as Element).closest<HTMLElement>(".ol-row");
    const r = el && rows[Number(el.dataset.index)];
    if (!r) return;
    cursor = r.path;
    void activate(r, true);
    paint();
  });

  // ---- keyboard: Up/Down move, Left/Right fold and unfold, Enter opens (as in the outline)
  // No repaint on focus: replacing the rows between the mouse press and release would lose the click.
  tree.addEventListener("focus", () => {
    if (cursorIndex() < 0) cursor = (rows.find((r) => r.current) ?? rows[0])?.path ?? null;
    for (const el of win.children) el.classList.toggle("focused", rows[Number((el as HTMLElement).dataset.index)]?.path === cursor);
  });
  tree.addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.altKey || e.metaKey || !rows.length) return;
    let i = cursorIndex();
    const r = rows[i] as FileRow | undefined;
    switch (e.key) {
      case "ArrowDown":
        i = Math.min(rows.length - 1, i + 1);
        break;
      case "ArrowUp":
        i = Math.max(0, i - 1);
        break;
      case "Home":
        i = 0;
        break;
      case "End":
        i = rows.length - 1;
        break;
      case "ArrowRight":
        if (r?.dir && !r.expanded) model.toggle(r.path, true);
        else if (r?.dir && rows[i + 1]?.depth > r.depth) i++;
        break;
      case "ArrowLeft":
        if (r?.expanded) model.toggle(r.path, false);
        else if (r) {
          let p = i - 1;
          while (p >= 0 && rows[p].depth >= r.depth) p--;
          if (p >= 0) i = p;
        }
        break;
      case "Enter":
      case " ":
        if (r) void activate(r, false);
        break;
      default:
        return;
    }
    e.preventDefault();
    cursor = rows[i]?.path ?? cursor;
    ensureRowVisible(i);
    paint();
  });

  // ---- following the app
  d.host.onDirEvent((path) => model.folderChanged(path));
  d.ws.onChange(() => model.setActive(d.ws.active?.path ?? null));
  const syncShown = () => model.setShown(d.settings.get("outline.visible") && d.settings.get("panel.tab") === "files");
  d.settings.onChange("outline.visible", syncShown);
  d.settings.onChange("panel.tab", syncShown);
  new ResizeObserver(() => paint()).observe(tree);

  model.setActive(d.ws.active?.path ?? null, true);
  syncShown();

  return {
    openFolder(path) {
      d.state.setFolder(path);
      model.openFolder(path);
    },
    closeFolder() {
      d.state.setFolder(null);
      model.closeFolder();
    },
    opened: (path) => model.setActive(path, true),
    refresh: () => model.refresh(),
    root: () => model.root,
    rows: () => rows,
  };
}
