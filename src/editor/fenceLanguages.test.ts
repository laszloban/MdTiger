import { CompletionContext } from "@codemirror/autocomplete";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { describe, expect, it } from "vitest";
import { createEditorState } from "./createEditor";
import { fenceCompletionSource, fenceInfoAt, fenceLanguages, isKnownLanguage, languageFor, matchFenceLanguages } from "./fenceLanguages";

/** A state whose cursor is at the `|` in `doc` (the bar is removed). The syntax tree is parsed in full. */
function at(doc: string): { state: EditorState; pos: number } {
  const pos = doc.indexOf("|");
  const text = doc.replace("|", "");
  const state = createEditorState(text, "\n");
  // The tests read the parse tree: make sure it is complete.
  const view = new EditorView({ state });
  const done = view.state;
  view.destroy();
  return { state: done, pos };
}

const complete = (doc: string) => {
  const { state, pos } = at(doc);
  return fenceCompletionSource(new CompletionContext(state, pos, true));
};

describe("resolving a tag", () => {
  it("c#, csharp and cs are the same language, C#", () => {
    expect(languageFor("c#")?.name).toBe("C#");
    expect(languageFor("csharp")?.name).toBe("C#");
    expect(languageFor("cs")?.name).toBe("C#");
  });

  it("an unknown tag is no language, mermaid counts as known", () => {
    expect(languageFor("klingon")).toBeNull();
    expect(isKnownLanguage("klingon")).toBe(false);
    expect(isKnownLanguage("mermaid")).toBe(true);
    expect(isKnownLanguage("Mermaid")).toBe(true);
    expect(isKnownLanguage("python")).toBe(true);
  });
});

describe("the language list", () => {
  const tags = (q = "") => matchFenceLanguages(q).map((l) => l.tag);

  it("has every language of FR-CODE-01 (by the tags documents use)", () => {
    const wanted = ["csharp", "powershell", "bash", "sh", "python", "javascript", "typescript", "json", "yaml", "xml", "html", "css", "sql", "dockerfile", "ini", "toml", "diff", "markdown"];
    for (const t of wanted) {
      const l = matchFenceLanguages(t).find((x) => x.tag === t || x.search.map((s) => s.toLowerCase()).includes(t));
      expect(l, t).toBeDefined();
      // What the list inserts is what the highlighter resolves to the same language.
      expect(languageFor(l!.tag)?.name, `${t} -> ${l!.tag}`).toBe(languageFor(t)?.name);
    }
  });

  it("every entry inserts a tag the highlighter resolves to that very language", () => {
    for (const l of fenceLanguages()) {
      if (l.tag === "mermaid" || l.tag === "math") continue; // drawn by the app, no highlighter
      expect(languageFor(l.tag)?.name, l.tag).toBe(l.name);
    }
  });

  it("shows C# as csharp, with its other spellings", () => {
    const cs = fenceLanguages().find((l) => l.name === "C#")!;
    expect(cs.tag).toBe("csharp");
    expect(cs.aliases).toEqual(expect.arrayContaining(["cs", "c#"]));
  });

  it("finds a language by its tag, name, alias or file extension, best match first", () => {
    expect(tags("cs")[0]).toBe("csharp");
    expect(tags("py")).toContain("python");
    expect(tags("pwsh")[0]).toBe("powershell");
    expect(tags("yml")).toContain("yaml");
    expect(tags("jav")[0]).toBe("java");
    expect(tags("zzzqq")).toEqual([]);
  });

  it("has math, also when TeX or LaTeX is typed (#14)", () => {
    expect(tags("math")[0]).toBe("math");
    expect(tags("mathtex")).toContain("math");
    expect(tags("latex")).toContain("math");
    expect(isKnownLanguage("math")).toBe(true);
  });

  it("has mermaid", () => {
    expect(tags("merm")).toContain("mermaid");
  });
});

describe("where the list opens", () => {
  it("in the info string of an opening backtick fence, also straight after the fence", () => {
    const bare = at("```|");
    expect(fenceInfoAt(bare.state, bare.pos)).toMatchObject({ typed: "" });
    expect(complete("```cs|")?.options[0].label).toBe("csharp");
    expect(complete("~~~py|")?.options.map((o) => o.label)).toContain("python");
    expect(complete("text\n\n```|\ncode\n```\n")?.options.length).toBeGreaterThan(50);
  });

  it("applies the canonical tag over the typed alias", () => {
    const r = complete("```cs|")!;
    expect(r.from).toBe(3);
    expect(r.options[0].apply).toBe("csharp");
  });

  it("replaces the whole word when the cursor is inside it", () => {
    const { state, pos } = at("```p|y\nx\n```");
    expect(fenceInfoAt(state, pos)).toMatchObject({ from: 3, to: 5, typed: "p" });
  });

  it("in a list item and a quote", () => {
    expect(complete("- ```js|")).not.toBeNull();
    expect(complete("> ```js|")).not.toBeNull();
  });

  it("not in the text of the block, not on the closing fence, not in plain text", () => {
    expect(complete("```js\nconst a = 1;|\n```\n")).toBeNull();
    expect(complete("```js\nconst a = 1;\n```|\n")).toBeNull();
    expect(complete("some ```js| text")).toBeNull();
    expect(complete("# Title|")).toBeNull();
  });

  it("not after the info string's first word was finished", () => {
    expect(complete("```js title|")).toBeNull();
  });
});
