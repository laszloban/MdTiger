// The TeX math help panel (S13, FR-MD-09): filtering, Copy, Insert inside and outside math, undo.

import { undo } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import { afterEach, describe, expect, it } from "vitest";
import { createEditorState } from "../editor/createEditor";
import { insertEntry, mountMathHelp } from "./mathHelp";
import { filterHelp, MATH_HELP, type HelpEntry } from "./mathHelpContent";

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const c of cleanup.splice(0)) c();
});

function editor(doc: string): EditorView {
  const pos = doc.indexOf("|");
  const view = new EditorView({ state: createEditorState(doc.replace("|", ""), "\n"), parent: document.body });
  view.dispatch({ selection: { anchor: pos } });
  cleanup.push(() => view.destroy());
  return view;
}

function panel(view: EditorView | null) {
  const parent = document.createElement("div");
  document.body.append(parent);
  cleanup.push(() => parent.remove());
  const copied: string[] = [];
  const status: string[] = [];
  const help = mountMathHelp({
    parent,
    insertTarget: () => view,
    typeset: async (tex) => ({ svg: `<svg data-tex="${tex}"></svg>` }),
    copy: async (t) => void copied.push(t),
    setStatus: (t) => void status.push(t),
  });
  return { help, copied, status };
}

const entry = (source: string, extra: Partial<HelpEntry> = {}): HelpEntry => ({ source, tex: source, note: "n", ...extra });

describe("content", () => {
  it("has the sections FR-MD-09 lists, in order", () => {
    expect(MATH_HELP.map((s) => s.id)).toEqual([
      "writing",
      "scripts",
      "fractions",
      "roots",
      "greek",
      "operators",
      "arrows",
      "bigops",
      "brackets",
      "functions",
      "accents",
      "fonts",
      "matrices",
      "cases",
      "aligned",
      "spacing",
      "text",
      "symbols",
      "structures",
      "mistakes",
    ]);
  });

  it("filters by source and explanation, case ignored", () => {
    const hits = filterHelp("BINOM");
    expect(hits.flatMap((s) => s.entries.map((e) => e.source))).toContain("\\binom{n}{k}");
    const byNote = filterHelp("determinant");
    expect(byNote.flatMap((s) => s.entries.map((e) => e.source)).some((s) => s.includes("vmatrix"))).toBe(true);
    expect(filterHelp("no such thing at all")).toEqual([]);
    expect(filterHelp("")).toHaveLength(MATH_HELP.length);
  });

  it("a section title match keeps the whole section", () => {
    const greek = filterHelp("greek letters").find((s) => s.id === "greek")!;
    expect(greek.entries).toHaveLength(MATH_HELP.find((s) => s.id === "greek")!.entries.length);
  });
});

describe("insert", () => {
  it("wraps in $…$ outside math", () => {
    const view = editor("Text | here");
    insertEntry(view, entry("\\frac{a}{b}"));
    expect(view.state.doc.toString()).toBe("Text $\\frac{a}{b}$ here");
    expect(view.state.selection.main.head).toBe("Text $\\frac{a}{b}$".length);
  });

  it("does not wrap inside math, or Markdown entries", () => {
    const inside = editor("$x + | y$");
    insertEntry(inside, entry("\\alpha"));
    expect(inside.state.doc.toString()).toBe("$x + \\alpha y$");
    const md = editor("|");
    insertEntry(md, entry("$a^2$", { markdown: true }));
    expect(md.state.doc.toString()).toBe("$a^2$");
  });

  it("is one undoable step", () => {
    const view = editor("A |B");
    insertEntry(view, entry("\\beta"));
    expect(view.state.doc.toString()).toBe("A $\\beta$B");
    undo(view);
    expect(view.state.doc.toString()).toBe("A B");
  });
});

describe("the panel", () => {
  it("opens with a query, filters and renders previews", async () => {
    // Without an IntersectionObserver every preview is typeset at once (happy-dom's never fires).
    const io = globalThis.IntersectionObserver;
    (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver = undefined;
    cleanup.push(() => void (globalThis.IntersectionObserver = io));
    const { help } = panel(null);
    await help.open("binom");
    expect(help.isOpen()).toBe(true);
    const filter = help.el.querySelector<HTMLInputElement>("#math-help-filter")!;
    expect(filter.value).toBe("binom");
    const sources = Array.from(help.el.querySelectorAll(".math-help-source")).map((e) => e.textContent);
    expect(sources).toContain("\\binom{n}{k}");
    await new Promise((r) => setTimeout(r, 0));
    expect(help.el.querySelector(".math-help-pic svg")).not.toBeNull();
  });

  it("Copy copies the source", async () => {
    const { help, copied } = panel(null);
    await help.open("\\binom{n}{k}");
    help.el.querySelector<HTMLButtonElement>(".math-help-copy")!.click();
    await new Promise((r) => setTimeout(r, 0));
    expect(copied).toEqual(["\\binom{n}{k}"]);
  });

  it("Insert puts the source at the cursor; disabled without an editor (Rendered mode)", async () => {
    const view = editor("x |");
    const { help } = panel(view);
    await help.open("\\binom{n}{k}");
    const insert = help.el.querySelector<HTMLButtonElement>(".math-help-insert")!;
    expect(insert.disabled).toBe(false);
    insert.click();
    expect(view.state.doc.toString()).toBe("x $\\binom{n}{k}$");

    const { help: noEditor } = panel(null);
    await noEditor.open("binom");
    expect(noEditor.el.querySelector<HTMLButtonElement>(".math-help-insert")!.disabled).toBe(true);
  });

  it("Esc and the close button hide it", async () => {
    const { help } = panel(null);
    await help.open();
    help.el.querySelector<HTMLInputElement>("#math-help-filter")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(help.isOpen()).toBe(false);
    await help.open();
    help.el.querySelector<HTMLButtonElement>("#math-help-close")!.click();
    expect(help.isOpen()).toBe(false);
  });
});
