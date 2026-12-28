// The TeX math completion source (S13, FR-MD-08).

import { type Completion, CompletionContext, type CompletionResult, nextSnippetField } from "@codemirror/autocomplete";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, describe, expect, it } from "vitest";
import { createEditorState } from "./createEditor";
import { HELP_LABEL, MAX_OPTIONS, mathCompletionSource, mathContextAt, setMathCompletionHooks } from "./mathCompletion";
import { rankCommands } from "./mathCompletionList";
import { TEX_COMMANDS } from "./texCommands";

/** A state for `doc` with the cursor at the `|` (removed), fully parsed. */
function at(doc: string): { state: EditorState; pos: number } {
  const pos = doc.indexOf("|");
  const view = new EditorView({ state: createEditorState(doc.replace("|", ""), "\n") });
  const state = view.state;
  view.destroy();
  return { state, pos };
}

const complete = async (doc: string, explicit = false): Promise<CompletionResult | null> => {
  const { state, pos } = at(doc);
  return mathCompletionSource(new CompletionContext(state, pos, explicit));
};
const labels = (r: CompletionResult | null) => r?.options.map((o) => o.label) ?? [];

const views: EditorView[] = [];
afterEach(() => {
  for (const v of views.splice(0)) v.destroy();
});

/** A live view with the cursor at `|`, for applying options. */
function liveView(doc: string): EditorView {
  const pos = doc.indexOf("|");
  const view = new EditorView({ state: createEditorState(doc.replace("|", ""), "\n"), parent: document.body });
  view.dispatch({ selection: { anchor: pos } });
  views.push(view);
  return view;
}

function applyOption(view: EditorView, r: CompletionResult, label: string): void {
  const o = r.options.find((x) => x.label === label)!;
  const apply = o.apply as Completion["apply"];
  if (typeof apply === "function") apply(view, o, r.from, r.to ?? view.state.selection.main.head);
  else view.dispatch({ changes: { from: r.from, to: r.to ?? view.state.selection.main.head, insert: apply ?? o.label } });
}

describe("where the list answers", () => {
  it("inside inline, display, block and fenced math", async () => {
    expect(mathContextAt(at("a $x + \\al| y$ b").state, at("a $x + \\al| y$ b").pos)).toBe("inline");
    expect(labels(await complete("a $x + \\al| y$ b"))[0]).toBe("\\alpha");
    expect(labels(await complete("a $$x \\al|$$ b"))[0]).toBe("\\alpha");
    expect(labels(await complete("$$\n\\al|\n$$\n"))[0]).toBe("\\alpha");
    expect(labels(await complete("```math\n\\al|\n```\n"))[0]).toBe("\\alpha");
  });

  it("while a formula is being typed: $\\al with no closing dollar yet", async () => {
    expect(labels(await complete("Text $\\al|"))[0]).toBe("\\alpha");
    expect(labels(await complete("Price $5 and $\\fr|"))[0]).toBe("\\frac");
  });

  it("nowhere else", async () => {
    expect(await complete("plain \\al| text")).toBeNull();
    expect(await complete("`$\\al|$` in code")).toBeNull();
    expect(await complete("```\n$\\al|$\n```\n")).toBeNull();
    expect(await complete("```python\n\\al|\n```\n")).toBeNull();
    expect(await complete("$x$ then \\al|")).toBeNull();
    expect(await complete("costs $ \\al|")).toBeNull();
  });

  it("opens on a backslash and a letter, Ctrl+Space anywhere inside math", async () => {
    expect(await complete("$x \\|$")).toBeNull();
    expect(await complete("$x |$")).toBeNull();
    expect(labels(await complete("$x \\|$", true)).length).toBe(MAX_OPTIONS + 1);
    expect(labels(await complete("$x |$", true)).length).toBe(MAX_OPTIONS + 1);
    expect(await complete("plain |", true)).toBeNull();
  });
});

describe("the list", () => {
  it("ranks the exact prefix first, then the common ones, then alphabetically", async () => {
    const names = rankCommands("al").map((c) => c.name);
    expect(names[0]).toBe("\\alpha");
    expect(names).toContain("\\aleph");
    expect(names.indexOf("\\alpha")).toBeLessThan(names.indexOf("\\aleph"));
    // An exact match wins over longer, more common ones.
    expect(rankCommands("int")[0].name).toBe("\\int");
    expect(rankCommands("le")[0].name).toBe("\\le");
    // Capitals: \Delta for "De", \delta for "de".
    expect(rankCommands("De")[0].name).toBe("\\Delta");
    expect(rankCommands("de")[0].name).toBe("\\delta");
  });

  it("finds environments by their own name", async () => {
    expect(rankCommands("pmat")[0].name).toBe("\\begin{pmatrix}");
    expect(rankCommands("cases")[0].name).toBe("\\begin{cases}");
  });

  it("has about 250 commands, each with a description, none twice", async () => {
    expect(TEX_COMMANDS.length).toBeGreaterThan(230);
    const names = TEX_COMMANDS.map((c) => c.name);
    expect(new Set(names).size).toBe(names.length);
    for (const c of TEX_COMMANDS) expect(c.desc, c.name).toMatch(/\S/);
  });

  it("shows the description as detail and has a preview", async () => {
    const r = (await complete("$\\alp|$"))!;
    const o = r.options[0];
    expect(o).toMatchObject({ label: "\\alpha", detail: "Greek small letter alpha" });
    expect(typeof o.info).toBe("function");
  });

  it("replaces the typed word", async () => {
    const view = liveView("$\\al|$");
    const r = (await complete("$\\al|$"))!;
    applyOption(view, r, "\\alpha");
    expect(view.state.doc.toString()).toBe("$\\alpha$");
  });

  it("inserts snippets whose fields Tab moves between", async () => {
    const view = liveView("$\\fr|$");
    const r = (await complete("$\\fr|$"))!;
    applyOption(view, r, "\\frac");
    expect(view.state.doc.toString()).toBe("$\\frac{numerator}{denominator}$");
    const sel = () => view.state.sliceDoc(view.state.selection.main.from, view.state.selection.main.to);
    expect(sel()).toBe("numerator");
    expect(nextSnippetField(view)).toBe(true);
    expect(sel()).toBe("denominator");
    // Tab after the last argument leaves the braces.
    expect(nextSnippetField(view)).toBe(true);
    expect(view.state.selection.main.head).toBe("$\\frac{numerator}{denominator}".length);
  });

  it("inserts environments over lines in block math, on one line in inline math", async () => {
    const block = liveView("$$\n\\pmat|\n$$");
    applyOption(block, (await complete("$$\n\\pmat|\n$$"))!, "\\begin{pmatrix}");
    expect(block.state.doc.toString()).toMatch(/^\$\$\n\\begin\{pmatrix\}\n\s+\n\\end\{pmatrix\}\n\$\$$/);
    const inline = liveView("$\\pmat|$");
    applyOption(inline, (await complete("$\\pmat|$"))!, "\\begin{pmatrix}");
    expect(inline.state.doc.toString()).toBe("$\\begin{pmatrix}  \\end{pmatrix}$");
    // The cursor is inside.
    expect(inline.state.selection.main.head).toBe("$\\begin{pmatrix} ".length);
  });

  it("ends with the Math help row, which opens the help filtered to what was typed", async () => {
    const opened: string[] = [];
    setMathCompletionHooks({ openHelp: (q) => opened.push(q) });
    const r = (await complete("$\\fra|$"))!;
    expect(r.options[r.options.length - 1].label).toBe(HELP_LABEL);
    const view = liveView("$\\fra|$");
    applyOption(view, r, HELP_LABEL);
    expect(opened).toEqual(["fra"]);
    expect(view.state.doc.toString()).toBe("$\\fra$");
  });
});
