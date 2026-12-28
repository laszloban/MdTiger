// The math syntax of the shared parser (S13, FR-MD-06).

import { ensureSyntaxTree } from "@codemirror/language";
import { describe, expect, it } from "vitest";
import { createEditorState } from "./createEditor";
import { mathSource } from "./mathSyntax";

interface Found {
  name: string;
  text: string;
  tex: string;
  display: boolean;
  from: number;
  to: number;
}

/** Every math node of `text`, in document order. */
function maths(text: string): Found[] {
  const state = createEditorState(text, "\n");
  const tree = ensureSyntaxTree(state, state.doc.length, 5000)!;
  const out: Found[] = [];
  tree.iterate({
    enter(n) {
      if (n.name !== "InlineMath" && n.name !== "BlockMath") return undefined;
      const { tex, display } = mathSource(n.node, text);
      out.push({ name: n.name, text: text.slice(n.from, n.to), tex, display, from: n.from, to: n.to });
      return false;
    },
  });
  return out;
}

/** The names of the nodes covering `pos`, innermost first. */
function nodesAt(text: string, pos: number): string[] {
  const state = createEditorState(text, "\n");
  const tree = ensureSyntaxTree(state, state.doc.length, 5000)!;
  const names: string[] = [];
  for (let n: { name: string; parent: unknown } | null = tree.resolveInner(pos, 1); n; n = n.parent as typeof n) names.push(n.name);
  return names;
}

describe("inline math", () => {
  it("finds $…$ with its offsets and marks", () => {
    const m = maths("Euler: $e^{i\\pi} + 1 = 0$ holds.");
    expect(m).toHaveLength(1);
    expect(m[0]).toMatchObject({ name: "InlineMath", tex: "e^{i\\pi} + 1 = 0", display: false, from: 7 });
    expect(m[0].text).toBe("$e^{i\\pi} + 1 = 0$");
  });

  it("needs no space after the opening and before the closing dollar", () => {
    expect(maths("a $ x$ b")).toHaveLength(0);
    expect(maths("a $x $ b")).toHaveLength(0);
    expect(maths("a $x$ b")).toHaveLength(1);
  });

  it("leaves money amounts alone", () => {
    expect(maths("It costs $5 and $10 in total.")).toHaveLength(0);
    expect(maths("Between $5 and $10.")).toHaveLength(0);
    // A closing dollar followed by a digit is not a closing dollar.
    expect(maths("From $x$2 on")).toHaveLength(0);
  });

  it("treats \\$ as a literal dollar, outside and inside math", () => {
    expect(maths("Price \\$5 and \\$x\\$")).toHaveLength(0);
    const m = maths("Cost $\\$5 + x$ here");
    expect(m).toHaveLength(1);
    expect(m[0].tex).toBe("\\$5 + x");
  });

  it("does not cross a line end", () => {
    expect(maths("a $x\ny$ b")).toHaveLength(0);
  });

  it("keeps dollars in code spans and code blocks literal", () => {
    expect(maths("Use `$x$` here")).toHaveLength(0);
    expect(maths("```\n$x$\n$$\ny\n$$\n```\n")).toHaveLength(0);
    expect(maths("    $x$ indented code\n")).toHaveLength(0);
    // A code span that starts inside a would-be formula wins.
    expect(maths("$a `b$` c")).toHaveLength(0);
  });

  it("finds $$…$$ inside a paragraph as display math", () => {
    const m = maths("Here $$a^2 + b^2$$ is inline display.");
    expect(m).toHaveLength(1);
    expect(m[0]).toMatchObject({ name: "InlineMath", tex: "a^2 + b^2", display: true });
  });

  it("works in lists, quotes, tables and emphasis", () => {
    expect(maths("- item $x$\n- other $y$\n").map((m) => m.tex)).toEqual(["x", "y"]);
    expect(maths("> quote $\\alpha$\n").map((m) => m.tex)).toEqual(["\\alpha"]);
    expect(maths("| a | b |\n|---|---|\n| $x^2$ | $y$ |\n").map((m) => m.tex)).toEqual(["x^2", "y"]);
    expect(maths("*see $a_1$*").map((m) => m.tex)).toEqual(["a_1"]);
  });

  it("is not emphasis inside: underscores stay TeX", () => {
    const m = maths("$a_1 + b_2$ and _c_");
    expect(m[0].tex).toBe("a_1 + b_2");
    expect(nodesAt("$a_1 + b_2$ and _c_", 2)).toContain("InlineMath");
    expect(nodesAt("$a_1 + b_2$ and _c_", 2)).not.toContain("Emphasis");
  });
});

describe("block math", () => {
  it("parses $$ lines with offsets", () => {
    const src = "Text\n\n$$\nx = \\frac{a}{b}\n$$\n\nAfter\n";
    const m = maths(src);
    expect(m).toHaveLength(1);
    expect(m[0]).toMatchObject({ name: "BlockMath", tex: "x = \\frac{a}{b}", display: true, from: 6, to: 6 + "$$\nx = \\frac{a}{b}\n$$".length });
  });

  it("allows TeX on the opening and closing lines, and one-line blocks", () => {
    expect(maths("$$ a +\nb $$\n")[0]).toMatchObject({ name: "BlockMath", tex: " a +\nb " });
    expect(maths("$$x^2$$\n")[0]).toMatchObject({ name: "BlockMath", tex: "x^2" });
  });

  it("interrupts a paragraph", () => {
    const m = maths("The formula is\n$$\nE = mc^2\n$$\nand more.\n");
    expect(m).toHaveLength(1);
    expect(m[0]).toMatchObject({ name: "BlockMath", tex: "E = mc^2" });
  });

  it("works inside lists and quotes", () => {
    const list = maths("- item\n\n  $$\n  a + b\n  $$\n- next\n");
    expect(list.map((m) => [m.name, m.tex])).toEqual([["BlockMath", "a + b"]]);
    const quote = maths("> $$\n> \\sum_i x_i\n> $$\n");
    expect(quote.map((m) => [m.name, m.tex])).toEqual([["BlockMath", "\\sum_i x_i"]]);
  });

  it("runs an unclosed block to the end of its container", () => {
    expect(maths("$$\na\nb\n")[0]).toMatchObject({ name: "BlockMath", tex: "\na\nb".slice(1) });
    const q = maths("> $$\n> a\n\nafter $x$\n");
    expect(q.map((m) => [m.name, m.tex])).toEqual([
      ["BlockMath", "a"],
      ["InlineMath", "x"],
    ]);
  });

  it("is not a block when text follows the closing $$", () => {
    const m = maths("$$a$$ is the area.\n");
    expect(m).toHaveLength(1);
    expect(m[0]).toMatchObject({ name: "InlineMath", display: true, tex: "a" });
  });

  it("leaves ```math as a fenced code block", () => {
    expect(maths("```math\nx\n```\n")).toHaveLength(0);
    expect(nodesAt("```math\nx\n```\n", 9)).toContain("FencedCode");
  });
});
