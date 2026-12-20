// S16 unit tests: the HTML export (FR-EXPORT-02), line numbers (FR-CODE-06) and the inline-code copy button (FR-CODE-07).
// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { createEditorState } from "../editor/createEditor";
import type { ExportHost } from "../host/exportHost";
import { DEFAULTS, type Settings } from "../core/settings";
import { addChrome, blockCode, codeSelectionText } from "../render/code";
import { cleanForExport, EXPORT_CSP, htmlPage, isDocumentSelector, pageTitle, pickCss, selectorList, splitCss } from "../render/htmlDocument";
import { inlineCopyButton, showInlineCopy } from "../render/inlineCopy";
import { RenderedView } from "../render/view";
import { exportFile } from "./exportFile";
import { buildHtml, embedImages, exportCss, imageNote } from "./htmlExport";
import type { PrintDeps } from "./printing";

function render(text: string) {
  const state = createEditorState(text, "\n");
  const view = new RenderedView(() => state);
  expect(view.renderNow()).toBe(true);
  document.body.append(view.el);
  return view;
}

const settings = (over: Partial<Settings> = {}) => ({ get: <K extends keyof Settings>(k: K): Settings[K] => (over[k] ?? DEFAULTS[k]) as Settings[K] });

function fakeShell(images: Record<string, string> = {}): ExportHost & { written: Map<string, string> } {
  const written = new Map<string, string>();
  return {
    written,
    pickHtmlPath: async (name) => name,
    writeHtml: async (p, h) => void written.set(p, h),
    imageDataUrl: async (p) => {
      const hit = Object.entries(images).find(([k]) => p.replace(/\\/g, "/").endsWith(k));
      if (!hit) throw new Error("missing");
      return hit[1];
    },
  };
}

afterEach(() => {
  document.body.innerHTML = "";
  document.documentElement.removeAttribute("data-theme");
  document.documentElement.removeAttribute("data-style");
  document.documentElement.className = "";
});

describe("picking the CSS of the rendered view", () => {
  it("splits rules, at-rules and statements, ignoring comments and braces in strings", () => {
    const parts = splitCss(`/* a { } */ @layer render; .x { content: "}"; } @media print { .y { a: b; } }`);
    expect(parts.map((p) => p.prelude)).toEqual(["@layer render", ".x", "@media print"]);
    expect(parts[1].body).toContain(`"}"`);
  });

  it("splits selector lists at top-level commas only", () => {
    expect(selectorList(".a, .b :is(h1, h2), [x=','] .c")).toEqual([".a", ".b :is(h1, h2)", "[x=','] .c"]);
  });

  it("keeps the render layer whole, document rules, tokens and the page; drops app chrome", () => {
    const css = `
      @layer render { .rendered-pane { height: 100%; } .anything { color: red; } }
      :root[data-theme="dark"] { --bg: #000; }
      #toolbar { display: flex; }
      .tok-keyword, .tok-string { color: var(--tok-keyword); }
      .menu-item, .rendered-doc p { color: blue; }
      @media print { body > :not(#app) { display: none; } .rendered-doc a::after { content: "x"; } }
      @keyframes flash { from { opacity: 0; } }`;
    const out = pickCss(css);
    expect(out).toContain(".anything { color: red; }");
    expect(out).toContain(`:root[data-theme="dark"]`);
    expect(out).toContain(".tok-keyword, .tok-string");
    expect(out).toContain(".rendered-doc a::after");
    expect(out).not.toContain("#toolbar");
    expect(out).not.toContain(".menu-item");
    expect(out).not.toContain("#app");
    expect(out).not.toContain("keyframes");
    expect(isDocumentSelector("html")).toBe(true);
    expect(isDocumentSelector("htmlish")).toBe(false);
  });

  it("the file's CSS has the tokens, highlighting, the active style only, and the custom style last", () => {
    const css = exportCss("document", ".rendered h1 { color: hotpink; }", [".rendered { font-size: 20px !important; }"]);
    expect(css).toContain(`:root[data-theme="light"]`);
    expect(css).toContain(`:root[data-theme="dark"]`);
    expect(css).toContain(".tok-keyword");
    expect(css).toContain(`:root[data-style="document"]`);
    expect(css).not.toContain(`:root[data-style="github"]`);
    expect(css).not.toContain("#toolbar");
    expect(css).not.toContain(".inline-copy");
    expect(css.indexOf("hotpink")).toBeGreaterThan(css.indexOf(`data-style="document"`));
    expect(css.trim().endsWith("!important; }")).toBe(true);
  });
});

describe("the exported document", () => {
  it("has no buttons, offsets, fold state or anything that runs code", () => {
    const v = render("# Title\n\n```js\nlet a = 1;\n```\n\n- [x] done\n- [ ] todo\n\n[bad](javascript:alert(1))\n");
    const rich = v.doc;
    addChrome(rich.querySelector<HTMLElement>(".code-block")!);
    rich.querySelector("h1")!.classList.add("folded", "flash");
    rich.insertAdjacentHTML("beforeend", `<p onclick="x()">p</p><script>alert(1)</script><iframe src="x"></iframe>`);
    const copy = rich.cloneNode(true) as HTMLElement;
    cleanForExport(copy);
    const html = copy.outerHTML;
    expect(html).not.toMatch(/<script|<iframe|<button|onclick|data-from|data-to|javascript:|folded|flash/);
    expect(copy.querySelector(".code-lang")?.textContent).toBe("js");
    const boxes = copy.querySelectorAll<HTMLInputElement>("input[type=checkbox]");
    expect(boxes.length).toBe(2);
    expect([...boxes].map((b) => [b.disabled, b.hasAttribute("checked")])).toEqual([
      [true, true],
      [true, false],
    ]);
  });

  it("keeps a rendered Mermaid diagram's picture and drops its source; a failed one keeps the source", () => {
    const doc = document.createElement("div");
    doc.innerHTML =
      `<div class="mermaid-block" data-state="done" data-show="source"><div class="code-chrome"><button>Copy</button></div>` +
      `<div class="mermaid-error" hidden></div><div class="mermaid-svg"><svg id="m1"></svg></div><pre><code>graph LR</code></pre></div>` +
      `<div class="mermaid-block" data-state="error"><div class="mermaid-error">bad</div><div class="mermaid-svg"></div><pre><code>oops</code></pre></div>`;
    cleanForExport(doc);
    const [ok, bad] = Array.from(doc.querySelectorAll<HTMLElement>(".mermaid-block"));
    expect(ok.querySelector("svg")).not.toBeNull();
    expect(ok.querySelector("pre, .code-chrome, .mermaid-error")).toBeNull();
    expect(ok.hasAttribute("data-show")).toBe(false);
    expect(bad.querySelector("pre")?.textContent).toBe("oops");
    expect(bad.querySelector(".mermaid-error")?.textContent).toBe("bad");
  });

  it("is a page with a CSP that allows no script, the theme on <html> and the title", () => {
    const doc = document.createElement("div");
    doc.className = "rendered-doc rendered";
    doc.innerHTML = "<h2>Hello  <em>world</em></h2><p>x</p>";
    const page = htmlPage({
      doc,
      title: pageTitle(doc, "notes.md"),
      css: ".x { a: b; } </style><script>",
      rootAttrs: { "data-theme": "dark", "data-style": "github", class: "" },
      paneAttrs: {},
      rootStyle: "--zoom: 1",
      generator: "MdTiger 1.1.0",
    });
    expect(page.startsWith("<!DOCTYPE html>")).toBe(true);
    expect(page).toContain(`<html lang="en" data-theme="dark" data-style="github" style="--zoom: 1">`);
    expect(page).toContain(`content="${EXPORT_CSP.replace(/'/g, "'")}"`);
    expect(EXPORT_CSP).toContain("default-src 'none'");
    expect(page).toContain("<title>Hello world</title>");
    expect(page).not.toContain("</style><script>");
    expect(page).not.toMatch(/<script/i);
    expect(pageTitle(document.createElement("div"), "notes.md")).toBe("notes");
  });
});

describe("images", () => {
  function doc(html: string) {
    const d = document.createElement("div");
    d.innerHTML = html;
    return d;
  }
  const loaded = (src: string, imgSrc = "asset://x") =>
    `<span class="image-placeholder image-loaded" data-src="${src}"><span class="image-label">${src}</span><img class="md-image" loading="lazy" src="${imgSrc}"></span>`;

  it("local images become data URIs; missing ones keep their placeholder text", async () => {
    const d = doc(loaded("images/dot.png") + loaded("images/gone.png") + loaded("data:image/gif;base64,R0lG"));
    const r = await embedImages(d, "C:\\docs\\a.md", fakeShell({ "docs/images/dot.png": "data:image/png;base64,iVBO" }));
    const imgs = Array.from(d.querySelectorAll("img"));
    expect(imgs.map((i) => i.getAttribute("src"))).toEqual(["data:image/png;base64,iVBO", "data:image/gif;base64,R0lG"]);
    expect(imgs[0].hasAttribute("loading")).toBe(false);
    expect(d.querySelectorAll(".image-failed").length).toBe(1);
    expect(r).toEqual({ embedded: 1, linked: 0, failed: 1 });
    expect(d.innerHTML).not.toContain("asset://");
  });

  it("an image that already failed in the view stays a placeholder", async () => {
    const d = doc(`<span class="image-placeholder image-failed" data-src="x.png"><span class="image-label">x.png</span><img hidden src="asset://x"></span>`);
    const r = await embedImages(d, "/d/a.md", fakeShell());
    expect(d.querySelector("img")).toBeNull();
    expect(r.failed).toBe(1);
  });

  it("the status note counts what is not embedded", () => {
    expect(imageNote({ embedded: 3, linked: 0, failed: 0 })).toBe("");
    expect(imageNote({ embedded: 0, linked: 2, failed: 1 })).toBe("2 web images linked, not embedded, 1 image missing");
  });
});

describe("building and writing the file", () => {
  it("copies the rendered document, leaves the window alone, and resets the zoom", async () => {
    const root = document.documentElement;
    root.dataset.theme = "dark";
    root.dataset.style = "compact";
    root.classList.add("code-lineNumbers");
    root.style.setProperty("--zoom", "1.5");
    root.style.setProperty("--render-width", "800px");
    const v = render("# Doc\n\nText with `code`.\n\n![dot](images/dot.png)\n");
    const before = v.doc.outerHTML;
    const doc = { rendered: v, path: "/d/a.md", title: "a.md" } as unknown as import("../core/doc").Doc;
    const { html } = await buildHtml(doc, settings({ zoom: 150, "font.size": 18 }), fakeShell());
    expect(v.doc.outerHTML).toBe(before);
    expect(html).toContain(`data-theme="dark"`);
    expect(html).toContain(`data-style="compact"`);
    expect(html).toContain(`class="code-lineNumbers"`);
    expect(html).toContain("--zoom: 1;");
    expect(html).toContain("--render-width: 800px");
    expect(html).toContain("calc(18px * 1 * 0.9)");
    expect(html).toContain("<title>Doc</title>");
    expect(html).not.toContain("data-from");
    root.style.cssText = "";
  });

  it("Export to HTML writes the file through the test hook and says so", async () => {
    const v = render("# Hi\n");
    const shell = fakeShell();
    const status: string[] = [];
    const notes: string[] = [];
    const state = { pdfDir: null as string | null, setPdfDir: (d: string) => void (state.pdfDir = d) };
    const d = {
      ws: { active: { rendered: v, path: "/d/a.md", title: "a.md" } },
      settings: settings(),
      state,
      host: { name: "browser", writeFile: vi.fn(), fileUrl: (p: string) => p, pickPdfPath: vi.fn(), exportPdf: vi.fn() },
      layout: { setStatus: (s: string) => status.push(s), notify: (s: string) => notes.push(s) },
      isDark: () => false,
      openPath: async () => {},
      overrides: { nextPdfPath: null, nextHtmlPath: "/out/page" },
    } as unknown as PrintDeps;
    const prepare = vi.fn(async () => {});
    await exportFile("html", d, prepare, shell);
    expect(prepare).toHaveBeenCalledOnce();
    expect([...shell.written.keys()]).toEqual(["/out/page.html"]);
    expect(shell.written.get("/out/page.html")).toContain("<h1");
    expect(d.overrides?.nextHtmlPath).toBeNull();
    expect(status.at(-1)).toBe("Exported to page.html");
    expect(notes).toEqual(["Exported to page.html"]);
    expect(state.pdfDir).toBe("/out");
    expect(d.host.pickPdfPath).not.toHaveBeenCalled();
  });

  it("a failed write is a status hint, not an exception", async () => {
    const v = render("# Hi\n");
    const shell = { ...fakeShell(), writeHtml: async () => Promise.reject(new Error("locked")) };
    const status: string[] = [];
    const d = {
      ws: { active: { rendered: v, path: null, title: "Untitled" } },
      settings: settings(),
      state: { pdfDir: "/last", setPdfDir: vi.fn() },
      host: { name: "browser" },
      layout: { setStatus: (s: string) => status.push(s), notify: vi.fn() },
      openPath: async () => {},
    } as unknown as PrintDeps;
    await exportFile("html", d, async () => {}, shell);
    expect(status.at(-1)).toBe("Cannot export Untitled.html: locked");
  });
});

describe("line numbers in code blocks (FR-CODE-06)", () => {
  it("each block's pre carries its line numbers; the code and its copy text do not change", () => {
    const v = render("```js\na\n\nb\n```\n\n```\n```\n");
    const [one, empty] = Array.from(v.doc.querySelectorAll<HTMLElement>(".code-block"));
    addChrome(one);
    addChrome(empty);
    expect(one.querySelector("pre")!.dataset.n).toBe("1\n2\n3");
    expect(empty.querySelector("pre")!.dataset.n).toBe("1");
    expect(blockCode(one)).toBe("a\n\nb");
    const range = document.createRange();
    range.selectNodeContents(one.querySelector("pre")!);
    expect(codeSelectionText(range)).toBe("a\n\nb");
    expect(one.querySelector("pre")!.textContent).toBe("a\n\nb");
  });

  it("the setting is off by default", () => {
    expect(DEFAULTS["code.lineNumbers"]).toBe(false);
  });
});

describe("copy button for inline code (FR-CODE-07)", () => {
  it("shows one button for inline code only and copies the span's text", async () => {
    const v = render("Use `npm ci` here.\n\n```\nblock\n```\n");
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const inline = v.doc.querySelector<HTMLElement>("p code")!;
    showInlineCopy(v.doc.querySelector<HTMLElement>("pre code")!, v.el);
    expect(inlineCopyButton()?.hidden ?? true).toBe(true);
    showInlineCopy(inline, v.el);
    const btn = inlineCopyButton()!;
    expect(btn.hidden).toBe(false);
    expect(document.querySelectorAll(".inline-copy").length).toBe(1);
    btn.click();
    await vi.waitFor(() => expect(btn.textContent).toBe("Copied"));
    expect(writeText).toHaveBeenCalledWith("npm ci");
    document.dispatchEvent(new KeyboardEvent("keydown"));
    expect(btn.hidden).toBe(true);
  });
});
