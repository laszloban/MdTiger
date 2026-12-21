// MathJax with the real engine (S13): every command of the autocomplete list and every help example
// typesets; a bad formula gives the error box; the renderer's elements, the cache and the copy text.
// @vitest-environment jsdom

import type { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { createEditorState } from "../editor/createEditor";
import { previewTex, TEX_COMMANDS } from "../editor/texCommands";
import { MATH_HELP } from "../ui/mathHelpContent";
import { applyMath, mathSelectionText, mathTypesetCount, MathRenderer, sourceWithDelimiters, typeset } from "./math";
import { RenderedView } from "./view";

function render(text: string): { view: RenderedView; el: HTMLElement; state: EditorState } {
  const state = createEditorState(text, "\n");
  const view = new RenderedView(() => state);
  expect(view.renderNow()).toBe(true);
  return { view, el: view.doc, state };
}

describe("MathJax", () => {
  it("typesets every command of the list", { timeout: 60_000 }, async () => {
    const failed: string[] = [];
    for (const c of TEX_COMMANDS) {
      const r = await typeset(previewTex(c), true);
      if ("error" in r) failed.push(`${c.name}: ${r.error}`);
      else expect(r.svg).toMatch(/^<svg/);
    }
    expect(failed).toEqual([]);
  });

  it("typesets every help example", { timeout: 60_000 }, async () => {
    const failed: string[] = [];
    for (const s of MATH_HELP) {
      for (const e of s.entries) {
        if (e.textOnly) continue;
        const r = await typeset(e.tex, e.display ?? false);
        if ("error" in r) failed.push(`${s.title} / ${e.tex}: ${r.error}`);
      }
    }
    expect(failed).toEqual([]);
  });

  it("reports errors instead of drawing them", async () => {
    const undefinedMacro = await typeset("\\nosuchmacro x", false);
    expect(undefinedMacro).toEqual({ error: expect.stringContaining("Undefined control sequence") });
    const brace = await typeset("\\frac{a", false);
    expect(brace).toEqual({ error: expect.stringMatching(/close brace/i) });
  });

  it("keeps an inline formula as one picture (no inline line breaks)", async () => {
    const r = await typeset("e^{i\\pi} + 1 = 0", false);
    expect("svg" in r && r.svg.match(/<svg/g)?.length).toBe(1);
    expect("svg" in r && r.svg).toContain('data-latex="0"');
  });

  it("draws with currentColor, so one picture fits every theme", async () => {
    const r = await typeset("x^2", false);
    expect("svg" in r && r.svg).toContain("currentColor");
  });

  it("caches by source and display flag", async () => {
    await typeset("a+b", false);
    const n = mathTypesetCount();
    await typeset("a+b", false);
    expect(mathTypesetCount()).toBe(n);
    await typeset("a+b", true);
    expect(mathTypesetCount()).toBe(n + 1);
  });
});

describe("rendered elements", () => {
  it("emits inline, display, block and fenced math with offsets", () => {
    const src = "Inline $x^2$ and $$y$$ here.\n\n$$\n\\frac{a}{b}\n$$\n\n```math\nz\n```\n";
    const { el } = render(src);
    const inline = el.querySelector<HTMLElement>("span.math-inline")!;
    expect(inline.dataset.tex).toBe("x^2");
    expect(src.slice(+inline.dataset.from!, +inline.dataset.to!)).toBe("$x^2$");
    // `$$…$$` inside a paragraph flows with the text (#14), and copies with its two dollars.
    expect(el.querySelector("p .math-display")).toBeNull();
    const inDisplay = el.querySelector<HTMLElement>('p span.math-inline[data-dollars="2"]')!;
    expect(inDisplay.dataset.tex).toBe("y");
    expect(sourceWithDelimiters(inDisplay)).toBe("$$y$$");
    const blocks = el.querySelectorAll<HTMLElement>("div.math-display");
    expect(blocks).toHaveLength(2);
    expect(blocks[0].dataset.tex).toBe("\\frac{a}{b}");
    expect(src.slice(+blocks[0].dataset.from!, +blocks[0].dataset.to!)).toBe("$$\n\\frac{a}{b}\n$$");
    expect(blocks[1].dataset.tex).toBe("z");
    expect(blocks[1].dataset.fence).toBe("1");
  });

  it("keeps dollars in code literal and money amounts as text", () => {
    const { el } = render("`$x$` costs $5 and $10\n\n```\n$$\n```\n");
    expect(el.querySelector(".math-inline, .math-display")).toBeNull();
    expect(el.textContent).toContain("costs $5 and $10");
  });

  it("typesets near the viewport and reuses the cache on an incremental render", async () => {
    const { view, el, state } = render("A $q_1$ here.\n\nOther paragraph.\n");
    const math = new MathRenderer(view.el);
    math.decorate([el]);
    await math.prepareForPrint();
    const f = el.querySelector<HTMLElement>(".math-inline")!;
    expect(f.dataset.state).toBe("done");
    expect(f.querySelector("svg")).not.toBeNull();
    expect(f.getAttribute("role")).toBe("img");
    expect(f.getAttribute("aria-label")).toBe("q_1");
    // A second formula element with the same TeX is filled from the cache, without MathJax.
    const n = mathTypesetCount();
    const again = document.createElement("span");
    again.className = "math-inline";
    again.dataset.tex = "q_1";
    el.append(again);
    math.decorate([again]);
    expect(again.dataset.state).toBe("done");
    expect(mathTypesetCount()).toBe(n);
    expect(state.doc.length).toBeGreaterThan(0);
  });

  it("shows a broken formula's source in an error box", async () => {
    const { view, el } = render("Bad $\\frac{a$ here.\n");
    const logs: string[] = [];
    const math = new MathRenderer(view.el, (_l, m) => logs.push(m));
    math.decorate([el]);
    await math.prepareForPrint();
    const f = el.querySelector<HTMLElement>(".math-inline")!;
    expect(f.dataset.state).toBe("error");
    expect(f.classList.contains("math-error")).toBe(true);
    expect(f.textContent).toBe("$\\frac{a$");
    expect(f.title).toMatch(/^TeX error: /);
    expect(logs).toHaveLength(1);
  });
});

describe("copy", () => {
  it("copies formulas as TeX with their delimiters", () => {
    const { el } = render("Area $\\pi r^2$ of a circle.\n\n$$\nE = mc^2\n$$\n\nEnd.\n");
    for (const m of Array.from(el.querySelectorAll<HTMLElement>(".math-inline, .math-display"))) applyMath(m, { svg: "<svg></svg>" });
    const range = document.createRange();
    range.selectNodeContents(el);
    const text = mathSelectionText(range, el)!;
    expect(text).toContain("Area $\\pi r^2$ of a circle.");
    expect(text).toContain("$$E = mc^2$$");
    expect(text).toContain("End.");
  });

  it("leaves a selection without formulas to the default copy", () => {
    const { el } = render("Plain text.\n");
    const range = document.createRange();
    range.selectNodeContents(el);
    expect(mathSelectionText(range, el)).toBeNull();
  });

  it("takes the whole formula when the selection starts inside its picture", () => {
    const { el } = render("Then $x+y$ end\n");
    const f = el.querySelector<HTMLElement>(".math-inline")!;
    applyMath(f, { svg: "<svg><g><path></path></g></svg>" });
    const range = document.createRange();
    range.setStart(f.querySelector("path")!, 0);
    range.setEnd(el.querySelector("p")!.lastChild!, 4);
    expect(mathSelectionText(range, el)).toBe("$x+y$ end");
  });
});
