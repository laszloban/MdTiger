// Outline unit tests: headings from the Lezer tree, the tree, fold keys, the filter.

import { ensureSyntaxTree } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import showcaseMd from "../../tests/fixtures/showcase.md?raw";
import { createEditorState } from "../editor/createEditor";
import {
  buildTree,
  collapseAllKeys,
  currentHeadingIndex,
  expandToLevelKeys,
  headingsFromState,
  reconcileFolds,
  sameOutline,
  visibleRows,
} from "./headings";

const lf = (s: string) => s.replaceAll(String.fromCharCode(13, 10), String.fromCharCode(10));
const stateOf = (text: string): EditorState => {
  const s = createEditorState(text, "\n");
  ensureSyntaxTree(s, s.doc.length, 5000);
  return s;
};
const texts = (text: string) => headingsFromState(stateOf(text))!.map((h) => h.text);
const tree = (text: string) => buildTree(headingsFromState(stateOf(text))!);

describe("headings", () => {
  it("reads ATX and Setext headings of all levels", () => {
    const hs = headingsFromState(stateOf("# One\n\n## Two\n\n###### Six\n\nSetext one\n===\n\nSetext two\n---\n"))!;
    expect(hs.map((h) => [h.level, h.text])).toEqual([
      [1, "One"],
      [2, "Two"],
      [6, "Six"],
      [1, "Setext one"],
      [2, "Setext two"],
    ]);
  });

  it("ignores headings in code blocks, front matter and HTML", () => {
    const text = "---\ntitle: x\n# not a heading\n---\n\n# Real\n\n```md\n# in code\n```\n\n<div>\n# in html\n</div>\n\n    # indented code\n\n## Also real\n";
    expect(texts(text)).toEqual(["Real", "Also real"]);
  });

  it("adds nothing: numbers written in the heading stay, none are invented", () => {
    expect(texts("## 4.3 Foo\n\n## Foo\n\n# 1. Intro\n")).toEqual(["4.3 Foo", "Foo", "1. Intro"]);
  });

  it("strips inline Markdown to plain text", () => {
    expect(texts("# " + "**bold** and *it* and `code` and [link](http://x.y) and ![img](a.png)" + "\n")).toEqual(["bold and it and code and link and img"]);
    expect(texts("# " + "[ref link][r] ~~gone~~ <b>html</b> \\*literal\\*" + "\n")).toEqual(["ref link gone html *literal*"]);
    expect(texts("# " + "snake_case_name and `a*b*c`" + "\n")).toEqual(["snake_case_name and a*b*c"]);
    expect(texts("# A **b** `c` [t](u)\n")).toEqual(["A b c t"]);
  });

  it("drops closing hashes and takes a multi-line Setext heading as one line", () => {
    expect(texts("## Closed ##\n\nLine one\nline two\n---\n")).toEqual(["Closed", "Line one line two"]);
  });

  it("flags headings inside quotes and lists as not top level", () => {
    const hs = headingsFromState(stateOf("# Top\n\n> ## Quoted\n\n- ### Listed\n"))!;
    expect(hs.map((h) => [h.text, h.top])).toEqual([
      ["Top", true],
      ["Quoted", false],
      ["Listed", false],
    ]);
  });

  it("reads the showcase fixture without adding digits", () => {
    const hs = headingsFromState(stateOf(lf(showcaseMd)))!;
    expect(hs.length).toBeGreaterThan(10);
    expect(hs.find((h) => h.text.startsWith("4.1"))?.text).toBe("4.1 Escaped pipes");
    expect(hs.find((h) => h.text === "Level five")).toBeTruthy();
  });

  it("gives offsets that point at the heading in the source", () => {
    const s = stateOf("intro\n\n## Two\n");
    const [h] = headingsFromState(s)!;
    expect(s.sliceDoc(h.from, h.to)).toBe("## Two");
  });
});

describe("tree", () => {
  it("nests by level and does not invent a level for a jump (H1 then H3)", () => {
    const { roots, nodes } = tree("# A\n\n### C\n\n## B\n\n# D\n");
    expect(roots.map((n) => n.h.text)).toEqual(["A", "D"]);
    expect(roots[0].children.map((n) => n.h.text)).toEqual(["C", "B"]);
    expect(nodes.map((n) => n.depth)).toEqual([1, 2, 2, 1]);
  });

  it("starts a tree at a deeper heading (H3 first) as a root", () => {
    const { roots } = tree("### Low\n\n# High\n");
    expect(roots.map((n) => n.h.text)).toEqual(["Low", "High"]);
  });
});

describe("fold keys", () => {
  const doc = "# Intro\n\n## Install\n\n### Windows\n\n### Linux\n\n## Usage\n\n# Intro\n\n## Install\n";

  it("tells equal headings apart by path and occurrence", () => {
    const keys = tree(doc).nodes.map((n) => n.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("keeps the state of every node when a paragraph is added elsewhere", () => {
    const before = tree(doc).nodes;
    const folded = new Set([before[1].key, before[0].key]);
    const after = tree(doc.replace("## Usage", "## Usage\n\nA new paragraph.")).nodes;
    expect(reconcileFolds(folded, after)).toEqual(folded);
  });

  it("renaming a heading loses only that node's state", () => {
    const before = tree(doc).nodes; // Intro, Install, Windows, Linux, Usage, Intro #2, Install #2
    const folded = new Set([before[0].key, before[1].key]);
    // Renaming a leaf: the folded nodes keep their state.
    const leaf = tree(doc.replace("### Windows", "### Win")).nodes;
    expect(reconcileFolds(folded, leaf)).toEqual(folded);
    // Renaming Install: Intro keeps its state, Install does not.
    const renamed = tree(doc.replace("## Install\n\n### Windows", "## Setup\n\n### Windows")).nodes;
    const kept = reconcileFolds(folded, renamed);
    expect(kept.has(before[0].key)).toBe(true);
    expect(kept.has(before[1].key)).toBe(false);
  });

  it("a new section starts expanded and the others keep their state", () => {
    const before = tree(doc).nodes;
    const folded = new Set([before[0].key, before[1].key]);
    const after = tree(doc.replace("## Usage", "## Brand new\n\n### Child\n\n## Usage")).nodes;
    const kept = reconcileFolds(folded, after);
    expect(kept).toEqual(folded);
    expect(kept.has(after.find((n) => n.h.text === "Brand new")!.key)).toBe(false);
  });

  it("handles duplicates by occurrence", () => {
    const before = tree("# Same\n\n## K\n\n# Same\n\n## K\n").nodes;
    expect(before[0].key).not.toBe(before[2].key);
    const after = tree("# Same\n\n## K\n").nodes;
    // The one that is left is occurrence 0 and takes the first one's key, not the removed one's.
    expect(after[0].key).toBe(before[0].key);
    expect(reconcileFolds(new Set([before[2].key]), after).size).toBe(0);
  });

  it("collapse all and expand to level", () => {
    const { nodes } = tree(doc);
    expect(collapseAllKeys(nodes).size).toBe(3); // Intro, Install, Intro #2
    expect(expandToLevelKeys(nodes, 1).size).toBe(3);
    expect([...expandToLevelKeys(nodes, 2)].every((k) => nodes.find((n) => n.key === k)!.h.level >= 2)).toBe(true);
    expect(expandToLevelKeys(nodes, 2).size).toBe(1); // only Install has children at level 2
    expect(expandToLevelKeys(nodes, 3).size).toBe(0);
  });

  it("sameOutline ignores offsets", () => {
    const a = headingsFromState(stateOf("# A\n\n## B\n"))!;
    const b = headingsFromState(stateOf("text\n\n# A\n\n## B\n"))!;
    expect(sameOutline(a, b)).toBe(true);
    expect(sameOutline(a, headingsFromState(stateOf("# A\n\n## C\n"))!)).toBe(false);
  });
});

describe("rows and filter", () => {
  const doc = "# Guide\n\n## Install\n\n### Windows install\n\n## Usage\n\n# Other\n\n## Café\n";

  it("lists folded subtrees without their children", () => {
    const { roots, nodes } = tree(doc);
    expect(visibleRows(roots, new Set(), "").map((r) => r.node.h.text)).toEqual(["Guide", "Install", "Windows install", "Usage", "Other", "Café"]);
    expect(visibleRows(roots, new Set([nodes[0].key]), "").map((r) => r.node.h.text)).toEqual(["Guide", "Other", "Café"]);
  });

  it("a filter keeps matches and their ancestors, ignoring folds", () => {
    const { roots, nodes } = tree(doc);
    const rows = visibleRows(roots, new Set([nodes[0].key]), "INSTALL");
    expect(rows.map((r) => [r.node.h.text, r.matches])).toEqual([
      ["Guide", false],
      ["Install", true],
      ["Windows install", true],
    ]);
  });

  it("is case-insensitive but accent-sensitive", () => {
    const { roots } = tree(doc);
    expect(visibleRows(roots, new Set(), "CAFÉ").map((r) => r.node.h.text)).toEqual(["Other", "Café"]);
    expect(visibleRows(roots, new Set(), "cafe")).toEqual([]);
  });

  it("finds the current heading by offset", () => {
    const hs = headingsFromState(stateOf(doc))!;
    expect(currentHeadingIndex(hs, 0)).toBe(0);
    expect(currentHeadingIndex(hs, hs[2].from + 1)).toBe(2);
    expect(currentHeadingIndex(hs, doc.length)).toBe(hs.length - 1);
    expect(currentHeadingIndex([], 5)).toBe(-1);
    expect(currentHeadingIndex(hs.slice(1), 0)).toBe(-1);
  });
});
