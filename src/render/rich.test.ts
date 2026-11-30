// S05 unit tests: code copy text, task toggling, link classification, images,
// languages, decoration. jsdom (DOMPurify and ranges need it).
// @vitest-environment jsdom

import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { createEditorState } from "../editor/createEditor";
import { linkHrefAt } from "../editor/linkClick";
import { addChrome, blockCode, codeSelectionText, languageFor } from "./code";
import { imageSource } from "./images";
import { classifyLink, followLink, isProgramPath } from "./links";
import { RichContent } from "./rich";
import { TaskMemory, taskToggleChange } from "./tasks";
import { RenderedView } from "./view";

function render(text: string) {
  const state = createEditorState(text, "\n");
  const view = new RenderedView(() => state);
  expect(view.renderNow()).toBe(true);
  return { view, el: view.doc, state };
}

const codeOf = (text: string, i = 0) => blockCode(render(text).el.querySelectorAll<HTMLElement>(".code-block")[i]);

describe("code copy text (the raw content)", () => {
  it("fenced block: no fences, no language tag, original line breaks and indentation", () => {
    expect(codeOf("```ps1\nfoo |\n    bar\n\n\tbaz\n```\n")).toBe("foo |\n    bar\n\n\tbaz");
  });
  it("tilde fence and longer fence", () => {
    expect(codeOf("~~~\na\n~~~\n")).toBe("a");
    expect(codeOf("````md\n```js\nx\n```\n````\n")).toBe("```js\nx\n```");
  });
  it("blank lines at the start and end of a block are kept", () => {
    expect(codeOf("```\n\na\n\n```\n")).toBe("\na\n");
  });
  it("an empty block is empty", () => {
    expect(codeOf("```\n```\n")).toBe("");
  });
  it("indented block (4 spaces removed, deeper indentation kept)", () => {
    expect(codeOf("para\n\n    a\n\n      b\n")).toBe("a\n\n  b");
  });
  it("fence nested in a list item: the list indent is removed, the code's own indent stays", () => {
    expect(codeOf("- item\n\n  ```js\n  a\n    b\n\n  c\n  ```\n")).toBe("a\n  b\n\nc");
    expect(codeOf("1. one\n   - two\n\n     ```\n     x\n       y\n     ```\n")).toBe("x\n  y");
  });
  it("indented code in a list item", () => {
    expect(codeOf("- li\n\n      deep\n        more\n")).toBe("deep\n  more");
  });
  it("fence in a blockquote: the > markers are not part of the code", () => {
    expect(codeOf("> ```\n> q1\n>\n> q2\n> ```\n")).toBe("q1\n\nq2");
  });
  it("a fence indented by up to three spaces removes that indent from its lines", () => {
    expect(codeOf("   ```\n   x\n     y\n   ```\n")).toBe("x\n  y");
  });
  it("HTML special characters stay literal", () => {
    expect(codeOf("```html\n<a href=\"x\">&amp;</a>\n```\n")).toBe("<a href=\"x\">&amp;</a>");
  });
  it("mermaid blocks keep their source", () => {
    const { el } = render("```mermaid\nflowchart LR\n  A --> B\n```\n");
    const b = el.querySelector<HTMLElement>(".mermaid-block")!;
    expect(b.dataset.state).toBe("pending");
    expect(blockCode(b)).toBe("flowchart LR\n  A --> B");
  });
});

describe("files with CRLF line breaks", () => {
  it("render exactly like the same text with LF, with correct offsets", () => {
    const lf = "# Title\n\n## Context\n\nToday the `layout` manager maps **one** window.\n\n- [ ] task\n\n```js\na\n  b\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |\n";
    const crlf = lf.replace(/\n/g, "\r\n");
    const a = new RenderedView(() => createEditorState(lf, "\n"));
    const state = createEditorState(crlf, "\r\n");
    const b = new RenderedView(() => state);
    a.renderNow();
    b.renderNow();
    expect(b.doc.innerHTML).toBe(a.doc.innerHTML);
    expect(b.doc.querySelector("h2")?.textContent).toBe("Context");
    expect(blockCode(b.doc.querySelector<HTMLElement>(".code-block")!)).toBe("a\n  b");
  });
});

describe("selection inside a code block", () => {
  it("the text of a range inside one block, without the chrome", () => {
    const { el } = render("```js\nline one\n  line two\n```\n");
    const block = el.querySelector<HTMLElement>(".code-block")!;
    addChrome(block);
    const code = block.querySelector("code")!;
    const r = document.createRange();
    r.setStart(code.firstChild!, 5);
    r.setEnd(code.firstChild!, 16);
    expect(codeSelectionText(r)).toBe("one\n  line ");
    // The whole block, selected from the block element itself: label and button are not included.
    const all = document.createRange();
    all.selectNodeContents(block);
    expect(codeSelectionText(all)).toBe("line one\n  line two");
  });
  it("a range that runs out of the block into other text is not a code selection", () => {
    const { el } = render("Intro text.\n\n```js\nx\n```\n");
    const p = el.querySelector("p")!;
    const code = el.querySelector("code")!;
    const r = document.createRange();
    r.setStart(p.firstChild!, 0);
    r.setEnd(code.firstChild!, 1);
    expect(codeSelectionText(r)).toBeNull();
  });
});

describe("task toggling", () => {
  const stateOf = (t: string) => EditorState.create({ doc: t });
  const apply = (t: string, at: number, mem = new TaskMemory()) => {
    const s = stateOf(t);
    const ch = taskToggleChange(s, at, mem);
    return ch ? s.update({ changes: ch }).state.doc.toString() : null;
  };
  it("changes exactly one character for each list style", () => {
    for (const [src, out] of [
      ["- [ ] a", "- [x] a"],
      ["* [x] a", "* [ ] a"],
      ["1. [X] a", "1. [ ] a"],
      ["  - [ ] nested", "  - [x] nested"],
      ["+ [ ] plus", "+ [x] plus"],
    ] as const) {
      const at = src.indexOf("[");
      const res = apply(src, at)!;
      expect(res).toBe(out);
      expect(res.length).toBe(src.length);
      let diff = 0;
      for (let i = 0; i < src.length; i++) if (src[i] !== res[i]) diff++;
      expect(diff).toBe(1);
    }
  });
  it("keeps the case: X unticked and ticked again is X", () => {
    const mem = new TaskMemory();
    const t0 = "- [X] a";
    const t1 = apply(t0, 2, mem)!;
    expect(t1).toBe("- [ ] a");
    expect(apply(t1, 2, mem)).toBe(t0);
    // Without memory (after a save) it ticks with a lower-case x.
    expect(apply(t1, 2, new TaskMemory())).toBe("- [x] a");
  });
  it("the memory follows its box through edits", () => {
    const mem = new TaskMemory();
    mem.remember(10, "X");
    const s = stateOf("0123456789 [ ] a");
    const tr = s.update({ changes: { from: 0, insert: "abc" } });
    mem.map(tr.changes);
    expect(mem.recall(13)).toBe("X");
    expect(mem.recall(10)).toBeUndefined();
  });
  it("refuses when the source at the offset is not a task marker", () => {
    expect(apply("- [ ] a", 0)).toBeNull();
    expect(apply("- [?] a", 2)).toBeNull();
    expect(apply("- [", 2)).toBeNull();
  });
  it("the rendered checkbox carries the marker offset", () => {
    const text = "- [ ] a\n- [X] b\n1. [x] c\n";
    const { el } = render(text);
    const boxes = [...el.querySelectorAll<HTMLInputElement>("input.task-box")];
    expect(boxes.map((b) => text.slice(+b.dataset.from!, +b.dataset.to!))).toEqual(["[ ]", "[X]", "[x]"]);
    expect(boxes.map((b) => b.checked)).toEqual([false, true, true]);
  });
});

describe("link classification", () => {
  const doc = "C:\\docs\\notes\\a.md";
  it("anchors", () => {
    expect(classifyLink("#my-section", doc)).toEqual({ kind: "anchor", id: "my-section" });
    expect(classifyLink("#%C3%A1rv%C3%ADzt%C5%B1r%C5%91", doc)).toEqual({ kind: "anchor", id: "árvíztűrő" });
    expect(classifyLink("#", doc)).toEqual({ kind: "none" });
  });
  it("relative Markdown files, with and without an anchor", () => {
    expect(classifyLink("b.md", doc)).toEqual({ kind: "markdown", path: "C:\\docs\\notes\\b.md", anchor: null });
    expect(classifyLink("../x/b.markdown#sec-1", doc)).toEqual({ kind: "markdown", path: "C:\\docs\\x\\b.markdown", anchor: "sec-1" });
    expect(classifyLink("my%20file.md", doc)).toEqual({ kind: "markdown", path: "C:\\docs\\notes\\my file.md", anchor: null });
    expect(classifyLink("./sub/c.MD", doc)).toEqual({ kind: "markdown", path: "C:\\docs\\notes\\sub\\c.MD", anchor: null });
  });
  it("web and mail links", () => {
    expect(classifyLink("https://example.com/a?b=1#c", doc)).toEqual({ kind: "external", url: "https://example.com/a?b=1#c" });
    expect(classifyLink("http://example.com", doc).kind).toBe("external");
    expect(classifyLink("mailto:a@b.hu", doc)).toEqual({ kind: "external", url: "mailto:a@b.hu" });
  });
  it("other local files open with the default application", () => {
    expect(classifyLink("report.pdf", doc)).toEqual({ kind: "file", path: "C:\\docs\\notes\\report.pdf" });
    expect(classifyLink("data/x.csv#row2", doc)).toEqual({ kind: "file", path: "C:\\docs\\notes\\data\\x.csv" });
  });
  it("Windows absolute and UNC paths", () => {
    expect(classifyLink("D:\\Docs\\n.md#top", doc)).toEqual({ kind: "markdown", path: "D:\\Docs\\n.md", anchor: "top" });
    expect(classifyLink("D:/Docs/n.pdf", doc)).toEqual({ kind: "file", path: "D:/Docs/n.pdf" });
    expect(classifyLink("\\\\server\\share\\n.md", doc)).toEqual({ kind: "markdown", path: "\\\\server\\share\\n.md", anchor: null });
    expect(classifyLink("file:///D:/Docs/My%20n.md", doc)).toEqual({ kind: "markdown", path: "D:/Docs/My n.md", anchor: null });
    expect(classifyLink("file://server/share/x.txt", doc)).toEqual({ kind: "file", path: "\\\\server\\share\\x.txt" });
  });
  it("a relative link in an unsaved document has nothing to resolve against", () => {
    expect(classifyLink("b.md", null)).toEqual({ kind: "none" });
    expect(classifyLink("C:\\x\\b.md", null).kind).toBe("markdown");
    expect(classifyLink("", doc)).toEqual({ kind: "none" });
  });
  it("Windows drive links survive rendering (they are not mistaken for a URL scheme)", () => {
    const { el } = render("[a](C:\\docs\\a.md) [b](file:///D:/b.md) [c](javascript:alert(1))\n");
    const a = [...el.querySelectorAll("a")];
    expect(a[0].getAttribute("href")).toBe("C:\\docs\\a.md");
    expect(a[1].getAttribute("href")).toBe("file:///D:/b.md");
    expect(a[2].hasAttribute("href")).toBe(false);
  });
});

describe("following links", () => {
  const calls: string[] = [];
  const deps = (exists = true) => ({
    jumpToAnchor: (id: string) => (calls.push(`anchor:${id}`), id === "yes"),
    openMarkdown: async (p: string, a: string | null) => (calls.push(`md:${p}|${a}`), true),
    openUrl: async (u: string) => void calls.push(`url:${u}`),
    openPath: async (p: string) => void calls.push(`path:${p}`),
    exists: async () => exists,
    hint: (t: string) => void calls.push(`hint:${t}`),
    log: () => {},
  });
  const run = async (href: string, exists = true) => {
    calls.length = 0;
    await followLink(href, "C:\\d\\a.md", deps(exists));
    return [...calls];
  };
  it("sends each kind of link where it belongs", async () => {
    expect(await run("#yes")).toEqual(["anchor:yes"]);
    expect(await run("https://x.example")).toEqual(["url:https://x.example"]);
    expect(await run("b.md#s")).toEqual(["md:C:\\d\\b.md|s"]);
    expect(await run("r.pdf")).toEqual(["path:C:\\d\\r.pdf"]);
  });
  it("a missing target gives a hint and opens nothing", async () => {
    expect(await run("#no")).toEqual(["anchor:no", "hint:No heading #no in this document"]);
    expect(await run("b.md", false)).toEqual(["hint:File not found: C:\\d\\b.md"]);
    expect(await run("r.pdf", false)).toEqual(["hint:File not found: C:\\d\\r.pdf"]);
  });
  it("never starts a program or script", async () => {
    for (const f of ["tool.exe", "run.BAT", "x.ps1", "a.lnk", "C:\\Windows\\System32\\calc.exe", "file:///C:/x/y.cmd", "s.js"]) {
      const out = await run(f);
      expect(out.length, f).toBe(1);
      expect(out[0], f).toMatch(/^hint:Not opened: .* is a program or script$/);
    }
    expect(isProgramPath("report.pdf")).toBe(false);
  });
});

describe("link targets in the source", () => {
  const hrefAt = (text: string, needle: string) => linkHrefAt(createEditorState(text, "\n"), text.indexOf(needle) + 1);
  it("inline, image, autolink, bare URL and reference links", () => {
    const text = "[site](https://a.example/x 'T') ![pic](img/p.png) <https://b.example> https://c.example/z [ref][r] [r2]\n\n[r]: other.md#s\n[r2]: <https://d.example>\n";
    expect(hrefAt(text, "site")).toBe("https://a.example/x");
    expect(hrefAt(text, "pic")).toBe("img/p.png");
    expect(hrefAt(text, "https://b")).toBe("https://b.example");
    expect(hrefAt(text, "https://c")).toBe("https://c.example/z");
    expect(hrefAt(text, "[ref]")).toBe("other.md#s");
    expect(hrefAt(text, "[r2]")).toBe("https://d.example");
    expect(hrefAt(text, "[site]")).toBe("https://a.example/x");
  });
  it("plain text is not a link", () => {
    expect(hrefAt("just some text\n", "some")).toBeNull();
  });
});

describe("images", () => {
  const host = { fileUrl: (p: string) => `asset://${p}` };
  const doc = "C:\\docs\\a.md";
  it("resolves local images against the document", () => {
    expect(imageSource("img/p.png", doc, host)).toBe("asset://C:\\docs\\img\\p.png");
    expect(imageSource("../p%20q.png", doc, host)).toBe("asset://C:\\p q.png");
    expect(imageSource("D:\\x\\p.png", doc, host)).toBe("asset://D:\\x\\p.png");
  });
  it("remote and data images load as they are", () => {
    expect(imageSource("https://x.example/a.png?s=1", doc, host)).toBe("https://x.example/a.png?s=1");
    expect(imageSource("http://x.example/a.png", null, host)).toBe("http://x.example/a.png");
  });
  it("anything else cannot be shown", () => {
    expect(imageSource("javascript:alert(1)", doc, host)).toBeNull();
    expect(imageSource("img/p.png", null, host)).toBeNull();
  });
});

describe("languages (FR-CODE-01)", () => {
  const wanted: Record<string, string> = {
    "C#": "csharp",
    PowerShell: "powershell",
    "Bash/sh": "bash",
    shell: "sh",
    Python: "python",
    JavaScript: "js",
    TypeScript: "ts",
    JSON: "json",
    YAML: "yml",
    XML: "xml",
    HTML: "html",
    CSS: "css",
    SQL: "sql",
    Dockerfile: "dockerfile",
    INI: "ini",
    TOML: "toml",
    diff: "diff",
    Markdown: "md",
  };
  for (const [label, tag] of Object.entries(wanted)) {
    it(`${label} (\`${tag}\`) has a parser`, async () => {
      const desc = languageFor(tag);
      expect(desc, tag).not.toBeNull();
      const support = await desc!.load();
      expect(support.language.parser).toBeDefined();
    });
  }
  it("PowerShell aliases", () => {
    expect(languageFor("ps1")?.name).toBe(languageFor("powershell")?.name);
  });
  it("unknown languages stay plain", () => {
    expect(languageFor("klingon")).toBeNull();
  });
});

describe("decoration", () => {
  const deps = () => ({
    host: { fileUrl: (p: string) => `asset://${p}`, log: () => {} },
    docPath: () => "C:\\docs\\a.md",
    followLink: () => {},
    toggleTask: () => true,
    hoverLink: () => {},
    undo: () => {},
  });
  it("adds chrome and images once, also across incremental renders", () => {
    let state = createEditorState("# T\n\n```js\nlet a = 1;\n```\n\n![alt](p.png)\n\nPara\n", "\n");
    const view = new RenderedView(() => state);
    new RichContent(view, deps());
    view.renderNow();
    const block = view.doc.querySelector<HTMLElement>(".code-block")!;
    expect(block.querySelectorAll(".code-chrome").length).toBe(1);
    expect(block.querySelector(".copy-btn")?.textContent).toBe("Copy");
    expect(block.querySelector(".code-lang")?.textContent).toBe("js");
    const img = view.doc.querySelector<HTMLImageElement>(".image-placeholder img")!;
    expect(img.getAttribute("src")).toBe("asset://C:\\docs\\p.png");
    expect(img.loading).toBe("lazy");
    // An edit elsewhere keeps the same elements and does not add a second chrome or image.
    const tr = state.update({ changes: { from: state.doc.length - 1, insert: "graph" } });
    state = tr.state;
    view.notify(tr.changes);
    view.renderNow();
    expect(view.doc.querySelector(".code-block")).toBe(block);
    expect(block.querySelectorAll(".code-chrome").length).toBe(1);
    expect(view.doc.querySelectorAll(".image-placeholder img").length).toBe(1);
  });
  it("a failed image keeps its placeholder with alt text and URL and is remembered", () => {
    const state = createEditorState("![alt text](https://nowhere.invalid/a.png)\n", "\n");
    const view = new RenderedView(() => state);
    const rich = new RichContent(view, deps());
    view.renderNow();
    const span = view.doc.querySelector<HTMLElement>(".image-placeholder")!;
    span.querySelector("img")!.dispatchEvent(new Event("error"));
    expect(span.classList.contains("image-failed")).toBe(true);
    expect(span.querySelector(".image-label")?.textContent).toBe("alt text (https://nowhere.invalid/a.png)");
    expect(rich.images.failed.size).toBe(1);
  });
});
