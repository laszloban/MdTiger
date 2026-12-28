// HTML from the clipboard to Markdown (S15, FR-EDIT-12).
// @vitest-environment jsdom

import { describe, expect, it } from "vitest";
import { escapeText, htmlToMarkdown, isRichHtml, parseHtml } from "./htmlToMarkdown";

const md = (html: string) => htmlToMarkdown(html);
const rich = (html: string) => isRichHtml(parseHtml(html));

describe("htmlToMarkdown: browsers", () => {
  it("headings, paragraphs and inline marks", () => {
    expect(md("<h1>Title</h1><p>Some <b>bold</b>, <em>italic</em>, <del>gone</del> and <code>x()</code>.</p><h3>Sub</h3>")).toBe(
      "# Title\n\nSome **bold**, *italic*, ~~gone~~ and `x()`.\n\n### Sub",
    );
  });

  it("keeps whitespace outside the marks and nests them", () => {
    expect(md("<p>a<b> bold </b>b</p>")).toBe("a **bold** b");
    expect(md("<p><b>bold <i>both</i></b> <i>it</i></p>")).toBe("**bold *both*** *it*");
    expect(md("<p><b>one</b><b>two</b></p>")).toBe("**onetwo**");
  });

  it("links, autolinks and images", () => {
    expect(md('<p>See <a href="https://example.com/a">the page</a> and <a href="https://x.org">https://x.org</a>.</p>')).toBe(
      "See [the page](https://example.com/a) and <https://x.org>.",
    );
    expect(md('<p><a href="#top">anchor</a> <a href="javascript:alert(1)">js</a></p>')).toBe("anchor js");
    expect(md('<p><img src="https://example.com/i.png" alt="pic"> <img src="data:image/png;base64,AAAA" alt="inline"> <img src="file:///c:/x.png"></p>')).toBe(
      "![pic](https://example.com/i.png) inline",
    );
    expect(md('<p><a href="https://e.com/a_(b)">x</a></p>')).toBe("[x](<https://e.com/a_(b)>)");
  });

  it("bullet, numbered, nested and task lists", () => {
    expect(md("<ul><li>one</li><li>two<ul><li>inner</li></ul></li></ul><ol start=3><li>three</li><li>four</li></ol>")).toBe(
      "- one\n- two\n  - inner\n\n3. three\n4. four",
    );
    expect(md('<ul><li><input type="checkbox" checked> done</li><li><input type="checkbox"> open</li></ul>')).toBe("- [x] done\n- [ ] open");
    // A list directly inside a list (invalid, but common) belongs to the item before it.
    expect(md("<ol><li>a</li><ol><li>b</li></ol></ol>")).toBe("1. a\n   1. b");
    expect(md("<ul><li><p>para one</p><p>para two</p></li></ul>")).toBe("- para one\n\n  para two");
  });

  it("quotes, code blocks, rules and line breaks", () => {
    expect(md("<blockquote><p>one</p><p>two</p></blockquote>")).toBe("> one\n>\n> two");
    expect(md('<pre><code class="language-js">const a = 1;\n  if (a) {}\n</code></pre>')).toBe("```js\nconst a = 1;\n  if (a) {}\n```");
    expect(md("<pre>has ``` inside</pre>")).toBe("````\nhas ``` inside\n````");
    expect(md("<p>a</p><hr><p>b<br>c</p>")).toBe("a\n\n---\n\nb\\\nc");
  });

  it("tables, with the first row as header, escaped pipes and empty cells", () => {
    expect(md("<table><tr><th>A</th><th>B</th></tr><tr><td>1 | 2</td><td><b>x</b></td></tr><tr><td>3</td></tr></table>")).toBe(
      "| A | B |\n| --- | --- |\n| 1 \\| 2 | **x** |\n| 3 |  |",
    );
    expect(md("<table><tr><td>a<br>b</td><td colspan=2>c</td></tr><tr><td>1</td><td>2</td><td>3</td></tr></table>")).toBe(
      "| a<br>b | c |  |\n| --- | --- | --- |\n| 1 | 2 | 3 |",
    );
    // A one-cell layout table is its content.
    expect(md("<table><tr><td><p>Only <b>this</b></p></td></tr></table>")).toBe("Only **this**");
  });

  it("collapses whitespace and drops empty paragraphs, scripts and styles", () => {
    expect(md("<p>  many\n   spaces&nbsp;here </p><p>&nbsp;</p><script>x()</script><style>p{}</style><p>end</p>")).toBe("many spaces here\n\nend");
  });

  it("escapes text that would become Markdown", () => {
    expect(md("<p>2 * 3 = 6, [not a link], a_b, _x_, `tick`, <b>&lt;tag&gt;</b></p>")).toBe("2 \\* 3 = 6, \\[not a link], a_b, \\_x\\_, \\`tick\\`, **\\<tag>**");
    expect(md("<p># not a heading</p><p>- not a list</p><p>1. not a list</p><p>---</p>")).toBe("\\# not a heading\n\n\\- not a list\n\n1\\. not a list\n\n\\---");
    expect(escapeText("a & b &amp; c")).toBe("a & b \\&amp; c");
  });
});

describe("htmlToMarkdown: Word, Outlook and Google Docs", () => {
  const word = `<html xmlns:o="urn:schemas-microsoft-com:office:office"><head><style>p.MsoNormal{margin:0}</style></head><body lang=EN-US>
<!--StartFragment--><h1>Report</h1>
<p class=MsoNormal><b><span lang=EN-US>Bold</span></b><span lang=EN-US> and <i>italic</i><o:p></o:p></span></p>
<p class=MsoListParagraphCxSpFirst style='text-indent:-18.0pt;mso-list:l0 level1 lfo1'><![if !supportLists]><span style='font-family:Symbol;mso-list:Ignore'>·<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp; </span></span><![endif]>First</p>
<p class=MsoListParagraphCxSpMiddle style='margin-left:72.0pt;mso-list:l0 level2 lfo1'><![if !supportLists]><span style='font-family:"Courier New";mso-list:Ignore'>o<span>&nbsp; </span></span><![endif]>Nested</p>
<p class=MsoListParagraphCxSpLast style='mso-list:l0 level1 lfo1'><![if !supportLists]><span style='mso-list:Ignore'>·<span>&nbsp; </span></span><![endif]>Second</p>
<p class=MsoNormal>&nbsp;</p>
<p class=MsoListParagraph style='mso-list:l1 level1 lfo2'><![if !supportLists]><span style='mso-list:Ignore'>1.<span>&nbsp; </span></span><![endif]>One</p>
<p class=MsoListParagraph style='mso-list:l1 level1 lfo2'><![if !supportLists]><span style='mso-list:Ignore'>2.<span>&nbsp; </span></span><![endif]>Two</p>
<table class=MsoTableGrid border=1><tr><td><p class=MsoNormal><b>Name</b></p></td><td><p class=MsoNormal>Value</p></td></tr>
<tr><td><p class=MsoNormal>a</p></td><td><p class=MsoNormal>1</p></td></tr></table>
<!--EndFragment--></body></html>`;

  it("converts headings, runs, mso-list paragraphs and tables", () => {
    expect(md(word)).toBe(
      "# Report\n\n**Bold** and *italic*\n\n- First\n  - Nested\n- Second\n\n1. One\n2. Two\n\n| **Name** | Value |\n| --- | --- |\n| a | 1 |",
    );
    expect(rich(word)).toBe(true);
  });

  it("Google Docs: the font-weight:normal wrapper is not bold, styled spans are", () => {
    const gdocs =
      '<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1234"><p dir="ltr"><span style="font-weight:700;">Bold</span><span style="font-weight:400;"> plain </span><span style="font-style:italic;">it</span></p><ul><li dir="ltr"><p dir="ltr"><span>item</span></p></li></ul></b>';
    expect(md(gdocs)).toBe("**Bold** plain *it*\n\n- item");
    expect(rich(gdocs)).toBe(true);
  });
});

describe("isRichHtml", () => {
  it("colour-only HTML from code editors is not rich", () => {
    const vscode =
      '<div style="color: #d4d4d4;background-color: #1e1e1e;font-family: Consolas;white-space: pre;"><div><span style="color: #569cd6;font-weight: bold;">const</span><span> a = 1;</span></div></div>';
    expect(rich(vscode)).toBe(false);
    expect(rich('<pre style="color:red"><b>bold keyword</b></pre>')).toBe(false);
    expect(rich('<span style="color:#333">just text from a page</span>')).toBe(false);
  });

  it("structure makes it rich", () => {
    expect(rich("<p>a <strong>b</strong></p>")).toBe(true);
    expect(rich('<p><a href="https://e.com">x</a></p>')).toBe(true);
    expect(rich("<ul><li>x</li></ul>")).toBe(true);
    expect(rich("<table><tr><td>a</td></tr></table>")).toBe(true);
    expect(rich('<b style="font-weight:normal"><p>plain</p></b>')).toBe(false);
  });
});
