// S11 unit tests: the visible text of the rendered view, the matches and their DOM ranges, the backend's counting and
// stepping. jsdom (ranges and text nodes).
// @vitest-environment jsdom

import { beforeAll, describe, expect, it, vi } from "vitest";
import type { FindOptions } from "../editor/find";
import type { SourceFindBackend } from "../editor/find";
import { extractSegments, findMatches, rangeOf, RenderedFindBackend, type RenderedFindView } from "./findRendered";

beforeAll(() => {
  // jsdom has no layout: every range is a box of no size.
  Range.prototype.getBoundingClientRect ??= () => new DOMRect(0, 0, 0, 0);
});

const opts = (search: string, o: Partial<FindOptions> = {}): FindOptions => ({ search, replace: "", caseSensitive: false, wholeWord: false, regexp: false, ...o });

function root(html: string): HTMLElement {
  const el = document.createElement("div");
  el.className = "rendered-doc";
  el.innerHTML = html;
  document.body.append(el);
  return el;
}

describe("extractSegments", () => {
  it("collects the text block by block and leaves out the chrome", () => {
    const el = root(
      `<h1>Title</h1><p>one <strong>two</strong> three</p>` +
        `<div class="code-block"><div class="code-chrome"><button class="copy-btn">Copy</button><span class="code-lang">js</span></div><pre><code>let x = 1;</code></pre></div>` +
        `<div class="mermaid-block" data-state="done"><div class="code-chrome"><button>Source</button></div><div class="mermaid-svg"><svg><text>Node A</text></svg></div><pre><code>graph TD; A--&gt;B</code></pre></div>`,
    );
    const text = extractSegments(el).map((s) => s.text);
    expect(text).toEqual(["Title", "one two three", "let x = 1;"]);
  });

  it("the source of a diagram counts when it is toggled to source or not rendered", () => {
    const el = root(
      `<div class="mermaid-block" data-state="done" data-show="source"><div class="mermaid-svg"><svg><text>Node</text></svg></div><pre><code>graph TD</code></pre></div>` +
        `<div class="mermaid-block" data-state="error"><div class="mermaid-error">bad</div><pre><code>oops</code></pre></div>`,
    );
    expect(extractSegments(el).map((s) => s.text)).toEqual(["graph TD", "oops"]);
  });

  it("does not run text of two blocks together, and keeps the text nodes of a block", () => {
    const el = root(`<ul><li>alpha<ul><li>beta</li></ul></li></ul><table><tr><td>x</td><td>y</td></tr></table>`);
    const segs = extractSegments(el);
    expect(segs.map((s) => s.text)).toEqual(["alpha", "beta", "x", "y"]);
    expect(segs.every((s, i) => i === 0 || s.offset > segs[i - 1].offset)).toBe(true);
  });
});

describe("findMatches", () => {
  const segs = () => extractSegments(root(`<p>Foo foo <b>fo</b>o food</p><p>football</p>`));

  it("finds literal matches, also across inline markup", () => {
    const r = findMatches(segs(), opts("foo"));
    expect(r.matches.map((m) => m.seg.text.slice(m.start, m.end))).toEqual(["Foo", "foo", "foo", "foo", "foo"]);
  });

  it("match case and whole word", () => {
    expect(findMatches(segs(), opts("foo", { caseSensitive: true })).matches).toHaveLength(4);
    expect(findMatches(segs(), opts("foo", { wholeWord: true })).matches).toHaveLength(3);
  });

  it("regular expressions, and an invalid one is reported", () => {
    expect(findMatches(segs(), opts("fo+d", { regexp: true })).matches).toHaveLength(1);
    expect(findMatches(segs(), opts("(", { regexp: true })).invalid).toBe(true);
    expect(findMatches(segs(), opts("a*", { regexp: true })).matches.every((m) => m.end > m.start)).toBe(true);
  });

  it("special characters are literal in a plain search", () => {
    const s = extractSegments(root(`<p>a.b (c) a+b</p>`));
    expect(findMatches(s, opts("a.b")).matches).toHaveLength(1);
    expect(findMatches(s, opts("(c)")).matches).toHaveLength(1);
  });

  it("maps a match to the text nodes it spans", () => {
    const s = extractSegments(root(`<p>x <b>fo</b>o y</p>`));
    const m = findMatches(s, opts("foo")).matches[0];
    const range = rangeOf(m);
    expect(range.toString()).toBe("foo");
    expect(range.startContainer.parentElement?.tagName).toBe("B");
    expect(range.endContainer.textContent).toBe("o y");
  });
});

describe("RenderedFindBackend", () => {
  function setup(html: string) {
    const el = document.createElement("div");
    el.className = "rendered-pane";
    const doc = root(html);
    el.append(doc);
    document.body.append(el);
    const view: RenderedFindView = { el, doc, ensureComplete: vi.fn(), renderNow: () => true, upToDate: true };
    const source = { setQuery: vi.fn(), count: () => ({ total: 7, capped: false, invalid: false }) } as unknown as SourceFindBackend;
    const backend = new RenderedFindBackend({ view: () => view, reveal: vi.fn(), source, showInSplit: vi.fn(), hint: vi.fn() });
    return { backend, view, source };
  }

  it("counts, steps with wrap-around and reports the current index", () => {
    const { backend, view } = setup(`<p>cat dog cat</p><p>cat</p>`);
    backend.setQuery(opts("cat"));
    expect(backend.count()).toEqual({ total: 3, capped: false, invalid: false });
    expect(view.ensureComplete).toHaveBeenCalled();
    expect(backend.currentIndex()).toBe(0);
    expect(backend.reveal()).toBe(true);
    expect(backend.currentIndex()).toBe(1);
    backend.next();
    backend.next();
    expect(backend.currentIndex()).toBe(3);
    backend.next();
    expect(backend.currentIndex()).toBe(1);
    backend.prev();
    expect(backend.currentIndex()).toBe(3);
  });

  it("keeps the current match across a re-render of the same text", () => {
    const { backend, view } = setup(`<p>cat dog cat</p><p>cat</p>`);
    backend.setQuery(opts("cat"));
    backend.reveal();
    backend.next();
    expect(backend.currentIndex()).toBe(2);
    // The blocks are replaced by equal ones (an incremental render).
    view.doc.innerHTML = `<p>cat dog cat</p><p>cat</p>`;
    expect(backend.count().total).toBe(3);
    expect(backend.currentIndex()).toBe(2);
  });

  it("reports the source count for the replace row", () => {
    const { backend, source } = setup(`<p>cat</p>`);
    backend.setQuery(opts("cat"));
    expect(backend.sourceCount()).toEqual({ total: 7, capped: false, invalid: false });
    expect(source.setQuery).toHaveBeenCalled();
  });

  it("clear forgets the query", () => {
    const { backend } = setup(`<p>cat</p>`);
    backend.setQuery(opts("cat"));
    expect(backend.count().total).toBe(1);
    backend.clear();
    expect(backend.count().total).toBe(0);
  });

  it("a match inside a folded section asks the editor to unfold it", () => {
    const { backend, view } = setup(`<p>a</p><h2 data-from="3" data-to="8">H</h2><p class="fold-hidden" data-from="9" data-to="20">needle</p>`);
    const reveal = vi.fn();
    const source = {} as SourceFindBackend;
    const b = new RenderedFindBackend({ view: () => view, reveal, source, showInSplit: vi.fn(), hint: vi.fn() });
    b.setQuery(opts("needle"));
    b.reveal();
    expect(reveal).toHaveBeenCalledWith(9);
    void backend;
  });
});
