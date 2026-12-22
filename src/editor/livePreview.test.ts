// Live preview (S18): what is drawn rendered, what shows raw, entering blocks, checkboxes, and that the source is never
// changed by the decorations themselves.
// @vitest-environment jsdom

import { undo } from "@codemirror/commands";
import { ensureSyntaxTree } from "@codemirror/language";
import { EditorSelection } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { afterEach, describe, expect, it, vi } from "vitest";
import { taskToggleChange } from "../render/tasks";
import { createEditorState, createEditorView, isLivePreview, setLivePreview } from "./createEditor";
import { enterBlock, liveBlocks, renderLiveBlock, type LiveDeps } from "./livePreview";

// jsdom has no layout: give ranges empty rectangles so CodeMirror can measure (as zero) without throwing.
const rangeProto = Range.prototype as unknown as { getClientRects?: () => unknown; getBoundingClientRect?: () => unknown };
rangeProto.getClientRects ??= () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] });
rangeProto.getBoundingClientRect ??= () => ({ x: 0, y: 0, top: 0, left: 0, bottom: 0, right: 0, width: 0, height: 0 });

const views: EditorView[] = [];
afterEach(() => {
  for (const v of views.splice(0)) v.destroy();
});

function deps(view: () => EditorView, extra: Partial<LiveDeps> = {}): () => LiveDeps {
  return () => ({
    host: { fileUrl: (p: string) => `file://${p}`, log: vi.fn() },
    docPath: () => "/docs/a.md",
    toggleTask(from) {
      const change = taskToggleChange(view().state, from);
      if (!change) return false;
      view().dispatch({ changes: change, userEvent: "input.toggle-task" });
      return true;
    },
    followLink: vi.fn(),
    ...extra,
  });
}

async function live(text: string, cursor = text.length, extra: Partial<LiveDeps> = {}): Promise<EditorView> {
  const v = createEditorView(createEditorState(text, "\n"));
  document.body.append(v.dom);
  views.push(v);
  ensureSyntaxTree(v.state, v.state.doc.length, 5000);
  v.dispatch({ selection: EditorSelection.cursor(cursor) });
  await setLivePreview(v, true, deps(() => v, extra));
  return v;
}

const lines = (v: EditorView) => Array.from(v.contentDOM.querySelectorAll(".cm-line")).map((l) => l.textContent);
const at = (v: EditorView, pos: number) => v.dispatch({ selection: EditorSelection.cursor(pos) });

describe("switching", () => {
  it("is idempotent, adds the lp-on class, and never changes the text", async () => {
    const text = "# Title\n\nSome *text*.\n";
    const v = await live(text);
    expect(isLivePreview(v)).toBe(true);
    expect(v.dom.classList.contains("lp-on")).toBe(true);
    await setLivePreview(v, true, deps(() => v));
    expect(v.state.doc.toString()).toBe(text);
    await setLivePreview(v, false, deps(() => v));
    expect(isLivePreview(v)).toBe(false);
    expect(v.dom.classList.contains("lp-on")).toBe(false);
    expect(lines(v)[0]).toBe("# Title");
    expect(v.state.doc.toString()).toBe(text);
  });

  it("an editor that left Live before the module loaded stays off", async () => {
    const v = createEditorView(createEditorState("# A\n", "\n"));
    views.push(v);
    const on = setLivePreview(v, true, deps(() => v));
    await setLivePreview(v, false, deps(() => v));
    await on;
    expect(isLivePreview(v)).toBe(false);
  });
});

describe("inline layer", () => {
  it("hides heading marks off the cursor line and shows them on it", async () => {
    const v = await live("# Title\n\nbody\n");
    expect(lines(v)[0]).toBe("Title");
    expect(v.contentDOM.querySelector(".cm-line")!.classList.contains("lp-h1")).toBe(true);
    at(v, 2);
    expect(lines(v)[0]).toBe("# Title");
    // The heading style stays while it is raw.
    expect(v.contentDOM.querySelector(".cm-line")!.classList.contains("lp-h1")).toBe(true);
  });

  it("hides emphasis, code and link marks; a multi-line selection shows every line it touches raw", async () => {
    const text = "Some **bold**, *em*, ~~old~~, `code` and [a link](https://x.org) here \\*.\n\nend\n";
    const v = await live(text);
    expect(lines(v)[0]).toBe("Some bold, em, old, code and a link here *.");
    expect(v.contentDOM.querySelector(".lp-link")!.textContent).toBe("a link");
    expect(v.contentDOM.querySelector(".lp-icode")!.textContent).toBe("code");
    v.dispatch({ selection: EditorSelection.range(0, text.length) });
    expect(lines(v)[0]).toBe(text.split("\n")[0]);
  });

  it("keeps [text] without a target as text", async () => {
    const v = await live("He said [sic] it.\n\nx\n");
    expect(lines(v)[0]).toBe("He said [sic] it.");
  });

  it("draws bullets, quote bars and rules, and shows them raw on the cursor line", async () => {
    const v = await live("- one\n- two\n\n> quoted\n\n---\n\nend\n");
    expect(v.contentDOM.querySelectorAll(".lp-bullet").length).toBe(2);
    expect(lines(v)[0]).toBe(" one");
    expect(v.contentDOM.querySelector(".cm-line.lp-quote")!.textContent).toBe("quoted");
    expect(v.contentDOM.querySelector(".lp-hr")).not.toBeNull();
    at(v, 2);
    expect(lines(v)[0]).toBe("- one");
    expect(v.contentDOM.querySelectorAll(".lp-bullet").length).toBe(1);
  });

  it("draws images with the rendered view's loader, relative to the document", async () => {
    const v = await live("![a cat](img/cat.png)\n\nend\n");
    const img = v.contentDOM.querySelector<HTMLImageElement>(".lp-image img")!;
    expect(img.getAttribute("src")).toBe("file:///docs/img/cat.png");
    expect(img.alt).toBe("a cat");
  });

  it("a task checkbox toggles the marker on press, as one undo step, and the cursor stays", async () => {
    const text = "- [ ] buy milk\n- [x] done\n\nend\n";
    const v = await live(text);
    const boxes = v.contentDOM.querySelectorAll<HTMLInputElement>("input.lp-task");
    expect(boxes.length).toBe(2);
    expect(boxes[1].checked).toBe(true);
    // Task items show the checkbox, not a bullet.
    expect(v.contentDOM.querySelectorAll(".lp-bullet").length).toBe(0);
    const head = v.state.selection.main.head;
    boxes[0].dispatchEvent(new MouseEvent("mousedown", { button: 0, bubbles: true, cancelable: true }));
    expect(v.state.doc.toString()).toBe("- [x] buy milk\n- [x] done\n\nend\n");
    expect(v.state.selection.main.head).toBe(head);
    undo(v);
    expect(v.state.doc.toString()).toBe(text);
  });
});

describe("block layer", () => {
  const DOC = ["Intro", "", "| A | B |", "| - | - |", "| 1 | **2** |", "", "```js", "let x = 1;", "```", "", "```mermaid", "graph TD; A-->B", "```", "", "> [!NOTE]", "> Read this.", "", "$$", "x^2", "$$", "", "end", ""].join("\n");

  it("finds the top-level tables, code blocks, diagrams, alerts and display math", async () => {
    const v = await live(DOC);
    expect(liveBlocks(v.state).map((b) => b.kind)).toEqual(["table", "code", "mermaid", "alert", "math"]);
    for (const b of liveBlocks(v.state)) {
      expect(v.state.doc.lineAt(b.from).from).toBe(b.from);
      expect(v.state.doc.lineAt(b.to).to).toBe(b.to);
    }
  });

  it("draws them with the rendered view's renderer and decoration", async () => {
    const v = await live(DOC);
    const blocks = v.contentDOM.querySelectorAll(".lp-block");
    expect(blocks.length).toBe(5);
    expect(v.contentDOM.querySelector(".lp-block table td strong")!.textContent).toBe("2");
    expect(v.contentDOM.querySelector(".lp-block .code-block .copy-btn")).not.toBeNull();
    expect(v.contentDOM.querySelector(".lp-block .mermaid-block .mermaid-toggle")).not.toBeNull();
    expect(v.contentDOM.querySelector(".lp-block .markdown-alert-note")).not.toBeNull();
    expect(v.contentDOM.querySelector(".lp-block .math-display")!.getAttribute("data-tex")).toBe("x^2");
    // The source lines of the drawn blocks are not in the editor's DOM.
    expect(lines(v)).not.toContain("| A | B |");
  });

  it("shows a block raw (monospace lines) while the cursor is in it, and draws it again after", async () => {
    const v = await live(DOC);
    at(v, DOC.indexOf("| 1"));
    expect(lines(v)).toContain("| 1 | **2** |");
    expect(v.contentDOM.querySelectorAll(".cm-line.lp-raw").length).toBe(3);
    // No inline rules inside a raw table: the ** stay on every line, so the columns line up.
    expect(lines(v)).toContain("| 1 | **2** |");
    at(v, 0);
    expect(lines(v)).not.toContain("| 1 | **2** |");
    expect(v.contentDOM.querySelector(".lp-block table")).not.toBeNull();
  });

  it("keeps a widget's DOM when the text elsewhere changes", async () => {
    const v = await live(DOC, DOC.length);
    const table = v.contentDOM.querySelector(".lp-block-table");
    v.dispatch({ changes: { from: DOC.length, insert: "more " } });
    ensureSyntaxTree(v.state, v.state.doc.length, 5000);
    expect(v.contentDOM.querySelector(".lp-block-table")).toBe(table);
  });

  it("a press on a table cell puts the cursor in that cell's source", async () => {
    const v = await live(DOC, DOC.length);
    const cell = v.contentDOM.querySelectorAll<HTMLElement>(".lp-block td")[1];
    cell.dispatchEvent(new MouseEvent("mousedown", { button: 0, bubbles: true, cancelable: true }));
    expect(v.state.selection.main.head).toBe(DOC.indexOf("**2**"));
    expect(lines(v)).toContain("| 1 | **2** |");
  });

  it("ArrowDown above a block and ArrowUp below it enter the block", async () => {
    const v = await live(DOC, 0);
    // jsdom has no layout: the visual move leaves the line, except where the test says it is a wrapped line.
    let wrapped = false;
    vi.spyOn(v, "moveVertically").mockImplementation((r, fwd) => {
      const line = v.state.doc.lineAt(r.head);
      if (wrapped) return EditorSelection.cursor(r.head);
      return EditorSelection.cursor(fwd ? Math.min(line.to + 1, v.state.doc.length) : Math.max(line.from - 1, 0));
    });
    // "Intro", then a blank line, then the table: from the blank line, down enters the table.
    at(v, DOC.indexOf("\n") + 1);
    expect(enterBlock(true)(v)).toBe(true);
    expect(v.state.selection.main.head).toBe(DOC.indexOf("| A"));
    // From the blank line after the code block, up lands on its last line (the closing fence).
    at(v, DOC.indexOf("```\n\n```mermaid") + 4);
    expect(enterBlock(false)(v)).toBe(true);
    expect(v.state.selection.main.head).toBe(DOC.indexOf("```\n\n```mermaid"));
    // Inside a wrapped line the arrow moves within it.
    at(v, DOC.indexOf("\n") + 1);
    wrapped = true;
    expect(enterBlock(true)(v)).toBe(false);
    wrapped = false;
    // Far from any block: the arrow keeps its normal meaning.
    at(v, DOC.indexOf("end"));
    expect(enterBlock(true)(v)).toBe(false);
  });

  it("leaves an unclosed fence raw (it would swallow the rest of the document)", async () => {
    const v = await live("text\n\n```js\nlet a\n\nmore\n", 0);
    expect(liveBlocks(v.state)).toEqual([]);
  });
});

describe("renderLiveBlock", () => {
  it("renders one block with offsets relative to it", () => {
    const els = renderLiveBlock("| A |\n| - |\n| x |");
    const td = els[0].querySelector<HTMLElement>("td")!;
    expect(td.dataset.from).toBe(String("| A |\n| - |\n| ".length));
  });

  it("sanitises raw HTML inside a block as the rendered view does", () => {
    const els = renderLiveBlock('| A |\n| - |\n| <img src=x onerror="alert(1)"> |');
    expect(els[0].innerHTML).not.toMatch(/onerror/);
  });
});

describe("big documents", () => {
  it("decorates only the lines near the viewport", async () => {
    const text = Array.from({ length: 4000 }, (_, i) => `## Heading ${i}\n\nSome *text* ${i}.\n`).join("\n");
    const v = await live(text, 0);
    const decorated = v.contentDOM.querySelectorAll(".cm-line.lp-h").length;
    expect(decorated).toBeGreaterThan(0);
    expect(decorated).toBeLessThan(1000);
  });
});

describe("block window", () => {
  it("draws only the blocks near the viewport; far ones join when the view gets there", async () => {
    const table = "| A |\n| - |\n| 1 |\n";
    const filler = Array.from({ length: 6000 }, (_, i) => `Paragraph number ${i} with some words in it.\n`).join("\n");
    const text = `${table}\n${filler}\n${table}`;
    const v = await live(text, text.indexOf("Paragraph number 3 "));
    expect(liveBlocks(v.state).length).toBe(1);
    // Jump to the end (as Find or the outline would): the viewport, and with it the window, follows the cursor.
    v.dispatch({ selection: EditorSelection.cursor(text.length - table.length - 2), scrollIntoView: true });
    await new Promise((r) => setTimeout(r, 10));
    ensureSyntaxTree(v.state, v.state.doc.length, 5000);
    const kinds = liveBlocks(v.state);
    expect(kinds.some((b) => b.from > text.length - 100)).toBe(true);
  });
});
