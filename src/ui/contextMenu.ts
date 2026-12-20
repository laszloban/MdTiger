// The app's own context menu (FR-APP-07). The web engine's built-in menu (Reload, Open link in new window,
// Inspect, ...) never appears: `contextmenu` is cancelled everywhere, in every build, except Shift+right-click
// in a debug build (for Inspect). The menu shows what fits the spot: link, editor, rendered text, code block,
// image, text field. Entries run existing commands where there is one (edit.*, table.standardize), else an
// action on what was right-clicked (open or copy a link, copy a block's code, ...).

import { selectAll as cmSelectAll } from "@codemirror/commands";
import type { EditorView } from "@codemirror/view";
import type { CommandRegistry } from "../core/commands";
import type { Doc } from "../core/doc";
import { formatShortcut } from "../core/keys";
import { log } from "../core/log";
import { linkHrefAt } from "../editor/linkClick";
import { inTable } from "../editor/tables";
import { blockCode, copyPlain, selectRenderedDocument } from "../render/code";
import { classifyLink } from "../render/links";
import { isDialogOpen } from "./dialog";

// ------------------------------------------------------------------ what a spot offers (pure)

export interface MenuSpot {
  /** A link under the pointer; `href` as written in the document. */
  link?: { href: string };
  /** An image (rendered view); `src` as written. */
  image?: { src: string };
  /** A code block (rendered view). */
  codeBlock?: boolean;
  /** The source editor. */
  editor?: { selection: boolean; inTable: boolean };
  /** Text of the rendered view. */
  rendered?: { selection: boolean };
  /** A text field (find bar, settings, palette). */
  field?: { selection: boolean };
}

export interface MenuEntry {
  /** Stable id (element id suffix, tests). */
  id: string;
  label: string;
  /** A registry command it runs; entries without one run the spot's own action. */
  command?: string;
  /** Greyed out. */
  disabled?: boolean;
}

/** The entries for a spot, groups in a fixed order: link, image, code block, then the editor, rendered text or field group. Empty groups are left out. */
export function contextEntries(spot: MenuSpot): MenuEntry[][] {
  const groups: MenuEntry[][] = [];
  if (spot.link) {
    groups.push([
      { id: "link-open", label: "Open link" },
      { id: "link-copy", label: "Copy link address" },
    ]);
  }
  if (spot.image) {
    groups.push([
      { id: "image-copy", label: "Copy image address" },
      { id: "image-open", label: "Open image" },
    ]);
  }
  if (spot.codeBlock) groups.push([{ id: "code-copy", label: "Copy code" }]);
  if (spot.editor) {
    const sel = spot.editor.selection;
    const g: MenuEntry[] = [
      { id: "cut", label: "Cut", command: "edit.cut", disabled: !sel },
      { id: "copy", label: "Copy", command: "edit.copy", disabled: !sel },
      { id: "paste", label: "Paste", command: "edit.paste" },
      { id: "select-all", label: "Select all", command: "edit.selectAll" },
    ];
    // With a selection: Copy as rich text (S15, FR-EXPORT-03), right after Copy.
    if (sel) g.splice(2, 0, { id: "copy-rich", label: "Copy as rich text", command: "edit.copyRich" });
    groups.push(g);
    if (spot.editor.inTable) {
      groups.push([
        { id: "table-row-below", label: "Insert row below", command: "table.rowBelow" },
        { id: "table-col-right", label: "Insert column right", command: "table.colRight" },
        { id: "table-delete-row", label: "Delete row", command: "table.deleteRow" },
        { id: "table-delete-col", label: "Delete column", command: "table.deleteCol" },
        { id: "standardize-table", label: "Standardize table", command: "table.standardize" },
      ]);
    }
  }
  if (spot.rendered) {
    const g: MenuEntry[] = [];
    if (spot.rendered.selection) g.push({ id: "copy", label: "Copy", command: "edit.copy" });
    g.push({ id: "select-all", label: "Select all", command: "edit.selectAll" });
    groups.push(g);
  }
  if (spot.field) {
    const sel = spot.field.selection;
    groups.push([
      { id: "cut", label: "Cut", command: "edit.cut", disabled: !sel },
      { id: "copy", label: "Copy", command: "edit.copy", disabled: !sel },
      { id: "paste", label: "Paste", command: "edit.paste" },
      { id: "select-all", label: "Select all", command: "edit.selectAll" },
    ]);
  }
  return groups;
}

// ------------------------------------------------------------------ edit commands (also in the palette)

type Focused = { kind: "field"; el: HTMLInputElement | HTMLTextAreaElement } | { kind: "editor"; view: EditorView } | { kind: "rendered"; root: HTMLElement } | null;

const TEXT_INPUT = "input:not([type]), input[type=text], input[type=search], input[type=number], textarea";

export interface EditHost {
  /** The editor of the active tab, or null. */
  view(): EditorView | null;
  /** The rendered view of the active tab, or null. */
  rendered(): HTMLElement | null;
  hint(text: string): void;
  /** The clipboard text (the shell reads it: a page may not, without a permission prompt). */
  clipboardText(): Promise<string>;
  /** Pastes the clipboard's image or rich HTML into the editor (S15); false leaves the paste to plain text. */
  pasteRich?(view: EditorView): Promise<boolean>;
}

function focused(h: EditHost): Focused {
  const a = document.activeElement;
  if (a instanceof HTMLElement && a.matches(TEXT_INPUT)) return { kind: "field", el: a as HTMLInputElement };
  const view = h.view();
  if (view && (view.hasFocus || (a && view.dom.contains(a)))) return { kind: "editor", view };
  const r = h.rendered();
  if (r && a && r.contains(a)) return { kind: "rendered", root: r };
  return view ? { kind: "editor", view } : null;
}

/** Cut, Copy, Paste and Select all on whatever has the focus: the editor, the rendered view or a text field. */
export function editActions(h: EditHost) {
  const hasSelection = (): boolean => {
    const f = focused(h);
    if (f?.kind === "field") return (f.el.selectionStart ?? 0) !== (f.el.selectionEnd ?? 0);
    if (f?.kind === "editor") return !f.view.state.selection.main.empty;
    return !!getSelection() && !getSelection()!.isCollapsed;
  };
  return {
    hasSelection,
    cut(): void {
      const f = focused(h);
      if (f?.kind === "editor") f.view.focus();
      if (f?.kind === "editor" || f?.kind === "field") document.execCommand("cut");
    },
    copy(): void {
      const f = focused(h);
      if (f?.kind === "editor") f.view.focus();
      if (f) document.execCommand("copy");
    },
    /** `plain`: Paste as plain text (no HTML conversion, no image). */
    async paste(opts: { plain?: boolean } = {}): Promise<void> {
      const f = focused(h);
      if (!f || f.kind === "rendered") return;
      if (f.kind === "editor" && !opts.plain && h.pasteRich && (await h.pasteRich(f.view))) return;
      let text: string;
      try {
        text = await h.clipboardText();
      } catch (e) {
        log.warn(`paste: cannot read the clipboard: ${e}`);
        h.hint("Paste is not available from the menu here: use Ctrl+V");
        return;
      }
      log.info(`paste: ${text.length} characters from the clipboard into the ${f.kind}`);
      if (!text) {
        h.hint("The clipboard holds no text");
        return;
      }
      if (f.kind === "editor") {
        f.view.focus();
        f.view.dispatch({ ...f.view.state.replaceSelection(text), userEvent: "input.paste", scrollIntoView: true });
      } else {
        f.el.focus();
        f.el.setRangeText(text, f.el.selectionStart ?? f.el.value.length, f.el.selectionEnd ?? f.el.value.length, "end");
        f.el.dispatchEvent(new Event("input", { bubbles: true }));
      }
    },
    selectAll(): void {
      const f = focused(h);
      if (!f) return;
      if (f.kind === "editor") {
        f.view.focus();
        cmSelectAll(f.view);
      } else if (f.kind === "field") f.el.select();
      else selectRenderedDocument(f.root);
    },
  };
}

// ------------------------------------------------------------------ the menu

export interface ContextMenuDeps {
  registry: CommandRegistry;
  /** The active tab. */
  doc(): Doc | undefined;
  /** Follows a link or image target as a click would (FR-LINK-02). */
  follow(doc: Doc, href: string): void;
  hint(text: string): void;
  /** A debug build keeps the built-in menu on Shift+right-click (for Inspect). */
  debugBuild: boolean;
}

interface Opened {
  spot: MenuSpot;
  link?: string;
  image?: string;
  code?: string;
}

/** The text a link or image target stands for when copied: the target as written, or the absolute path for a local file. */
export function copyableTarget(href: string, docPath: string | null): string {
  const c = classifyLink(href, docPath);
  return c.kind === "markdown" || c.kind === "file" ? c.path : href.trim();
}

export function mountContextMenu(deps: ContextMenuDeps): { close(): void; isOpen(): boolean } {
  let menu: HTMLElement | null = null;
  let previousFocus: HTMLElement | null = null;
  /** The scroll container the menu was opened in: only scrolling it closes the menu. Other panes scroll by themselves
   *  (Split keeps the rendered side in step with the cursor a right-click moves), and that must not close it. */
  let origin: Element | null = null;

  const close = () => {
    if (!menu) return;
    menu.remove();
    menu = null;
    document.removeEventListener("keydown", onKey, true);
    document.removeEventListener("mousedown", onOutside, true);
    window.removeEventListener("blur", close);
    window.removeEventListener("scroll", onScroll, true);
    window.removeEventListener("resize", close);
    const f = previousFocus;
    previousFocus = null;
    if (f && document.activeElement !== f) f.focus?.({ preventScroll: true });
  };
  const onOutside = (e: MouseEvent) => {
    if (menu && !menu.contains(e.target as Node)) close();
  };
  const onScroll = (e: Event) => {
    if (!menu || !origin || menu.contains(e.target as Node)) return;
    if (e.target === origin || e.target === document) close();
  };
  const onKey = (e: KeyboardEvent) => {
    if (!menu) return;
    const items = [...menu.querySelectorAll<HTMLButtonElement>(".ctx-item:not(:disabled)")];
    const cur = items.findIndex((b) => b.classList.contains("active"));
    const go = (i: number) => {
      items.forEach((b, n) => b.classList.toggle("active", n === i));
      items[i]?.scrollIntoView({ block: "nearest" });
    };
    switch (e.key) {
      case "ArrowDown":
        e.preventDefault();
        e.stopPropagation();
        go(items.length ? (cur + 1) % items.length : -1);
        return;
      case "ArrowUp":
        e.preventDefault();
        e.stopPropagation();
        go(items.length ? (cur <= 0 ? items.length - 1 : cur - 1) : -1);
        return;
      case "Home":
      case "End":
        e.preventDefault();
        e.stopPropagation();
        go(e.key === "Home" ? 0 : items.length - 1);
        return;
      case "Enter":
      case " ":
        e.preventDefault();
        e.stopPropagation();
        if (cur >= 0) items[cur].click();
        return;
      case "Escape":
        e.preventDefault();
        e.stopPropagation();
        close();
        return;
      case "Shift":
      case "Control":
      case "Alt":
      case "Meta":
        return;
      default:
        close(); // any other key closes the menu and goes on to do its own thing
    }
  };

  const show = (x: number, y: number, o: Opened, scroller: Element | null = null) => {
    close();
    origin = scroller;
    const groups = contextEntries(o.spot);
    if (!groups.length) return;
    previousFocus = document.activeElement as HTMLElement | null;
    const m = document.createElement("div");
    m.id = "context-menu";
    m.className = "context-menu";
    m.setAttribute("role", "menu");
    // Nothing in the menu takes the focus or the selection from what was right-clicked.
    m.addEventListener("mousedown", (e) => e.preventDefault());
    m.addEventListener("contextmenu", (e) => e.preventDefault());
    groups.forEach((g, gi) => {
      if (gi > 0) {
        const sep = document.createElement("div");
        sep.className = "menu-separator";
        sep.setAttribute("role", "separator");
        m.append(sep);
      }
      for (const entry of g) {
        const b = document.createElement("button");
        b.type = "button";
        b.id = `ctx-${entry.id}`;
        b.className = "ctx-item menu-item";
        b.setAttribute("role", "menuitem");
        b.disabled = !!entry.disabled || (entry.command ? !deps.registry.isEnabled(entry.command) : false);
        const label = document.createElement("span");
        label.className = "menu-label";
        label.textContent = entry.label;
        b.append(label);
        const shortcut = entry.command ? deps.registry.shortcutOf(entry.command) : undefined;
        if (shortcut) {
          const k = document.createElement("span");
          k.className = "menu-shortcut";
          k.textContent = formatShortcut(shortcut);
          b.append(k);
        }
        b.addEventListener("mouseenter", () => {
          m.querySelectorAll(".ctx-item.active").forEach((a) => a.classList.remove("active"));
          if (!b.disabled) b.classList.add("active");
        });
        b.addEventListener("click", () => {
          close();
          run(entry, o);
        });
        m.append(b);
      }
    });
    document.body.append(m);
    menu = m;
    // At the pointer, moved back into the window if it would stick out.
    const r = m.getBoundingClientRect();
    m.style.left = `${Math.max(4, Math.min(x, window.innerWidth - r.width - 4))}px`;
    m.style.top = `${Math.max(4, Math.min(y, window.innerHeight - r.height - 4))}px`;
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("mousedown", onOutside, true);
    window.addEventListener("blur", close);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", close);
  };

  const run = (entry: MenuEntry, o: Opened) => {
    const doc = deps.doc();
    if (entry.command) {
      void deps.registry.run(entry.command);
      return;
    }
    switch (entry.id) {
      case "link-open":
        if (doc && o.link) deps.follow(doc, o.link);
        return;
      case "link-copy":
        if (o.link !== undefined) void copyPlain(copyableTarget(o.link, doc?.path ?? null)).then(() => deps.hint("Link address copied"));
        return;
      case "image-open":
        if (doc && o.image) deps.follow(doc, o.image);
        return;
      case "image-copy":
        if (o.image !== undefined) void copyPlain(copyableTarget(o.image, doc?.path ?? null)).then(() => deps.hint("Image address copied"));
        return;
      case "code-copy":
        if (o.code !== undefined) void copyPlain(o.code).then(() => deps.hint("Code copied"));
        return;
    }
  };

  // ---- what is at the spot
  const fieldSpot = (el: Element | null): Opened | null => {
    const f = el?.closest<HTMLInputElement>(TEXT_INPUT);
    if (!f) return null;
    return { spot: { field: { selection: (f.selectionStart ?? 0) !== (f.selectionEnd ?? 0) } } };
  };

  const editorSpot = (doc: Doc, pos: number, moveCursor: boolean): Opened => {
    const view = doc.view;
    if (moveCursor) {
      // Right-clicking inside the selection keeps it; outside, the cursor goes there first (as in VS Code).
      const inside = view.state.selection.ranges.some((r) => !r.empty && pos >= r.from && pos <= r.to);
      if (!inside) view.dispatch({ selection: { anchor: pos } });
    }
    view.focus();
    const href = linkHrefAt(view.state, pos);
    const spot: MenuSpot = { editor: { selection: !view.state.selection.main.empty, inTable: inTable(view.state) } };
    if (href !== null) spot.link = { href };
    return { spot, link: href ?? undefined };
  };

  const renderedSpot = (doc: Doc, target: Element): Opened => {
    const spot: MenuSpot = {};
    const o: Opened = { spot };
    const a = target.closest("a[href]");
    if (a && doc.rendered.el.contains(a)) {
      o.link = a.getAttribute("href") ?? "";
      spot.link = { href: o.link };
    }
    const img = target.closest<HTMLElement>(".image-placeholder");
    if (img && doc.rendered.el.contains(img) && img.dataset.src) {
      o.image = img.dataset.src;
      spot.image = { src: o.image };
    }
    const block = target.closest<HTMLElement>(".code-block");
    if (block && doc.rendered.el.contains(block)) {
      spot.codeBlock = true;
      o.code = blockCode(block);
    }
    const sel = getSelection();
    spot.rendered = { selection: !!sel && !sel.isCollapsed && !!sel.toString() };
    return o;
  };

  document.addEventListener(
    "contextmenu",
    (e) => {
      if (e.shiftKey && deps.debugBuild) return; // the built-in menu, for Inspect
      e.preventDefault();
      const target = e.target instanceof Element ? e.target : null;
      const field = fieldSpot(target);
      if (field) return show(e.clientX, e.clientY, field);
      if (isDialogOpen()) return close();
      const doc = deps.doc();
      if (!doc || !target) return close();
      if (doc.view.dom.contains(target)) {
        const pos = doc.view.posAtCoords({ x: e.clientX, y: e.clientY }, false);
        return show(e.clientX, e.clientY, editorSpot(doc, pos, true), doc.view.scrollDOM);
      }
      if (doc.rendered.el.contains(target)) return show(e.clientX, e.clientY, renderedSpot(doc, target), doc.rendered.el);
      close();
    },
    true,
  );

  // The Menu key and Shift+F10 open it at the cursor.
  document.addEventListener(
    "keydown",
    (e) => {
      if (!(e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey && !e.ctrlKey && !e.altKey))) return;
      if (menu) return;
      e.preventDefault();
      const a = document.activeElement;
      const field = a instanceof Element ? fieldSpot(a) : null;
      if (field) {
        const r = (a as HTMLElement).getBoundingClientRect();
        return show(r.left + 12, r.bottom, field);
      }
      if (isDialogOpen()) return;
      const doc = deps.doc();
      if (!doc) return;
      if (a instanceof Element && doc.view.dom.contains(a)) {
        const head = doc.view.state.selection.main.head;
        const c = doc.view.coordsAtPos(head);
        const rect = doc.view.dom.getBoundingClientRect();
        return show(c?.left ?? rect.left + 24, c?.bottom ?? rect.top + 24, editorSpot(doc, head, false), doc.view.scrollDOM);
      }
      if (a instanceof Element && doc.rendered.el.contains(a)) {
        const sel = getSelection();
        const r = sel && sel.rangeCount && !sel.isCollapsed ? sel.getRangeAt(0).getBoundingClientRect() : null;
        const pane = doc.rendered.el.getBoundingClientRect();
        const link = a.closest("a[href]") ?? a;
        return show(r ? r.left : pane.left + 24, r ? r.bottom : pane.top + 24, renderedSpot(doc, link), doc.rendered.el);
      }
    },
    true,
  );

  return { close, isOpen: () => menu !== null };
}
