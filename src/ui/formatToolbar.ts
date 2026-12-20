// The formatting group of the toolbar (FR-EDIT-07): heading dropdown, inline
// formatting, lists, table picker and rule. Every button runs a command from
// the registry, so shortcuts, palette and buttons stay one thing.
//
// - Rendered mode: all buttons are disabled with a tooltip (OI-02); the
//   decision lives in `formattingBlocker`, one function.
// - State buttons (bold, italic, lists, heading level, ...) show the pressed
//   look of the mode switch while the cursor is inside such formatting.
// - Narrow window: buttons that don't fit move into a `…` menu, last first. The
//   bar never wraps (decision S07-01).
// - A click keeps the editor's focus and selection (mousedown is not allowed
//   to move the focus).

import {
  Bold,
  Braces,
  ChevronDown,
  createElement,
  Ellipsis,
  Heading,
  type IconNode,
  Italic,
  Link,
  List,
  ListOrdered,
  ListTodo,
  Minus,
  Quote,
  SquareCode,
  Strikethrough,
  Table,
} from "lucide";
import type { CommandRegistry } from "../core/commands";
import type { Mode } from "../core/doc";
import type { EditorState } from "@codemirror/state";
import { codeBlocker, type FormatState, formatStateAt } from "../editor/formatting";
import { inTable } from "../editor/tables";
import { TABLE_EDITS } from "../editor/formatCommands";
import { formatShortcut } from "../core/keys";

/** Why formatting is unavailable right now, or null when it is available. The one place that decides. */
export function formattingBlocker(hasDoc: boolean, mode: Mode | null): string | null {
  if (!hasDoc) return "Open a document to format it";
  if (mode === "rendered") return "Switch to Source, Split or Live to edit";
  return null;
}

export interface FormatToolbarHost {
  registry: CommandRegistry;
  /** The active document's mode and editor state (null: no document). */
  current(): { mode: Mode; state: EditorState } | null;
  /** Moves the focus back into the editor. */
  focusEditor(): void;
  insertTable(cols: number, rows: number): void;
}

export interface FormatToolbar {
  /** Refreshes availability, tooltips and pressed states from the active document. */
  sync(): void;
  /** Re-measures which buttons fit (after a resize). */
  relayout(): void;
}

interface ButtonSpec {
  kind: "button";
  id: string;
  label: string;
  icon: IconNode;
  command: string;
  pressed?: (f: FormatState) => boolean;
}
interface HeadingSpec {
  kind: "heading";
}
interface TableSpec {
  kind: "table";
}
type Spec = (ButtonSpec | HeadingSpec | TableSpec) & { sepBefore?: boolean };

const SPECS: Spec[] = [
  { kind: "heading" },
  { kind: "button", id: "bold", label: "Bold", icon: Bold, command: "format.bold", pressed: (f) => f.bold },
  { kind: "button", id: "italic", label: "Italic", icon: Italic, command: "format.italic", pressed: (f) => f.italic },
  { kind: "button", id: "strike", label: "Strikethrough", icon: Strikethrough, command: "format.strike", pressed: (f) => f.strike },
  { kind: "button", id: "code", label: "Inline code", icon: Braces, command: "format.code", pressed: (f) => f.code },
  { kind: "button", id: "codeblock", label: "Code block", icon: SquareCode, command: "format.codeBlock", pressed: (f) => f.codeBlock },
  { kind: "button", id: "link", label: "Link", icon: Link, command: "format.link", pressed: (f) => f.link },
  { kind: "button", id: "bullet", label: "Bulleted list", icon: List, command: "format.bullet", pressed: (f) => f.list === "bullet", sepBefore: true },
  { kind: "button", id: "numbered", label: "Numbered list", icon: ListOrdered, command: "format.numbered", pressed: (f) => f.list === "numbered" },
  { kind: "button", id: "task", label: "Task list", icon: ListTodo, command: "format.task", pressed: (f) => f.list === "task" },
  { kind: "button", id: "quote", label: "Quote", icon: Quote, command: "format.quote", pressed: (f) => f.quote },
  { kind: "table", sepBefore: true },
  { kind: "button", id: "rule", label: "Horizontal rule", icon: Minus, command: "format.rule" },
];

const HEADING_COMMANDS = ["format.paragraph", "format.heading1", "format.heading2", "format.heading3", "format.heading4", "format.heading5", "format.heading6"];
const PICKER = 8;

function icon(node: IconNode, size = 16): SVGElement {
  return createElement(node, { width: size, height: size });
}

// ------------------------------------------------------------------ popup

let openPopup: { el: HTMLElement; anchor: HTMLElement; close(): void } | null = null;

/** Shows `content` in a floating panel under `anchor`; one panel at a time. */
function showPopup(anchor: HTMLElement, content: HTMLElement, onClose?: () => void): void {
  closePopup();
  const el = document.createElement("div");
  el.className = "fmt-popup";
  el.append(content);
  // The panel never takes the focus away from the editor, except into its own number fields.
  el.addEventListener("mousedown", (e) => {
    if (!(e.target instanceof HTMLInputElement)) e.preventDefault();
  });
  document.body.append(el);
  const r = anchor.getBoundingClientRect();
  el.style.top = `${Math.round(r.bottom + 4)}px`;
  el.style.left = `${Math.max(4, Math.min(Math.round(r.left), window.innerWidth - el.offsetWidth - 4))}px`;
  anchor.setAttribute("aria-expanded", "true");
  const outside = (e: MouseEvent) => {
    if (!el.contains(e.target as Node) && !anchor.contains(e.target as Node)) closePopup();
  };
  const key = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      closePopup();
    }
  };
  document.addEventListener("mousedown", outside, true);
  document.addEventListener("keydown", key, true);
  window.addEventListener("resize", closePopup);
  openPopup = {
    el,
    anchor,
    close() {
      document.removeEventListener("mousedown", outside, true);
      document.removeEventListener("keydown", key, true);
      window.removeEventListener("resize", closePopup);
      el.remove();
      anchor.setAttribute("aria-expanded", "false");
      openPopup = null;
      onClose?.();
    },
  };
}

function closePopup(): void {
  openPopup?.close();
}

// ------------------------------------------------------------------ the toolbar

export function mountFormatToolbar(parent: HTMLElement, host: FormatToolbarHost): FormatToolbar {
  const { registry } = host;
  const bar = document.createElement("div");
  bar.id = "format-bar";
  bar.setAttribute("role", "group");
  bar.setAttribute("aria-label", "Formatting");
  // Keep the editor's focus and selection while a button is pressed.
  bar.addEventListener("mousedown", (e) => e.preventDefault());

  const shortcutOf = (command: string) => {
    const s = registry.shortcutOf(command);
    return s ? formatShortcut(s) : "";
  };
  const run = (command: string) => {
    host.focusEditor();
    void registry.run(command);
  };

  interface Entry {
    spec: Spec;
    el: HTMLButtonElement;
    sep: HTMLElement | null;
    /** Last values written to the DOM, to skip needless updates. */
    shown: string;
  }
  const entries: Entry[] = [];

  const makeButton = (id: string, label: string): HTMLButtonElement => {
    const b = document.createElement("button");
    b.type = "button";
    b.id = `fmt-${id}`;
    b.className = "fmt-button";
    b.setAttribute("aria-label", label);
    return b;
  };

  for (const spec of SPECS) {
    let sep: HTMLElement | null = null;
    if (spec.sepBefore) {
      sep = document.createElement("span");
      sep.className = "fmt-sep";
      sep.setAttribute("aria-hidden", "true");
      bar.append(sep);
    }
    let el: HTMLButtonElement;
    if (spec.kind === "button") {
      el = makeButton(spec.id, spec.label);
      el.dataset.command = spec.command;
      el.setAttribute("aria-pressed", "false");
      el.append(icon(spec.icon));
      el.addEventListener("click", () => run(spec.command));
    } else if (spec.kind === "heading") {
      el = makeButton("heading", "Heading");
      el.classList.add("fmt-wide");
      el.setAttribute("aria-haspopup", "menu");
      el.setAttribute("aria-expanded", "false");
      const level = document.createElement("span");
      level.className = "fmt-level";
      el.append(icon(Heading), level, icon(ChevronDown, 12));
      el.addEventListener("click", () => {
        if (openPopup?.anchor === el) return closePopup();
        showPopup(el, headingMenu(closePopup));
      });
    } else {
      el = makeButton("table", "Table");
      el.classList.add("fmt-wide");
      el.setAttribute("aria-haspopup", "menu");
      el.setAttribute("aria-expanded", "false");
      el.append(icon(Table), icon(ChevronDown, 12));
      el.addEventListener("click", () => {
        if (openPopup?.anchor === el) return closePopup();
        showPopup(el, tableMenu(closePopup));
      });
    }
    bar.append(el);
    entries.push({ spec, el, sep, shown: "(not shown yet)" });
  }

  const more = makeButton("more", "More formatting");
  more.className = "fmt-button fmt-more";
  more.title = "More formatting";
  more.setAttribute("aria-haspopup", "menu");
  more.setAttribute("aria-expanded", "false");
  more.append(icon(Ellipsis));
  more.hidden = true;
  bar.append(more);
  parent.append(bar);

  // ---- menus (shared by the dropdown buttons and the overflow menu)

  function menuRow(label: string, shortcut: string, disabled: boolean, onClick: () => void, iconNode?: IconNode, pressed = false, id?: string): HTMLButtonElement {
    const b = document.createElement("button");
    b.type = "button";
    if (id) b.id = id;
    b.className = "menu-item";
    b.setAttribute("role", "menuitem");
    b.disabled = disabled;
    if (pressed) b.setAttribute("aria-checked", "true");
    const l = document.createElement("span");
    l.className = "fmt-row-label";
    if (iconNode) l.append(icon(iconNode, 14));
    l.append(document.createTextNode(label));
    b.append(l);
    if (shortcut) {
      const k = document.createElement("span");
      k.className = "menu-shortcut";
      k.textContent = shortcut;
      b.append(k);
    }
    b.addEventListener("click", onClick);
    return b;
  }

  const sepRow = () => {
    const s = document.createElement("div");
    s.className = "menu-separator";
    s.setAttribute("role", "separator");
    return s;
  };

  /** Why a command is unavailable now: no document, Rendered mode, or the cursor is in code (S07-11). */
  const blockedFor = (commandId: string): string | null => {
    const cur = host.current();
    return formattingBlocker(!!cur, cur?.mode ?? null) ?? (cur ? codeBlocker(cur.state)(commandId) : null);
  };

  function headingRows(close: () => void): HTMLElement[] {
    const off = !!blockedFor("format.paragraph");
    const cur = host.current();
    const level = cur && !off ? formatStateAt(cur.state).heading : -1;
    return HEADING_COMMANDS.map((c, i) =>
      menuRow(registry.get(c)?.label ?? c, shortcutOf(c), off, () => {
        close();
        run(c);
      }, undefined, level === i, `fmt-${c.replace("format.", "")}`),
    );
  }
  function headingMenu(close: () => void): HTMLElement {
    const m = document.createElement("div");
    m.className = "fmt-menu";
    m.id = "fmt-heading-menu";
    m.setAttribute("role", "menu");
    m.append(...headingRows(close));
    return m;
  }

  function tableRows(close: () => void): HTMLElement[] {
    const off = !!blockedFor("table.insert");
    const picker = document.createElement("div");
    picker.className = "tp";
    const label = document.createElement("div");
    label.className = "tp-label";
    label.textContent = "Insert table";
    const grid = document.createElement("div");
    grid.className = "tp-grid";
    grid.style.gridTemplateColumns = `repeat(${PICKER}, 18px)`;
    const cells: HTMLButtonElement[] = [];
    const light = (c: number, r: number) => {
      for (const b of cells) b.classList.toggle("on", +b.dataset.cols! <= c && +b.dataset.rows! <= r);
      label.textContent = c && r ? `${c} × ${r}` : "Insert table";
    };
    for (let r = 1; r <= PICKER; r++) {
      for (let c = 1; c <= PICKER; c++) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "tp-cell";
        b.tabIndex = -1;
        b.disabled = off;
        b.dataset.cols = String(c);
        b.dataset.rows = String(r);
        b.setAttribute("aria-label", `${c} columns, ${r} rows`);
        b.addEventListener("mouseenter", () => light(c, r));
        b.addEventListener("click", () => {
          close();
          host.focusEditor();
          host.insertTable(c, r);
        });
        cells.push(b);
        grid.append(b);
      }
    }
    grid.addEventListener("mouseleave", () => light(0, 0));
    const custom = document.createElement("div");
    custom.className = "tp-custom";
    const field = (id: string, name: string, value: number) => {
      const i = document.createElement("input");
      i.type = "number";
      i.id = id;
      i.min = "1";
      i.max = id.endsWith("cols") ? "50" : "500";
      i.value = String(value);
      i.setAttribute("aria-label", name);
      i.disabled = off;
      return i;
    };
    const cols = field("tp-custom-cols", "Columns", 3);
    const rows = field("tp-custom-rows", "Rows, header included", 3);
    const go = document.createElement("button");
    go.type = "button";
    go.id = "tp-custom-insert";
    go.className = "tp-go";
    go.textContent = "Insert";
    go.disabled = off;
    const insertCustom = () => {
      const c = Math.floor(+cols.value);
      const r = Math.floor(+rows.value);
      if (!(c >= 1 && r >= 1)) return;
      close();
      host.focusEditor();
      host.insertTable(c, r);
    };
    go.addEventListener("click", insertCustom);
    for (const i of [cols, rows]) {
      i.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          insertCustom();
        }
      });
    }
    const cl = document.createElement("span");
    cl.textContent = "Custom…";
    const times = document.createElement("span");
    times.textContent = "×";
    custom.append(cl, cols, times, rows, go);
    picker.append(label, grid, custom);

    const cur = host.current();
    const here = !blockedFor("table.standardize") && !!cur && inTable(cur.state);
    return [
      picker,
      sepRow(),
      menuRow("Standardize table", "", !here, () => {
        close();
        run("table.standardize");
      }, undefined, false, "fmt-standardize"),
      menuRow("Standardize all tables", "", !!blockedFor("table.standardizeAll"), () => {
        close();
        run("table.standardizeAll");
      }, undefined, false, "fmt-standardize-all"),
      ...(here && cur ? structureRows(cur.state, close) : []),
    ];
  }
  /** Rows, columns and alignment of the table under the cursor (FR-TABLE-04); only shown inside a table. The rows come
   *  with the lazily loaded table edits (S17: they are not in the startup bundle). */
  function structureRows(state: EditorState, close: () => void): HTMLElement[] {
    const box = document.createElement("div");
    void import("../editor/tableEdit").then(({ columnAlignAt, tableEditWhy }) => {
      const align = columnAlignAt(state);
      TABLE_EDITS.forEach(([edit, label], i) => {
        if (i === 0 || i === 3 || i === 6 || i === 8) box.append(sepRow());
        const id = `table.${edit}`;
        const checked = edit.startsWith("align") && align === edit.slice(5).toLowerCase();
        const b = menuRow(label, shortcutOf(id), !checked && tableEditWhy(state, edit) !== null, () => {
          close();
          run(id);
        }, undefined, checked, `fmt-table-${edit}`);
        b.classList.toggle("fmt-current", checked); // the column's alignment now
        box.append(b);
      });
    });
    return [box];
  }
  function tableMenu(close: () => void): HTMLElement {
    const m = document.createElement("div");
    m.className = "fmt-menu";
    m.id = "fmt-table-menu";
    m.setAttribute("role", "menu");
    m.append(...tableRows(close));
    return m;
  }

  // ---- overflow

  let hiddenFrom = entries.length; // entries from this index on are in the `…` menu
  function overflowMenu(close: () => void): HTMLElement {
    const m = document.createElement("div");
    m.className = "fmt-menu";
    m.id = "fmt-more-menu";
    m.setAttribute("role", "menu");
    entries.slice(hiddenFrom).forEach((e, i) => {
      if (i > 0 && e.spec.sepBefore) m.append(sepRow());
      const spec = e.spec;
      if (spec.kind === "button") {
        m.append(
          menuRow(spec.label, shortcutOf(spec.command), !!blockedFor(spec.command), () => {
            close();
            run(spec.command);
          }, spec.icon, false, `fmt-more-${spec.id}`),
        );
      } else if (spec.kind === "heading") {
        m.append(...headingRows(close));
      } else {
        m.append(...tableRows(close));
      }
    });
    return m;
  }
  more.addEventListener("click", () => {
    if (openPopup?.anchor === more) return closePopup();
    showPopup(more, overflowMenu(closePopup));
  });

  const HIDE = "fmt-hidden";
  function relayout(): void {
    closePopup();
    for (const e of entries) {
      e.el.classList.remove(HIDE);
      e.sep?.classList.remove(HIDE);
    }
    more.hidden = true;
    hiddenFrom = entries.length;
    if (!bar.isConnected || bar.clientWidth === 0) return;
    const barLeft = bar.getBoundingClientRect().left;
    const right = (e: Entry) => e.el.getBoundingClientRect().right - barLeft;
    if (right(entries[entries.length - 1]) <= bar.clientWidth) return;
    more.hidden = false;
    const avail = bar.clientWidth - more.offsetWidth - 4;
    // Measured with everything shown: hide from the right.
    const rights = entries.map(right);
    let keep = rights.findIndex((r) => r > avail);
    if (keep < 0) keep = entries.length;
    hiddenFrom = keep;
    entries.forEach((e, i) => {
      const hide = i >= keep;
      e.el.classList.toggle(HIDE, hide);
      e.sep?.classList.toggle(HIDE, hide);
    });
  }

  // ---- state

  function sync(): void {
    const cur = host.current();
    const global = formattingBlocker(!!cur, cur?.mode ?? null);
    const inCode = cur && !global ? codeBlocker(cur.state) : null;
    // The reason a button is off: the global one, else the cursor being in code.
    const whyOf = (commandId: string) => global ?? inCode?.(commandId) ?? null;
    const fs = cur && !global ? formatStateAt(cur.state) : null;
    let widthChanged = false;
    for (const e of entries) {
      const spec = e.spec;
      let key: string;
      if (spec.kind === "button") {
        const why = whyOf(spec.command);
        const pressed = !!(fs && spec.pressed?.(fs));
        key = `${why ?? ""}|${pressed}|${shortcutOf(spec.command)}`;
        if (key === e.shown) continue;
        e.el.disabled = !!why;
        e.el.title = why ?? `${spec.label}${shortcutOf(spec.command) ? ` (${shortcutOf(spec.command)})` : ""}`;
        e.el.setAttribute("aria-pressed", pressed ? "true" : "false");
      } else if (spec.kind === "heading") {
        const why = whyOf("format.paragraph");
        const level = fs?.heading ?? 0;
        key = `${why ?? ""}|${level}`;
        if (key === e.shown) continue;
        e.el.disabled = !!why;
        e.el.title = why ?? "Heading";
        e.el.setAttribute("aria-pressed", level ? "true" : "false");
        e.el.querySelector(".fmt-level")!.textContent = level ? String(level) : "";
        widthChanged = true;
      } else {
        const why = whyOf("table.insert");
        key = `${why ?? ""}`;
        if (key === e.shown) continue;
        e.el.disabled = !!why;
        e.el.title = why ?? "Table";
      }
      e.shown = key;
    }
    more.title = global ?? "More formatting";
    if (widthChanged) relayout();
  }

  if (typeof ResizeObserver !== "undefined") new ResizeObserver(() => relayout()).observe(bar);
  sync();
  return { sync, relayout };
}
