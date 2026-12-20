// Outline text from the syntax tree (S14, FR-NAV-10): the outline reads like the rendered heading.
// @vitest-environment jsdom

import { ensureSyntaxTree } from "@codemirror/language";
import { describe, expect, it } from "vitest";
import { createEditorState } from "../editor/createEditor";
import { RenderedView } from "../render/view";
import { decodeEntity, headingsFromState } from "./headings";

const stateOf = (text: string) => {
  const s = createEditorState(text, "\n");
  ensureSyntaxTree(s, s.doc.length, 5000);
  return s;
};
const texts = (text: string) => headingsFromState(stateOf(text))!.map((h) => h.text);

describe("outline heading text", () => {
  it("drops inline markup", () => {
    expect(texts("# A **b** *c* _d_ ~~e~~ `f` [g](h) ![i](j.png)\n")).toEqual(["A b c d e f g i"]);
    expect(texts("## ***both*** and __strong__\n")).toEqual(["both and strong"]);
  });

  it("keeps what code spans hold, including markup characters", () => {
    expect(texts("# The `a*b*c` and `` x`y `` case\n")).toEqual(["The a*b*c and x`y case"]);
  });

  it("handles references, autolinks, bare URLs, escapes, entities, HTML and footnotes", () => {
    const t = "# [ref][r] and [short] <http://a.b> www.x.com \\*lit\\* &amp; &#65; &#x42; &bogus; <b>bold</b>[^1]\n\n[r]: http://x\n[short]: http://y\n[^1]: note\n";
    expect(texts(t)).toEqual(["ref and short http://a.b www.x.com *lit* & A B &bogus; bold"]);
  });

  it("keeps snake_case and closing hashes are dropped", () => {
    expect(texts("## snake_case_name ##\n")).toEqual(["snake_case_name"]);
  });

  it("joins a multi-line Setext heading, also inside a quote", () => {
    expect(texts("Line **one**\nline `two`\n---\n\n> Quoted\n> heading\n> ===\n")).toEqual(["Line one line two", "Quoted heading"]);
  });

  it("equals the rendered heading's text", () => {
    const src = "# A **b** `c` [d](e) &amp; \\# x\n\n## Link [with *em*](u) and ![alt](p.png)\n";
    const state = createEditorState(src, "\n");
    const view = new RenderedView(() => state);
    expect(view.renderNow()).toBe(true);
    const rendered = Array.from(view.doc.querySelectorAll("h1,h2"), (h) => h.textContent!.replace(/\s+/g, " ").trim());
    expect(texts(src)).toEqual(rendered);
  });
});

describe("decodeEntity", () => {
  it("decodes named and numeric references", () => {
    expect(decodeEntity("&lt;")).toBe("<");
    expect(decodeEntity("&#233;")).toBe("\u00e9");
    expect(decodeEntity("&#x1F600;")).toBe("\u{1F600}");
    expect(decodeEntity("&#0;")).toBe("\ufffd");
    expect(decodeEntity("&unknown;")).toBe("&unknown;");
  });
});
