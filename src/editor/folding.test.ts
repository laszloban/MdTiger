// Section folding unit tests: which range a heading folds, the fold commands, the rendered view following the folds.
// @vitest-environment jsdom

import { ensureSyntaxTree, foldable } from "@codemirror/language";
// @ts-ignore node module, no @types/node in this project
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { RenderedView } from "../render/view";
import { createEditorState, createEditorView } from "./createEditor";
import { foldAllSections, foldedList, foldSectionAt, sectionAt, sectionsOf, toggleSectionOfHeading, unfoldAllSections, unfoldSectionAt } from "./folding";

const DOC = "# A\n\nintro\n\n## B\n\nbody b\n\n### C\n\nbody c\n\n## D\n\nbody d\n\n# E\n\nend\n";

function viewOf(text: string) {
  const v = createEditorView(createEditorState(text, "\n"));
  ensureSyntaxTree(v.state, v.state.doc.length, 5000);
  return v;
}

describe("sections", () => {
  it("run to the next heading of the same or a higher level, without the blank lines before it", () => {
    const v = viewOf(DOC);
    const s = sectionsOf(v.state);
    const text = (i: number) => v.state.sliceDoc(s[i].from, s[i].to);
    expect(s.map((x) => x.level)).toEqual([1, 2, 3, 2, 1]);
    expect(text(0)).toBe("\n\nintro\n\n## B\n\nbody b\n\n### C\n\nbody c\n\n## D\n\nbody d");
    expect(text(1)).toBe("\n\nbody b\n\n### C\n\nbody c");
    expect(text(2)).toBe("\n\nbody c");
    expect(text(4)).toBe("\n\nend");
  });

  it("an empty section cannot be folded", () => {
    expect(sectionsOf(viewOf("# A\n## B\n\ntext\n").state).map((x) => x.level)).toEqual([1, 2]);
    expect(sectionsOf(viewOf("# A\n\n# B\n\ntext\n").state).map((x) => x.level)).toEqual([1]);
  });

  it("the fold gutter asks for the section on a heading line only", () => {
    const v = viewOf(DOC);
    const line = (n: number) => v.state.doc.line(n);
    expect(foldable(v.state, line(5).from, line(5).to)).toEqual({ from: line(5).to, to: line(11).to });
    expect(foldable(v.state, line(3).from, line(3).to)).toBeNull();
  });

  it("covers a Setext heading and ignores headings in quotes", () => {
    const v = viewOf("Title\n=====\n\ntext\n\n> ## Quoted\n> more\n");
    const s = sectionsOf(v.state);
    expect(s).toHaveLength(1);
    expect(s[0].from).toBe(v.state.doc.line(2).to);
  });

  it("finds the innermost section holding a position", () => {
    const v = viewOf(DOC);
    expect(sectionAt(v.state, DOC.indexOf("body c"))?.level).toBe(3);
    expect(sectionAt(v.state, DOC.indexOf("body d"))?.level).toBe(2);
    expect(sectionAt(v.state, 0)?.level).toBe(1);
  });
});

describe("fold commands", () => {
  it("fold, unfold, fold all, unfold all", () => {
    const v = viewOf(DOC);
    const at = DOC.indexOf("body b");
    expect(foldSectionAt(v, at)).toBe(true);
    expect(foldedList(v.state)).toHaveLength(1);
    expect(foldSectionAt(v, at)).toBe(false); // folded already
    expect(unfoldSectionAt(v, at)).toBe(true);
    expect(foldedList(v.state)).toHaveLength(0);
    expect(foldAllSections(v)).toBe(true);
    expect(foldedList(v.state)).toHaveLength(5);
    expect(unfoldAllSections(v)).toBe(true);
    expect(foldedList(v.state)).toHaveLength(0);
  });

  it("unfolding at a position inside nested folds opens the outermost one", () => {
    const v = viewOf(DOC);
    foldAllSections(v);
    expect(unfoldSectionAt(v, DOC.indexOf("body c"))).toBe(true);
    expect(foldedList(v.state)).toHaveLength(4);
  });

  it("toggles by the heading's start (the chevron of the rendered view)", () => {
    const v = viewOf(DOC);
    const start = DOC.indexOf("## B");
    expect(toggleSectionOfHeading(v, start)).toBe(true);
    expect(foldedList(v.state)).toHaveLength(1);
    expect(toggleSectionOfHeading(v, start)).toBe(true);
    expect(foldedList(v.state)).toHaveLength(0);
    expect(toggleSectionOfHeading(v, 1)).toBe(false);
  });

  it("folds follow edits above them", () => {
    const v = viewOf(DOC);
    foldSectionAt(v, DOC.indexOf("body b"));
    const before = foldedList(v.state)[0];
    v.dispatch({ changes: { from: 0, insert: "xx" } });
    expect(foldedList(v.state)[0].from).toBe(before.from + 2);
  });
});

describe("rendered view", () => {
  const states = (r: RenderedView) =>
    Array.from(r.doc.children).map((e) => `${e.tagName}${e.classList.contains("folded") ? "+" : ""}${e.classList.contains("fold-hidden") ? "-" : ""}`);

  it("hides the blocks of a folded section up to the next heading of the same or a higher level", () => {
    const v = viewOf(DOC);
    const r = new RenderedView(() => v.state);
    r.renderNow();
    foldSectionAt(v, DOC.indexOf("body b"));
    r.applyFolds();
    // A, p, B (folded), p hidden, C hidden, p hidden, D, p, E, p
    expect(states(r)).toEqual(["H1", "P", "H2+", "P-", "H3-", "P-", "H2", "P", "H1", "P"]);
    unfoldAllSections(v);
    r.applyFolds();
    expect(states(r).every((s) => !/[+-]/.test(s))).toBe(true);
  });

  it("keeps a nested fold after the outer one opens, and across a re-render", () => {
    const v = viewOf(DOC);
    const r = new RenderedView(() => v.state);
    r.renderNow();
    foldAllSections(v);
    r.applyFolds();
    unfoldSectionAt(v, DOC.indexOf("intro"));
    r.applyFolds();
    expect(r.doc.querySelector("h2")?.classList.contains("folded")).toBe(true);
    r.invalidate();
    r.renderNow();
    expect(r.doc.querySelector("h2")?.classList.contains("folded")).toBe(true);
    expect(r.doc.querySelector("h1")?.classList.contains("folded")).toBe(false);
  });
});

describe("fold controls use no glyphs a font could lack", () => {
  it("every CSS `content` string and the placeholder stay in Basic Latin / Latin-1, and the stylesheet has no control characters", () => {
    const css: string = readFileSync("src/styles/base.css", "utf8"); // vitest runs from the repo root
    // eslint-disable-next-line no-control-regex
    expect(css.match(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g)).toBeNull();
    const contents = [...css.matchAll(/content:\s*"([^"]*)"/g)].map((m) => m[1]);
    expect(contents.length).toBeGreaterThan(0);
    for (const c of contents) {
      // CSS escapes (\25BE) are code points too.
      const points = [...c.replace(/\\([0-9a-fA-F]{1,6}) ?/g, (_: string, h: string) => String.fromCodePoint(parseInt(h, 16)))];
      for (const ch of points) expect(ch.codePointAt(0)!, `content "${c}"`).toBeLessThanOrEqual(0xff);
    }
  });
});
