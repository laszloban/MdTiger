// Find in the Rendered view (FR-SEARCH-01, FR-SEARCH-03 in Rendered mode, S11). The backend of the shared find bar
// (src/ui/findBar.ts) that searches the *visible text* of the rendered document:
//
//  - the text is collected block by block (a match may cross inline markup, never a block boundary), without the
//    interface chrome around code blocks, the inside of rendered diagrams and the alt-text labels of images;
//  - matches are painted with the CSS Custom Highlight API (no DOM changes, so nothing is lost by a re-render: a
//    MutationObserver marks the result stale and it is recomputed);
//  - replacing always works on the source text (the source backend): the rendered text and the source text can differ.

import type { FindBackend, FindCount, FindOptions, SourceFindBackend } from "../editor/find";
import { MAX_COUNT } from "../editor/find";

/** What the backend needs from the rendered view of the shown document. */
export interface RenderedFindView {
  /** The scroll container. */
  readonly el: HTMLElement;
  /** The reading column; its text is searched. */
  readonly doc: HTMLElement;
  /** Puts every block of a big document into the page (it is put in in slices at first, S10). */
  ensureComplete(): void;
  /** Brings the DOM up to date now. */
  renderNow(): boolean;
  readonly upToDate: boolean;
}

export interface RenderedFindDeps {
  /** The rendered view of the shown document, or null while there is none. */
  view(): RenderedFindView | null;
  /** Unfolds whatever hides the source offset (a match inside a folded section). */
  reveal(pos: number): void;
  /** The source backend: replacing is done there. */
  source: SourceFindBackend;
  /** A replace that cannot be mapped to the source unambiguously: show the source next to the document, at `from`. */
  showInSplit(from: number): void;
  hint(text: string): void;
}

// ------------------------------------------------------------------ the visible text

/** Where the text of one block lies in the DOM. */
export interface Segment {
  text: string;
  /** Text nodes of the block in order, with their start offset inside `text`. */
  nodes: { node: Text; start: number }[];
  /** Offset of the block in the whole document's text (blocks are 1 apart). */
  offset: number;
}

/** Elements whose text is not part of the document's text: chrome, labels, the inside of a diagram. */
const SKIP = [
  "button",
  "svg",
  "script",
  "style",
  ".code-chrome",
  ".mermaid-svg",
  ".mermaid-print",
  ".mermaid-error",
  ".image-label",
  ".markdown-alert-title",
  // The source of a rendered diagram is hidden until the reader toggles it.
  '.mermaid-block[data-state="done"]:not([data-show="source"]) pre',
].join(",");

/** Elements that end a run of text: a match never crosses their edges. */
const BLOCK = new Set([
  "ADDRESS", "ARTICLE", "ASIDE", "BLOCKQUOTE", "BR", "CAPTION", "DD", "DETAILS", "DIV", "DL", "DT", "FIGCAPTION", "FIGURE", "FOOTER", "H1", "H2", "H3", "H4", "H5", "H6",
  "HEADER", "HR", "LI", "MAIN", "NAV", "OL", "P", "PRE", "SECTION", "SUMMARY", "TABLE", "TBODY", "TD", "TFOOT", "TH", "THEAD", "TR", "UL",
]);

/** The visible text of `root`, one segment per block. */
export function extractSegments(root: Element): Segment[] {
  const out: Segment[] = [];
  let cur: Segment | null = null;
  let offset = 0;
  const flush = () => {
    if (cur && (cur.text.trim() !== "" || cur.nodes.some((n) => n.node.parentElement?.closest("pre")))) {
      cur.offset = offset;
      offset += cur.text.length + 1;
      out.push(cur);
    }
    cur = null;
  };
  const walk = (n: Node) => {
    if (n.nodeType === 3) {
      const t = n as Text;
      if (t.data === "") return;
      cur ??= { text: "", nodes: [], offset: 0 };
      cur.nodes.push({ node: t, start: cur.text.length });
      cur.text += t.data;
      return;
    }
    if (n.nodeType !== 1) return;
    const e = n as Element;
    if (e.matches(SKIP)) return;
    const block = BLOCK.has(e.tagName);
    if (block) flush();
    for (let c = e.firstChild; c; c = c.nextSibling) walk(c);
    if (block) flush();
  };
  for (let c = root.firstChild; c; c = c.nextSibling) walk(c);
  flush();
  return out;
}

// ------------------------------------------------------------------ matching

export interface Match {
  seg: Segment;
  start: number;
  end: number;
  /** Position in the whole text: stable across a re-render of the same text. */
  pos: number;
}

const WORD = /[\p{L}\p{N}_]/u;
const isWord = (ch: string | undefined) => ch !== undefined && ch !== "" && WORD.test(ch);

/** The pattern of the options, or null if it is not a valid regular expression. */
export function patternOf(o: FindOptions): RegExp | null {
  try {
    const source = o.regexp ? o.search : o.search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(source, o.caseSensitive ? "gm" : "gim");
  } catch {
    return null;
  }
}

/** Every non-empty match in the segments (at most MAX_COUNT + 1: the extra one says "capped"). */
export function findMatches(segs: Segment[], o: FindOptions): { matches: Match[]; capped: boolean; invalid: boolean } {
  if (o.search === "") return { matches: [], capped: false, invalid: false };
  const re = patternOf(o);
  if (!re) return { matches: [], capped: false, invalid: true };
  const matches: Match[] = [];
  for (const seg of segs) {
    re.lastIndex = 0;
    for (let m = re.exec(seg.text); m; m = re.exec(seg.text)) {
      if (m[0] === "") {
        re.lastIndex++; // an empty regex match is not a match
        continue;
      }
      const start = m.index;
      const end = start + m[0].length;
      if (o.wholeWord) {
        const before = seg.text[start - 1];
        const after = seg.text[end];
        const ok = (!isWord(before) || !isWord(seg.text[start])) && (!isWord(after) || !isWord(seg.text[end - 1]));
        if (!ok) continue;
      }
      if (matches.length === MAX_COUNT) return { matches, capped: true, invalid: false };
      matches.push({ seg, start, end, pos: seg.offset + start });
    }
  }
  return { matches, capped: false, invalid: false };
}

/** The DOM range of a match. */
export function rangeOf(m: Match): Range {
  const r = document.createRange();
  const at = (offset: number, endSide: boolean): { node: Text; off: number } => {
    const nodes = m.seg.nodes;
    for (let i = nodes.length - 1; i >= 0; i--) {
      const n = nodes[i];
      if (offset > n.start || (!endSide && offset === n.start)) return { node: n.node, off: offset - n.start };
    }
    return { node: nodes[0].node, off: 0 };
  };
  const a = at(m.start, false);
  // An end exactly on a node boundary belongs to the node before it.
  const b = at(m.end, true);
  r.setStart(a.node, a.off);
  r.setEnd(b.node, b.off);
  return r;
}

// ------------------------------------------------------------------ the highlight

interface HighlightApi {
  set(name: string, h: unknown): void;
  delete(name: string): void;
}
const highlightApi = (): HighlightApi | null => {
  const api = (globalThis as { CSS?: { highlights?: HighlightApi } }).CSS?.highlights;
  return api && typeof (globalThis as { Highlight?: unknown }).Highlight === "function" ? api : null;
};
const makeHighlight = (ranges: Range[], priority: number): unknown => {
  const H = (globalThis as unknown as { Highlight: new (...r: Range[]) => { priority: number } }).Highlight;
  const h = new H(...ranges);
  h.priority = priority;
  return h;
};

/** The colours of the highlights. They are NOT in a style sheet of the app: any `::highlight()` rule that exists makes every
 *  style recalculation of a big rendered document about 12 ms slower per frame (S11, measured on big.md), so the rule is in
 *  the page only while a search has matches. The colours are the tokens of the theme. */
const HIGHLIGHT_CSS =
  "::highlight(find-match){background-color:var(--bg-find-match)}" +
  "::highlight(find-current){background-color:var(--bg-find-current)}" +
  "@media print{::highlight(find-match),::highlight(find-current){background-color:transparent}}";
const STYLE_ID = "find-highlight-style";
const setHighlightStyle = (on: boolean): void => {
  if (typeof document === "undefined") return;
  const old = document.getElementById(STYLE_ID);
  if (on && !old) {
    const st = document.createElement("style");
    st.id = STYLE_ID;
    st.textContent = HIGHLIGHT_CSS;
    document.head.append(st);
  } else if (!on) old?.remove();
};

export const HIGHLIGHT_MATCH = "find-match";
export const HIGHLIGHT_CURRENT = "find-current";

// ------------------------------------------------------------------ the backend

export class RenderedFindBackend implements FindBackend {
  private options: FindOptions | null = null;
  private matches: Match[] = [];
  private ranges: (Range | undefined)[] = [];
  private capped = false;
  private invalid = false;
  private stale = true;
  /** Index of the current match, or the first match after `curPos` when the position is not a match (`exact` false). */
  private cursor = -1;
  private exact = false;
  /** Text position of the current match (or of the last one): the anchor that survives a re-render. */
  private curPos = -1;
  private readonly callbacks = new Set<() => void>();
  private observer: MutationObserver | null = null;
  private observed: Element | null = null;
  private notifyTimer: ReturnType<typeof setTimeout> | null = null;
  private view: RenderedFindView | null = null;

  constructor(private readonly d: RenderedFindDeps) {}

  // ---- the DOM watch

  private attach(view: RenderedFindView | null): void {
    this.view = view;
    const root = view?.doc ?? null;
    if (root === this.observed) return;
    this.observer?.disconnect();
    this.observed = root;
    this.stale = true;
    if (!root) return;
    this.observer ??= new MutationObserver(() => {
      this.stale = true;
      this.scheduleNotify();
    });
    this.observer.observe(root, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["data-show", "data-state"] });
  }

  private scheduleNotify(): void {
    if (this.notifyTimer || !this.options) return;
    this.notifyTimer = setTimeout(() => {
      this.notifyTimer = null;
      for (const cb of [...this.callbacks]) cb();
    }, 120);
  }

  // ---- computing

  private ensure(): void {
    const view = this.d.view();
    this.attach(view);
    if (!view || !this.options || this.options.search === "") {
      this.matches = [];
      this.ranges = [];
      this.cursor = -1;
      this.capped = this.invalid = false;
      this.stale = view === null;
      this.paint();
      return;
    }
    if (!this.stale) return;
    // Rendered find must see the whole document (a big one is put into the page in slices at first).
    if (!view.upToDate) view.renderNow();
    view.ensureComplete();
    this.observer?.takeRecords();
    const found = findMatches(extractSegments(view.doc), this.options);
    this.matches = found.matches;
    this.capped = found.capped;
    this.invalid = found.invalid;
    this.ranges = new Array(found.matches.length);
    this.stale = false;
    this.cursor = -1;
    this.exact = false;
    if (this.curPos >= 0) {
      const i = this.firstAtOrAfter(this.curPos);
      if (i >= 0) {
        this.cursor = i;
        this.exact = this.matches[i].pos === this.curPos;
      }
    }
    this.paint();
  }

  private firstAtOrAfter(pos: number): number {
    let lo = 0;
    let hi = this.matches.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.matches[mid].pos < pos) lo = mid + 1;
      else hi = mid;
    }
    return lo < this.matches.length ? lo : -1;
  }

  private rangeAt(i: number): Range {
    return (this.ranges[i] ??= rangeOf(this.matches[i]));
  }

  /** Index of the first match that is not above the top of the pane (a match in a folded section has no box and is skipped). */
  private firstInView(): number {
    const view = this.view;
    if (!view) return 0;
    const top = view.el.getBoundingClientRect().top;
    for (let i = 0; i < this.matches.length; i++) {
      const r = this.rangeAt(i).getBoundingClientRect();
      if (r.height > 0 && r.bottom >= top) return i;
    }
    return 0;
  }

  private paint(): void {
    const api = highlightApi();
    if (!api) return;
    if (!this.matches.length || !this.options) {
      api.delete(HIGHLIGHT_MATCH);
      api.delete(HIGHLIGHT_CURRENT);
      setHighlightStyle(false);
      return;
    }
    setHighlightStyle(true);
    const all: Range[] = [];
    for (let i = 0; i < this.matches.length; i++) all.push(this.rangeAt(i));
    api.set(HIGHLIGHT_MATCH, makeHighlight(all, 0));
    this.paintCurrent();
  }

  private paintCurrent(): void {
    const api = highlightApi();
    if (!api) return;
    if (this.exact && this.cursor >= 0) api.set(HIGHLIGHT_CURRENT, makeHighlight([this.rangeAt(this.cursor)], 1));
    else api.delete(HIGHLIGHT_CURRENT);
  }

  // ---- moving

  private goTo(i: number): boolean {
    const view = this.view;
    const m = this.matches[i];
    if (!view || !m) return false;
    this.cursor = i;
    this.exact = true;
    this.curPos = m.pos;
    let range = this.rangeAt(i);
    // A match in a folded section: unfold it first (the rendered view follows the editor's folds).
    let top: Element | null = range.startContainer.parentElement;
    while (top && top.parentElement !== view.doc) top = top.parentElement;
    if (top?.classList.contains("fold-hidden")) {
      this.d.reveal(Number((top as HTMLElement).dataset.from));
      range = this.rangeAt(i);
    }
    const pane = view.el.getBoundingClientRect();
    const r = range.getBoundingClientRect();
    if (r.height > 0 && (r.top < pane.top + 24 || r.bottom > pane.bottom - 24)) {
      view.el.scrollTop += r.top - pane.top - pane.height / 3;
    }
    this.paintCurrent();
    return true;
  }

  // ---- FindBackend

  setQuery(options: FindOptions): void {
    const changed = !this.options || this.options.search !== options.search || this.options.caseSensitive !== options.caseSensitive || this.options.wholeWord !== options.wholeWord || this.options.regexp !== options.regexp;
    this.options = options;
    if (changed) this.stale = true;
  }

  reveal(): boolean {
    this.ensure();
    if (!this.matches.length) return false;
    const i = this.curPos >= 0 ? this.firstAtOrAfter(this.curPos) : this.firstInView();
    return this.goTo(i < 0 ? 0 : i);
  }

  next(): boolean {
    this.ensure();
    const n = this.matches.length;
    if (!n) return false;
    if (this.cursor >= 0) return this.goTo(this.exact ? (this.cursor + 1) % n : this.cursor);
    const i = this.curPos >= 0 ? this.firstAtOrAfter(this.curPos) : this.firstInView();
    return this.goTo(i < 0 ? 0 : i);
  }

  prev(): boolean {
    this.ensure();
    const n = this.matches.length;
    if (!n) return false;
    if (this.cursor >= 0) return this.goTo((this.cursor - 1 + n) % n);
    // Nothing at or after the anchor: the last match is the one before it.
    return this.goTo(this.curPos >= 0 ? n - 1 : (this.firstInView() - 1 + n) % n);
  }

  count(): FindCount {
    this.ensure();
    return { total: this.matches.length, capped: this.capped, invalid: this.invalid };
  }

  currentIndex(): number {
    this.ensure();
    return this.exact && this.cursor >= 0 ? this.cursor + 1 : 0;
  }

  clear(): void {
    this.options = null;
    this.matches = [];
    this.ranges = [];
    this.cursor = -1;
    this.exact = false;
    this.curPos = -1;
    this.stale = true;
    this.observer?.disconnect();
    this.observed = null;
    if (this.notifyTimer) clearTimeout(this.notifyTimer);
    this.notifyTimer = null;
    this.paint();
  }

  onChange(cb: () => void): () => void {
    this.callbacks.add(cb);
    return () => void this.callbacks.delete(cb);
  }

  // ---- replacing (always in the source text)

  /** How many matches the source text has (the rendered text can differ: markup inside a match, escapes). */
  sourceCount(): FindCount | null {
    if (!this.options) return null;
    this.d.source.setQuery(this.options);
    return this.d.source.count();
  }

  replaceAll(): number {
    if (!this.options) return 0;
    this.d.source.setQuery(this.options);
    const n = this.d.source.replaceAll();
    this.afterReplace();
    return n;
  }

  replaceCurrent(): boolean {
    this.ensure();
    if (!this.options || !this.matches.length) return false;
    // Like the source backend: the first press only selects a match, the next one replaces it.
    if (!(this.exact && this.cursor >= 0)) return this.next();
    const m = this.matches[this.cursor];
    const owner = (match: Match) => match.seg.nodes[0].node.parentElement?.closest<HTMLElement>("[data-from]") ?? null;
    const block = owner(m);
    if (!block) return this.giveUp(0, "no source position");
    const from = Number(block.dataset.from);
    const to = Number(block.dataset.to);
    let same = this.matches.filter((x) => owner(x) === block);
    this.d.source.setQuery(this.options);
    const inSource = this.d.source.matchesBetween(from, to);
    // A match across inline markup (`**fo**o`) has no source text of its own: without those the block may add up.
    if (inSource.length !== same.length) same = same.filter((x) => rangeOf(x).startContainer === rangeOf(x).endContainer);
    const k = same.indexOf(m);
    if (inSource.length !== same.length || k < 0) return this.giveUp(from, "differs", inSource[0]);
    this.d.source.selectRange(inSource[k][0], inSource[k][1]);
    const done = this.d.source.replaceCurrent();
    this.afterReplace();
    this.ensure();
    const i = this.firstAtOrAfter(this.curPos);
    if (i >= 0) this.goTo(i);
    return done;
  }

  /** The source match cannot be told from the rendered one: show the source (Split) and select what is there. */
  private giveUp(from: number, _why: string, first?: [number, number]): boolean {
    if (first) this.d.source.selectRange(first[0], first[1]);
    this.d.showInSplit(first ? first[0] : from);
    this.d.hint("The match differs in the source: replace it there");
    return false;
  }

  private afterReplace(): void {
    this.view?.renderNow();
    this.stale = true;
  }

  /** Test helper: the current matches as text. */
  matchTexts(): string[] {
    this.ensure();
    return this.matches.map((m) => m.seg.text.slice(m.start, m.end));
  }
}
