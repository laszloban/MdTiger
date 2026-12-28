// Paste decisions and insertion (S15, FR-EDIT-12, FR-LINK-04).

import { undo } from "@codemirror/commands";
import { ensureSyntaxTree } from "@codemirror/language";
import { EditorSelection } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { describe, expect, it } from "vitest";
import { createEditorState } from "../editor/createEditor";
import { mountClipboard } from "./clipboard";
import { forgetClipboardImplForTests, loadClipboardImpl } from "./lazy";
import { decidePaste, imageMarkdown, imageStem, inLiteralContext, insertPasted, isInline } from "./paste";

function editor(doc: string, cursor = doc.indexOf("|"), sep: "\n" | "\r\n" = "\n") {
  const text = doc.replace("|", "");
  const state = createEditorState(text, sep);
  const view = new EditorView({ state: state.update({ selection: EditorSelection.cursor(cursor) }).state, parent: document.body });
  ensureSyntaxTree(view.state, view.state.doc.length, 1000);
  return view;
}

describe("decidePaste", () => {
  const rich = "<p>a <b>b</b></p>";
  it("an image without text is an image; with text it is text", () => {
    expect(decidePaste({ text: "", html: "", hasImage: true }, false)).toEqual({ kind: "image" });
    expect(decidePaste({ text: "", html: '<img src="https://x/y.png">', hasImage: true }, false)).toEqual({ kind: "image" });
    // Excel puts a picture of the cells next to their text and HTML.
    expect(decidePaste({ text: "a\tb", html: "<table><tr><td>a</td><td>b</td></tr></table>", hasImage: true }, false).kind).toBe("markdown");
  });

  it("rich HTML becomes Markdown, plain-looking HTML and code contexts stay plain", () => {
    expect(decidePaste({ text: "a b", html: rich, hasImage: false }, false)).toEqual({ kind: "markdown", markdown: "a **b**" });
    expect(decidePaste({ text: "a b", html: rich, hasImage: false }, true)).toEqual({ kind: "plain" });
    expect(decidePaste({ text: "x", html: '<span style="color:red">x</span>', hasImage: false }, false)).toEqual({ kind: "plain" });
    expect(decidePaste({ text: "x", html: "", hasImage: false }, false)).toEqual({ kind: "plain" });
  });
});

describe("inLiteralContext", () => {
  it("is true inside fenced code, indented code, inline code and front matter", () => {
    expect(inLiteralContext(editor("```js\nlet |a\n```\n").state, 9)).toBe(true);
    const v = editor("text `co|de` more\n");
    expect(inLiteralContext(v.state, v.state.selection.main.from)).toBe(true);
    const fm = editor("---\ntitle: |x\n---\n\nbody\n");
    expect(inLiteralContext(fm.state, fm.state.selection.main.from)).toBe(true);
  });

  it("is false in text, and next to (not inside) a code block", () => {
    const v = editor("Some |text\n\n```\ncode\n```\n");
    expect(inLiteralContext(v.state, v.state.selection.main.from)).toBe(false);
    const after = editor("```\ncode\n```\n|");
    expect(inLiteralContext(after.state, after.state.selection.main.from)).toBe(false);
  });
});

describe("insertPasted", () => {
  it("inline Markdown goes in as it is", () => {
    const v = editor("ab|cd");
    insertPasted(v, "**x**");
    expect(v.state.doc.toString()).toBe("ab**x**cd");
    expect(v.state.selection.main.head).toBe(7);
  });

  it("blocks get blank lines around them, and the cursor goes after the block", () => {
    const v = editor("before|after");
    insertPasted(v, "# H\n\n- a");
    expect(v.state.doc.toString()).toBe("before\n\n# H\n\n- a\n\nafter");
    expect(v.state.selection.main.head).toBe("before\n\n# H\n\n- a".length);
    const w = editor("line\n|\nnext");
    insertPasted(w, "- a\n- b");
    expect(w.state.doc.toString()).toBe("line\n\n- a\n- b\n\nnext");
  });

  it("is one undo step and keeps the document's line breaks", () => {
    const v = editor("x|", 1, "\r\n");
    insertPasted(v, "# H\n\ntext");
    expect(v.state.doc.toString()).toBe("x\n\n# H\n\ntext");
    expect(v.state.doc.lines).toBe(5);
    undo(v);
    expect(v.state.doc.toString()).toBe("x");
  });

  it("isInline", () => {
    expect(isInline("a **b**")).toBe(true);
    expect(isInline("# H")).toBe(false);
    expect(isInline("- item")).toBe(false);
    expect(isInline("| a |")).toBe(false);
    expect(isInline("a\nb")).toBe(false);
  });
});

describe("pasted images", () => {
  it("names and links", () => {
    expect(imageStem(new Date(2026, 11, 20, 9, 5, 7))).toBe("pasted-20261220-090507");
    expect(imageMarkdown("images/pasted-1.png")).toBe("![](images/pasted-1.png)");
    expect(imageMarkdown("images/a b.png")).toBe("![](<images/a b.png>)");
  });
});

/** A paste event with the given clipboard content (jsdom has no DataTransfer). */
function pasteEvent(data: { text?: string; html?: string; image?: File }): Event {
  const e = new Event("paste", { bubbles: true, cancelable: true });
  const items = data.image ? [{ kind: "file", type: data.image.type, getAsFile: () => data.image }] : [];
  Object.defineProperty(e, "clipboardData", {
    value: { getData: (t: string) => (t === "text/plain" ? (data.text ?? "") : t === "text/html" ? (data.html ?? "") : ""), items, files: [] },
  });
  return e;
}

describe("mountClipboard: the paste listener", () => {
  async function setup(path: string | null = "/docs/a.md", loaded = true) {
    forgetClipboardImplForTests();
    if (loaded) await loadClipboardImpl();
    const v = editor("start |end");
    const saved: { path: string; stem: string; size: number }[] = [];
    const hints: string[] = [];
    const clip = mountClipboard({
      host: {
        clipboardText: async () => "",
        clipboardHtml: async () => "",
        clipboardSaveImage: async () => null,
        saveImage: async (p, bytes, stem) => {
          saved.push({ path: p, stem, size: bytes.length });
          return "images/pasted.png";
        },
      },
      editor: () => v,
      rendered: () => null,
      docPath: () => path,
      hint: (t) => hints.push(t),
    });
    return { v, saved, hints, clip };
  }

  it("converts rich HTML and leaves plain text to CodeMirror", async () => {
    const { v, clip } = await setup();
    const e = pasteEvent({ text: "bold", html: "<b>bold</b>" });
    v.contentDOM.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(true);
    expect(v.state.doc.toString()).toBe("start **bold**end");
    // Plain text: CodeMirror's own paste handles it.
    const plain = pasteEvent({ text: "x", html: "" });
    v.contentDOM.dispatchEvent(plain);
    expect(v.state.doc.toString()).toBe("start **bold**xend");
    clip.dispose();
  });

  it("saves an image next to the document and links it", async () => {
    const { v, saved, hints, clip } = await setup();
    const file = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "image.png", { type: "image/png" });
    v.contentDOM.dispatchEvent(pasteEvent({ image: file }));
    await new Promise((r) => setTimeout(r, 20));
    expect(saved).toEqual([{ path: "/docs/a.md", stem: expect.stringMatching(/^pasted-\d{8}-\d{6}$/), size: 4 }]);
    expect(v.state.doc.toString()).toBe("start ![](images/pasted.png)end");
    expect(hints).toEqual(["Image saved as images/pasted.png"]);
    clip.dispose();
  });

  it("an untitled document gets a hint, nothing is saved", async () => {
    const { v, saved, hints, clip } = await setup(null);
    const file = new File([new Uint8Array([1])], "image.png", { type: "image/png" });
    v.contentDOM.dispatchEvent(pasteEvent({ image: file }));
    expect(saved).toEqual([]);
    expect(hints).toEqual(["Save the document first to paste an image"]);
    expect(v.state.doc.toString()).toBe("start end");
    clip.dispose();
  });

  it("before the clipboard code is loaded, the paste is cancelled at once and finished once it is there", async () => {
    const { v, clip } = await setup("/docs/a.md", false);
    const rich = pasteEvent({ text: "bold", html: "<b>bold</b>" });
    v.contentDOM.dispatchEvent(rich);
    expect(rich.defaultPrevented).toBe(true);
    await loadClipboardImpl();
    await new Promise((r) => setTimeout(r, 0));
    expect(v.state.doc.toString()).toBe("start **bold**end");
    // Colour-only HTML: cancelled too (the converter decides), then pasted as plain text.
    forgetClipboardImplForTests();
    const plainish = pasteEvent({ text: "x(1)", html: '<span style="color:red">x(1)</span>' });
    v.contentDOM.dispatchEvent(plainish);
    expect(plainish.defaultPrevented).toBe(true);
    await loadClipboardImpl();
    await new Promise((r) => setTimeout(r, 0));
    expect(v.state.doc.toString()).toBe("start **bold**x(1)end");
    clip.dispose();
  });
});
