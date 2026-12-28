// The TeX math help (S13, FR-MD-09): a non-modal panel on the right of the editor area, so the window keeps
// working while it is open (read and type at the same time). Opened by the command `help.math`, the main
// menu and the last row of the math autocomplete; Esc (inside the panel) or the close button hides it.
//
// Each entry shows its TeX source, the rendered result (MathJax, typeset when the panel shows it) and one
// line of explanation, with Copy and, in Source and Split, Insert: one undoable transaction at the cursor,
// wrapped in `$…$` when the cursor is not inside math already.

import type { EditorView } from "@codemirror/view";
import { createElement, X } from "lucide";
import { mathContextAt } from "../editor/mathCompletion";
import type { HelpEntry } from "./mathHelpContent";

// The content (about 15 kB of data) is loaded the first time the panel opens, not at startup (NFR-01).
type Content = typeof import("./mathHelpContent");
let content: Promise<Content> | null = null;

export interface MathHelpDeps {
  /** Where the panel goes: the row that holds the outline and the editor column (`#main`). */
  parent: HTMLElement;
  /** The editor to insert into; null when there is none, or it is not shown (Rendered mode). */
  insertTarget(): EditorView | null;
  typeset(tex: string, display: boolean): Promise<{ svg: string } | { error: string }>;
  copy(text: string): Promise<void>;
  setStatus(text: string): void;
}

export interface MathHelp {
  /** Opens the panel (or keeps it open) with `query` in its filter box, and focuses the box. Resolves when the entries are drawn. */
  open(query?: string): Promise<void>;
  close(): void;
  toggle(): void;
  isOpen(): boolean;
  readonly el: HTMLElement;
}

/** The text Insert puts at `pos`: the entry's source, wrapped in `$…$` unless it is Markdown already or the cursor is inside math. */
export function insertText(view: Pick<EditorView, "state">, pos: number, entry: HelpEntry): string {
  if (entry.markdown || mathContextAt(view.state, pos)) return entry.source;
  return `$${entry.source}$`;
}

/** Inserts an entry at the main cursor (replacing the selection) as one transaction. */
export function insertEntry(view: EditorView, entry: HelpEntry): void {
  const { from, to } = view.state.selection.main;
  const text = insertText(view, from, entry);
  view.dispatch({
    changes: { from, to, insert: text },
    selection: { anchor: from + text.length },
    scrollIntoView: true,
    userEvent: "input.paste",
  });
}

export function mountMathHelp(deps: MathHelpDeps): MathHelp {
  const panel = document.createElement("aside");
  panel.id = "math-help";
  panel.hidden = true;
  panel.setAttribute("aria-label", "TeX math help");

  const head = document.createElement("div");
  head.className = "math-help-head";
  const title = document.createElement("div");
  title.className = "math-help-title";
  title.textContent = "TeX math help";
  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.id = "math-help-close";
  closeBtn.className = "icon-button";
  closeBtn.title = "Close (Esc)";
  closeBtn.setAttribute("aria-label", "Close the TeX math help");
  closeBtn.append(createElement(X, { width: 16, height: 16 }));
  head.append(title, closeBtn);

  const filter = document.createElement("input");
  filter.type = "search";
  filter.id = "math-help-filter";
  filter.placeholder = "Filter";
  filter.setAttribute("aria-label", "Filter the TeX math help");
  filter.spellcheck = false;
  const filterRow = document.createElement("div");
  filterRow.className = "math-help-filter-row";
  filterRow.append(filter);

  const body = document.createElement("div");
  body.id = "math-help-body";
  body.tabIndex = -1;
  panel.append(head, filterRow, body);
  deps.parent.append(panel);

  /** Entries by their element, for the buttons. */
  const entries = new WeakMap<HTMLElement, HelpEntry>();
  let observer: IntersectionObserver | null = null;

  const draw = (el: HTMLElement) => {
    const entry = entries.get(el.closest<HTMLElement>(".math-help-entry")!);
    if (!entry || el.dataset.state) return;
    el.dataset.state = "rendering";
    void deps.typeset(entry.tex, entry.display ?? false).then((r) => {
      if ("svg" in r) el.innerHTML = r.svg;
      else {
        el.textContent = entry.tex;
        el.classList.add("math-error");
        el.title = `TeX error: ${r.error}`;
      }
      el.dataset.state = "done";
    });
  };

  const refreshInsert = () => {
    const can = deps.insertTarget() !== null;
    for (const b of Array.from(body.querySelectorAll<HTMLButtonElement>(".math-help-insert"))) {
      b.disabled = !can;
      b.title = can ? "Insert at the cursor" : "Switch to Source, Split or Live to insert";
    }
  };

  /** Draws the entries that match the filter; resolves when they are in the panel. */
  let drawn: Promise<void> = Promise.resolve();
  const render = (): Promise<void> => {
    content ??= import("./mathHelpContent");
    return (drawn = content.then(renderWith));
  };
  const renderWith = ({ filterHelp }: Content) => {
    observer?.disconnect();
    observer =
      typeof IntersectionObserver === "undefined"
        ? null
        : new IntersectionObserver(
            (es) => {
              for (const e of es) {
                if (!e.isIntersecting) continue;
                observer?.unobserve(e.target);
                draw(e.target as HTMLElement);
              }
            },
            { root: body, rootMargin: "400px 0px" },
          );
    body.replaceChildren();
    const sections = filterHelp(filter.value);
    if (!sections.length) {
      const none = document.createElement("p");
      none.className = "math-help-none";
      none.textContent = "Nothing matches the filter.";
      body.append(none);
      return;
    }
    for (const s of sections) {
      const sec = document.createElement("section");
      sec.className = "math-help-section";
      sec.dataset.section = s.id;
      const h = document.createElement("h3");
      h.textContent = s.title;
      sec.append(h);
      if (s.intro) {
        const p = document.createElement("p");
        p.className = "math-help-intro";
        p.textContent = s.intro;
        sec.append(p);
      }
      for (const entry of s.entries) {
        const row = document.createElement("div");
        row.className = "math-help-entry";
        entries.set(row, entry);
        const src = document.createElement("code");
        src.className = "math-help-source";
        src.textContent = entry.source;
        const pic = document.createElement("div");
        pic.className = "math-help-pic";
        if (entry.textOnly) pic.hidden = true;
        const note = document.createElement("div");
        note.className = "math-help-note";
        note.textContent = entry.note;
        const actions = document.createElement("div");
        actions.className = "math-help-actions";
        const copy = document.createElement("button");
        copy.type = "button";
        copy.className = "math-help-copy";
        copy.textContent = "Copy";
        copy.title = "Copy the source";
        const insert = document.createElement("button");
        insert.type = "button";
        insert.className = "math-help-insert";
        insert.textContent = "Insert";
        actions.append(copy, insert);
        row.append(src, pic, note, actions);
        sec.append(row);
        if (!entry.textOnly) {
          if (observer) observer.observe(pic);
          else draw(pic);
        }
      }
      body.append(sec);
    }
    refreshInsert();
  };

  const open = (query?: string): Promise<void> => {
    panel.hidden = false;
    filter.focus();
    if (query !== undefined && query !== filter.value) {
      filter.value = query;
      void render();
    } else if (!body.firstChild) void render();
    else refreshInsert();
    filter.select();
    return drawn;
  };
  const close = () => {
    if (panel.hidden) return;
    const hadFocus = panel.contains(document.activeElement);
    panel.hidden = true;
    if (hadFocus) deps.insertTarget()?.focus();
  };

  let filterTimer: ReturnType<typeof setTimeout> | null = null;
  filter.addEventListener("input", () => {
    if (filterTimer) clearTimeout(filterTimer);
    filterTimer = setTimeout(() => void render(), 80);
  });
  closeBtn.addEventListener("click", close);
  panel.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  });
  // The mode may have changed since the panel was drawn (Insert works in Source and Split only).
  panel.addEventListener("pointerenter", refreshInsert);
  panel.addEventListener("focusin", refreshInsert);
  body.addEventListener("click", (e) => {
    const btn = (e.target as Element | null)?.closest<HTMLButtonElement>("button");
    const row = btn?.closest<HTMLElement>(".math-help-entry");
    const entry = row ? entries.get(row) : undefined;
    if (!btn || !entry) return;
    if (btn.classList.contains("math-help-copy")) {
      void deps.copy(entry.source).then(() => deps.setStatus("Copied the TeX source"));
    } else if (btn.classList.contains("math-help-insert")) {
      const view = deps.insertTarget();
      if (!view) {
        deps.setStatus("Switch to Source, Split or Live to insert");
        return;
      }
      insertEntry(view, entry);
      view.focus();
    }
  });

  return {
    el: panel,
    open,
    close,
    toggle: () => void (panel.hidden ? open() : close()),
    isOpen: () => !panel.hidden,
  };
}
