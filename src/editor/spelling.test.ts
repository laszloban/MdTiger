// @vitest-environment happy-dom
import { ensureSyntaxTree } from "@codemirror/language";
import { EditorView } from "@codemirror/view";
import { describe, expect, it } from "vitest";
import { createEditorState, DEFAULT_EDITOR_OPTIONS, spellSlot } from "./createEditor";
import { setSpellcheck } from "./spelling";

function view(text: string, spellcheck: boolean): EditorView {
  const state = createEditorState(text, "\n", [], DEFAULT_EDITOR_OPTIONS);
  ensureSyntaxTree(state, state.doc.length, 5000);
  const v = new EditorView({ state, parent: document.body });
  if (spellcheck) setSpellcheck(v, true, spellSlot);
  return v;
}

describe("spell checking", () => {
  it("is off by default: CodeMirror's spellcheck=false stays", () => {
    const v = view("Some text", false);
    expect(v.contentDOM.getAttribute("spellcheck")).toBe("false");
    v.destroy();
  });

  it("on: the content is checked, autocorrect and autocapitalize stay off", () => {
    const v = view("Some text", true);
    expect(v.contentDOM.getAttribute("spellcheck")).toBe("true");
    expect(v.contentDOM.getAttribute("autocorrect")).toBe("off");
    expect(v.contentDOM.getAttribute("autocapitalize")).toBe("off");
    v.destroy();
  });

  it("code, URLs and HTML are marked spellcheck=false", () => {
    const v = view("Prose with `codeword` and <span>html</span> and <https://exmaple.org>.\n\n```\nfnord()\n```\n\n[link](https://exmaple.com)\n", true);
    const off = [...v.contentDOM.querySelectorAll('[spellcheck="false"]')].map((e) => e.textContent);
    expect(off.join(" ")).toContain("codeword");
    expect(off.join(" ")).toContain("fnord()");
    expect(off.join(" ")).toContain("https://exmaple.com");
    expect(off.join(" ")).toContain("<span>");
    expect(off.join(" ")).not.toContain("Prose");
    v.destroy();
  });

  it("switches in a live editor", () => {
    const v = view("Text", false);
    setSpellcheck(v, true, spellSlot);
    expect(v.contentDOM.getAttribute("spellcheck")).toBe("true");
    setSpellcheck(v, false, spellSlot);
    expect(v.contentDOM.getAttribute("spellcheck")).toBe("false");
    v.destroy();
  });
});
