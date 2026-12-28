// Copy as rich text (S15, FR-EXPORT-03, FR-CODE-08).
// jsdom: the renderer's DOMPurify needs it.
// @vitest-environment jsdom

import { describe, expect, it } from "vitest";
import { markdownToClipboardHtml } from "./actions";
import { renderMarkdown } from "./clipboard";
import { cleanHtml, fileUrlOf, imageUrlFor, selectionFragment } from "./copyRich";
import { htmlToMarkdown } from "./htmlToMarkdown";

const div = (html: string) => {
  const d = document.createElement("div");
  d.innerHTML = html;
  return d;
};

describe("cleanHtml", () => {
  it("drops classes, ids, data attributes, styles and the code-block chrome; code becomes plain monospace", () => {
    const html = cleanHtml(
      div(
        '<h2 id="x" data-from="0" data-to="5" class="h">Title</h2><p style="color:white" data-from="6">Text <strong>b</strong></p>' +
          '<div class="code-block" data-lang="js"><div class="code-chrome"><button class="copy-btn">Copy</button><span class="code-lang">js</span></div>' +
          '<pre><code><span class="tok-keyword">const</span> a = 1;\n</code></pre></div>',
      ),
      null,
    );
    expect(html).toBe(
      "<h2>Title</h2><p>Text <strong>b</strong></p>" + `<pre style="font-family: Consolas, 'Courier New', monospace; white-space: pre-wrap; margin: 0 0 8pt 0">const a = 1;</pre>`,
    );
    expect(html).not.toMatch(/tok-|class=|data-|color/);
  });

  it("images point at their files, task boxes become text, tables keep borders", () => {
    const html = cleanHtml(
      div(
        '<p><span class="image-placeholder" data-src="pics/a b.png" title="pics/a b.png" data-img="1"><span class="image-label">alt</span><img alt="alt" src="asset://localhost/x"></span>' +
          '<span class="image-placeholder" data-src="https://e.com/i.png"><img alt="" src="https://e.com/i.png"></span></p>' +
          '<ul><li class="task"><input type="checkbox" class="task-box" checked> done</li></ul><table><tr><td align="right" class="c">1</td></tr></table>',
      ),
      "C:\\docs\\note.md",
    );
    expect(html).toContain('<img src="file:///C:/docs/pics/a%20b.png" alt="alt">');
    expect(html).toContain('<img src="https://e.com/i.png">');
    expect(html).toContain("<li>[x]  done</li>");
    expect(html).toContain('<table border="1" cellspacing="0" cellpadding="4" style="border-collapse: collapse">');
    expect(html).toContain('<td align="right" style="border: 1px solid; padding: 3pt 6pt; vertical-align: top">1</td>');
  });

  it("Mermaid goes as its source, math as its TeX with delimiters", () => {
    const html = cleanHtml(
      div(
        '<div class="mermaid-block"><div class="code-chrome"></div><div class="mermaid-svg"><svg></svg></div><pre><code>graph TD; A--&gt;B</code></pre></div>' +
          '<p>x <span class="math-inline" data-tex="a^2"><svg></svg></span></p><div class="math-display" data-tex="\\sum x"></div>',
      ),
      null,
    );
    expect(html).toContain(">graph TD; A--&gt;B</pre>");
    expect(html).toContain("<p>x $a^2$</p><p>$$\\sum x$$</p>");
    expect(html).not.toContain("<svg");
  });
});

describe("selectionFragment", () => {
  it("keeps the inline marks and the table around a selection", () => {
    const root = div('<div class="rendered-doc"><p>a <strong>bold text</strong> b</p><table><tbody><tr><td>1</td><td>2</td></tr><tr><td>3</td><td>4</td></tr></tbody></table></div>');
    document.body.append(root);
    const strong = root.querySelector("strong")!.firstChild!;
    const r = document.createRange();
    r.setStart(strong, 1);
    r.setEnd(strong, 5);
    expect(cleanHtml(selectionFragment(r, root), null)).toBe("<strong>old </strong>");
    const tds = root.querySelectorAll("td");
    r.setStart(tds[0].firstChild!, 0);
    r.setEnd(tds[3].firstChild!, 1);
    expect(cleanHtml(selectionFragment(r, root), null)).toMatch(/^<table[^>]*><tbody><tr><td[^>]*>1<\/td>/);
    root.remove();
  });
});

describe("markdownToClipboardHtml", () => {
  it("renders the Markdown and cleans it; the result converts back", () => {
    const md = "# Head\n\nSome **bold** and a [link](https://e.com).\n\n- one\n- two\n\n```js\nlet x = 1;\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |\n";
    const html = markdownToClipboardHtml(renderMarkdown, md, null);
    expect(html).toContain("<h1>Head</h1>");
    expect(html).toContain('<a href="https://e.com">link</a>');
    expect(html).toContain(">let x = 1;</pre>");
    expect(html).not.toMatch(/data-|class=/);
    expect(htmlToMarkdown(html)).toBe("# Head\n\nSome **bold** and a [link](https://e.com).\n\n- one\n- two\n\n```\nlet x = 1;\n```\n\n| a | b |\n| --- | --- |\n| 1 | 2 |");
  });

  it("file URLs", () => {
    expect(fileUrlOf("C:\\a b\\c.png")).toBe("file:///C:/a%20b/c.png");
    expect(fileUrlOf("/Users/me/c.png")).toBe("file:///Users/me/c.png");
    expect(fileUrlOf("\\\\server\\share\\c.png")).toBe("file://server/share/c.png");
    expect(imageUrlFor("x.png", null)).toBe(null);
    expect(imageUrlFor("data:image/png;base64,AA", null)).toBe("data:image/png;base64,AA");
  });
});
