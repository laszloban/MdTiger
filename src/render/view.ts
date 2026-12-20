// The rendered pane of one document: owns its DOM, keeps the list of rendered
// top-level blocks with their source ranges, and re-renders incrementally.
//
// Incremental rendering (NFR-02): the editor's changes are collected as one
// ChangeSet. On the next render the old blocks that overlap a changed range are
// dropped, every other block is matched to a node of the new syntax tree by its
// mapped range, and only the unmatched nodes are rendered and spliced in.
// Anything that depends on the whole document (link references, footnotes,
// heading ids) falls back to a full render, or to a pass over the headings.

import { foldedRanges } from "@codemirror/language";
import type { ChangeSet, EditorState, Text } from "@codemirror/state";
import type { Tree } from "@lezer/common";
import DOMPurify from "dompurify";
import { assignHeadingIds, fullTree, renderFootnotes, renderTop, RenderContext, topLevelBlocks, type BlockOut, type TopBlock } from "./render";

/** From this many top-level blocks on a document counts as big (`data-large`: own compositor layer; the blocks are put into the
 *  page in slices, so the first screen appears long before the layout of the whole document is done). */
export const LARGE_BLOCKS = 1500;
/** A big document shows this many blocks at once; the rest follows in slices of `ATTACH_SLICE`. */
export const ATTACH_LEAD = 250;
export const ATTACH_SLICE = 400;

/** Edits touching more than this share of the blocks are rendered from scratch. */
export const FULL_RENDER_SHARE = 0.3;

interface Entry {
  from: number;
  to: number;
  name: string;
  /** Top-level elements of the block (none for link references and the like). */
  els: HTMLElement[];
  global: boolean;
  heading: boolean;
}

/** Counters for tests and the performance checks. */
export interface RenderStats {
  full: number;
  incremental: number;
  /** Blocks rendered since the view was created (a full render counts all of them). */
  blocks: number;
  lastMs: number;
  /** Duration of the last incremental render (0 until there was one). */
  lastIncrementalMs: number;
}

const PURIFY = {
  RETURN_DOM_FRAGMENT: true as const,
  FORBID_TAGS: ["script", "style", "iframe", "frame", "frameset", "object", "embed", "applet", "form", "textarea", "select", "button", "link", "meta", "base", "template"],
  // `align` and `class`/`id` stay: READMEs use them.
  ADD_ATTR: ["align"],
  ALLOW_DATA_ATTR: true,
};

let hooked = false;
function installPurifyHooks(): void {
  if (hooked) return;
  hooked = true;
  DOMPurify.addHook("afterSanitizeAttributes", (node) => {
    if (!(node instanceof Element)) return;
    const style = node.getAttribute("style");
    if (style && /url\s*\(|expression\s*\(|@import|javascript:/i.test(style)) node.removeAttribute("style");
    // Links and forms inside the document can't open or post anywhere by themselves.
    if (node.tagName === "A") node.removeAttribute("target");
  });
}

/** The elements of a rendered block, raw HTML sanitised exactly as in the rendered view (live preview widgets, S18). */
export function blockElements(out: BlockOut): HTMLElement[] {
  let nodes: ArrayLike<Node>;
  if (out.raw) {
    installPurifyHooks();
    nodes = DOMPurify.sanitize(out.html, PURIFY).childNodes;
  } else {
    const t = document.createElement("template");
    t.innerHTML = out.html;
    nodes = t.content.childNodes;
  }
  return Array.from(nodes).filter((n): n is HTMLElement => n instanceof HTMLElement);
}

function shift(el: Element, delta: number): void {
  const one = (e: Element) => {
    const f = e.getAttribute("data-from");
    if (f !== null) {
      e.setAttribute("data-from", String(+f + delta));
      e.setAttribute("data-to", String(+e.getAttribute("data-to")! + delta));
    }
  };
  one(el);
  for (const e of el.querySelectorAll("[data-from]")) one(e);
}

export class RenderedView {
  /** The scroll container. */
  readonly el: HTMLElement;
  /** The reading column inside it. */
  readonly doc: HTMLElement;
  /** Called after every successful render (Split mode re-aligns the panes here). */
  onRender?: () => void;
  /** Called with the top-level elements a render created (all of them after a full render), once they are in the DOM.
   *  Kept elements of an incremental render are the same nodes as before: decorating must be idempotent. */
  onElements?: (els: HTMLElement[]) => void;
  readonly stats: RenderStats = { full: 0, incremental: 0, blocks: 0, lastMs: 0, lastIncrementalMs: 0 };

  private entries: Entry[] = [];
  /** `entries` that have elements, for position lookups. */
  private blocks: Entry[] = [];
  /** How many of `blocks` are in the page (all, unless a big document is still being put in). */
  private attachedBlocks = 0;
  /** A big document: the blocks that are not in the page yet, in order, and the timer that adds the next slice. */
  private tail: Entry[] = [];
  private tailTimer: ReturnType<typeof setTimeout> | null = null;
  private footnotes: HTMLElement | null = null;
  private ctx: RenderContext | null = null;
  private renderedDoc: Text | null = null;
  private pending: ChangeSet | null = null;
  private forceFull = true;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private active = false;
  private template = document.createElement("template");

  constructor(private readonly getState: () => EditorState) {
    installPurifyHooks();
    this.el = document.createElement("div");
    this.el.className = "rendered-pane";
    this.el.tabIndex = -1;
    this.doc = document.createElement("div");
    this.doc.className = "rendered-doc rendered";
    this.el.append(this.doc);
    // A link in the document never navigates the window itself (that would replace the whole app page);
    // following it is up to RichContent (links.ts).
    this.el.addEventListener("click", (e) => {
      if ((e.target as Element | null)?.closest?.("a")) e.preventDefault();
    });
  }

  // ------------------------------------------------------------ scheduling

  /** The owner shows the pane (true) or hides it (false). Showing renders at once if the pane is behind. */
  setActive(active: boolean): void {
    this.active = active;
    if (active) {
      this.renderNow();
      this.applyFolds();
    } else this.cancelTimer();
  }

  /** Records an editor change; schedules a render when the pane is visible. */
  notify(changes: ChangeSet): void {
    this.pending = this.pending ? this.pending.compose(changes) : changes;
    if (this.active) this.schedule();
  }

  /** The document was replaced without a change set (setState): render from scratch next time. */
  invalidate(): void {
    this.forceFull = true;
    this.pending = null;
    if (this.active) this.schedule();
  }

  /** Debounced with the spike's adaptive delay. */
  private schedule(): void {
    this.cancelTimer();
    // The spike's adaptive delay, from what the next render will probably cost:
    // an incremental one (a full render is several times dearer).
    const cost = this.stats.lastIncrementalMs || this.stats.lastMs / 6;
    const delay = Math.min(2000, Math.max(150, cost * 3));
    this.timer = setTimeout(() => {
      this.timer = null;
      this.renderNow();
    }, delay);
  }

  private cancelTimer(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  get upToDate(): boolean {
    return !this.forceFull && this.pending === null && this.renderedDoc === this.getState().doc;
  }

  /** Brings the DOM up to date now. Returns false if the parse isn't finished (a retry is scheduled). */
  renderNow(): boolean {
    this.cancelTimer();
    this.flushTail(); // a render works on the whole page
    const state = this.getState();
    if (!this.forceFull && this.renderedDoc === state.doc) {
      this.pending = null;
      return true;
    }
    const t0 = performance.now();
    const tree = fullTree(state);
    if (!tree) {
      if (this.active) this.timer = setTimeout(() => this.renderNow(), 100);
      return false;
    }
    // Not `sliceDoc()`: that joins lines with the state's line separator (CRLF for Windows files), which
    // makes the text longer than the document and shifts every offset of the tree by one per line.
    const src = state.doc.toString();
    const nodes = topLevelBlocks(tree, src);
    const incremental = !this.forceFull && this.pending !== null && this.ctx !== null && this.tryIncremental(src, tree, nodes);
    if (!incremental) this.renderFull(src, tree, nodes);
    this.renderedDoc = state.doc;
    this.pending = null;
    this.forceFull = false;
    this.stats.lastMs = performance.now() - t0;
    if (incremental) this.stats.lastIncrementalMs = this.stats.lastMs;
    this.applyFolds(true);
    this.onRender?.();
    return true;
  }

  // -------------------------------------------------------------- rendering

  private toElements(out: BlockOut): HTMLElement[] {
    let nodes: ArrayLike<Node>;
    if (out.raw) {
      nodes = DOMPurify.sanitize(out.html, PURIFY).childNodes;
    } else {
      this.template.innerHTML = out.html;
      nodes = this.template.content.childNodes;
    }
    const els: HTMLElement[] = [];
    for (const n of Array.from(nodes)) if (n instanceof HTMLElement) els.push(n);
    return els;
  }

  private entryFor(from: number, to: number, name: string, out: BlockOut): Entry {
    const els = this.toElements(out);
    if (out.range) {
      for (const el of els) {
        el.setAttribute("data-from", String(out.range.from));
        el.setAttribute("data-to", String(out.range.to));
      }
    }
    return { from, to, name, els, global: out.global, heading: out.heading };
  }

  private renderFull(src: string, tree: Tree, nodes: TopBlock[]): void {
    const ctx = new RenderContext(src, tree);
    ctx.collect();
    const entries: Entry[] = [];
    for (const n of nodes) entries.push(this.entryFor(n.from, n.to, n.name, renderTop(ctx, n)));
    const notes = renderFootnotes(ctx);
    this.footnotes = notes ? (this.toElements(notes)[0] ?? null) : null;
    const large = nodes.length >= LARGE_BLOCKS;
    this.doc.toggleAttribute("data-large", large);
    // A big document goes into the page in slices: laying out 27 000 blocks at once takes seconds, the first screen needs a few hundred.
    let cut = entries.length;
    if (large) {
      let n = 0;
      for (let i = 0; i < entries.length; i++) {
        if (entries[i].els.length > 0 && ++n === ATTACH_LEAD) {
          cut = i + 1;
          break;
        }
      }
    }
    const head = entries.slice(0, cut);
    const lead = head.filter((e) => e.els.length > 0).length;
    const frag = document.createDocumentFragment();
    for (const e of head) frag.append(...e.els);
    this.tail = entries.slice(cut);
    if (!this.tail.length && this.footnotes) frag.append(this.footnotes);
    this.doc.replaceChildren(frag);
    assignHeadingIds(this.doc);
    this.onElements?.(Array.from(this.doc.children) as HTMLElement[]);
    this.ctx = ctx;
    this.setEntries(entries);
    if (this.tail.length) {
      this.attachedBlocks = lead;
      this.tailTimer = setTimeout(() => this.attachSlice(), 0);
    }
    this.stats.full++;
    this.stats.blocks += nodes.length;
  }

  /** Puts the next slice of a big document into the page. */
  private attachSlice(): void {
    this.tailTimer = null;
    if (!this.tail.length) return;
    const slice = this.tail.splice(0, ATTACH_SLICE);
    const frag = document.createDocumentFragment();
    const els: HTMLElement[] = [];
    for (const e of slice) {
      frag.append(...e.els);
      els.push(...e.els);
    }
    this.attachedBlocks += slice.filter((e) => e.els.length > 0).length;
    if (this.tail.length) this.doc.append(frag);
    else {
      if (this.footnotes) frag.append(this.footnotes);
      this.doc.append(frag);
    }
    this.onElements?.(els);
    if (this.tail.length) this.tailTimer = setTimeout(() => this.attachSlice(), 0);
    else this.tailDone();
  }

  private tailDone(): void {
    this.attachedBlocks = this.blocks.length;
    assignHeadingIds(this.doc);
    this.applyFolds(true);
  }

  /** The whole document is in the page: rendered find and print call this first (a big document is put in in slices at first). */
  ensureComplete(): void {
    this.flushTail();
  }

  /** Puts every block of a big document into the page now (anything that needs the whole page calls this first). */
  private flushTail(): void {
    if (this.tailTimer) clearTimeout(this.tailTimer);
    this.tailTimer = null;
    if (!this.tail.length) return;
    const rest = this.tail;
    this.tail = [];
    const frag = document.createDocumentFragment();
    const els: HTMLElement[] = [];
    for (const e of rest) {
      frag.append(...e.els);
      els.push(...e.els);
    }
    if (this.footnotes) frag.append(this.footnotes);
    this.doc.append(frag);
    this.onElements?.(els);
    this.tailDone();
  }


  private setEntries(entries: Entry[]): void {
    this.entries = entries;
    this.blocks = entries.filter((e) => e.els.length > 0);
    this.attachedBlocks = this.blocks.length;
  }

  /** Returns false (and changes nothing) when a full render is needed. */
  private tryIncremental(src: string, tree: Tree, nodes: TopBlock[]): boolean {
    const changes = this.pending!;
    const old = this.entries;
    // Old blocks that overlap a changed range (old coordinates) are dropped.
    const dirty = new Set<Entry>();
    let lo = 0;
    changes.iterChangedRanges((fromA, toA) => {
      // `old` is sorted: find the first block that can overlap.
      let a = lo;
      let b = old.length;
      while (a < b) {
        const mid = (a + b) >> 1;
        if (old[mid].to < fromA) a = mid + 1;
        else b = mid;
      }
      lo = a;
      for (let i = a; i < old.length && old[i].from <= toA; i++) dirty.add(old[i]);
    });
    const kept = new Map<string, Entry>();
    for (const e of old) {
      if (dirty.has(e)) continue;
      kept.set(`${changes.mapPos(e.from, 1)}:${changes.mapPos(e.to, -1)}:${e.name}`, e);
    }
    for (const e of dirty) if (e.global) return false;

    // Match the new nodes; the rest must be rendered.
    const matched: (Entry | null)[] = nodes.map((n) => kept.get(`${n.from}:${n.to}:${n.name}`) ?? null);
    const fresh = matched.filter((m) => m === null).length;
    if (fresh === nodes.length || (nodes.length >= 10 && Math.max(fresh, dirty.size) > nodes.length * FULL_RENDER_SHARE)) return false;
    const used = new Set(matched.filter((m): m is Entry => m !== null));
    if (used.size !== matched.filter((m) => m !== null).length) return false;

    const ctx = new RenderContext(src, tree);
    ctx.refs = this.ctx!.refs;
    ctx.footnoteDefs = this.ctx!.footnoteDefs;
    ctx.footnoteOrder = this.ctx!.footnoteOrder;
    const result: Entry[] = [];
    let headings = false;
    for (let i = 0; i < nodes.length; i++) {
      const m = matched[i];
      if (m) {
        const delta = nodes[i].from - m.from;
        if (delta !== 0) for (const el of m.els) shift(el, delta);
        m.from = nodes[i].from;
        m.to = nodes[i].to;
        result.push(m);
        continue;
      }
      const out = renderTop(ctx, nodes[i]);
      if (out.global) return false;
      headings ||= out.heading;
      result.push(this.entryFor(nodes[i].from, nodes[i].to, nodes[i].name, out));
    }
    // Commit: remove the dropped blocks, insert the new ones in place.
    for (const e of old) {
      if (used.has(e)) continue;
      headings ||= e.heading;
      for (const el of e.els) el.remove();
    }
    let ref: Node | null = this.footnotes;
    for (let i = result.length - 1; i >= 0; i--) {
      const e = result[i];
      if (!e.els.length) continue;
      if (!used.has(e)) for (const el of e.els) this.doc.insertBefore(el, ref);
      ref = e.els[0];
    }
    if (headings) assignHeadingIds(this.doc);
    this.setEntries(result);
    if (this.onElements) {
      const created = result.filter((e) => !used.has(e)).flatMap((e) => e.els);
      if (created.length) this.onElements(created);
    }
    this.stats.incremental++;
    this.stats.blocks += fresh;
    return true;
  }

  // ---------------------------------------------------------------- section folds

  private hasHidden = false;
  private foldSig = "";

  /** Shows the editor's folded heading sections as collapsed (FR-NAV-09): the heading gets `.folded`, the blocks
   *  up to the next heading of the same or a higher level get `.fold-hidden` (CSS only, nothing is re-rendered).
   *  Does nothing (and costs nothing) while there are no folds. `force` re-applies after a render. */
  applyFolds(force = false): void {
    if (this.tail.length && !force) return; // the rest of a big document is not in the page yet: `tailDone` applies the folds
    const ranges: number[] = [];
    foldedRanges(this.getState()).between(0, this.getState().doc.length, (from) => void ranges.push(from));
    const sig = ranges.join(",");
    if (!force && sig === this.foldSig) return;
    this.foldSig = sig;
    if (!ranges.length && !this.hasHidden) return;
    const folded = new Set(ranges);
    let hideLevel = 0; // level of the folded heading whose section we are in (0: none)
    let hidden = false;
    for (const el of Array.from(this.doc.children)) {
      const m = /^H([1-6])$/.exec(el.tagName);
      let hide = false;
      let isFolded = false;
      if (el.classList.contains("footnotes")) hideLevel = 0;
      else if (m) {
        const level = +m[1];
        if (hideLevel && level <= hideLevel) hideLevel = 0;
        if (hideLevel) hide = true;
        else if (folded.has(Number((el as HTMLElement).dataset.to))) {
          isFolded = true;
          hideLevel = level;
        }
      } else if (hideLevel) hide = true;
      el.classList.toggle("folded", isFolded);
      el.classList.toggle("fold-hidden", hide);
      if (hide) hidden = true;
    }
    this.hasHidden = hidden || ranges.length > 0;
  }

  private flashTimer: ReturnType<typeof setTimeout> | null = null;
  private flashed: Element | null = null;

  /** Briefly highlights the heading (or block) at `pos`: the outline's jump (FR-NAV-04). */
  flashAt(pos: number): void {
    const hit = this.elementAt(pos);
    const el = hit?.closest("h1,h2,h3,h4,h5,h6") ?? hit;
    if (!el) return;
    if (this.flashTimer) clearTimeout(this.flashTimer);
    this.flashed?.classList.remove("flash");
    // Restart the animation when the same element is flashed again.
    void (el as HTMLElement).offsetWidth;
    el.classList.add("flash");
    this.flashed = el;
    this.flashTimer = setTimeout(() => {
      el.classList.remove("flash");
      this.flashed = null;
    }, 1500);
  }

  // -------------------------------------------------------------- positions

  /** Top-level rendered blocks as `[from, to]` source ranges (for tests and S06). */
  blockRanges(): { from: number; to: number }[] {
    return this.blocks.map((b) => ({ from: b.from, to: b.to }));
  }

  /** Source offset of the block at the top of the pane (binary search: bottoms increase in document order). */
  topSourcePos(): number {
    const b = this.blocks;
    if (!this.attachedBlocks) return 0;
    const top = this.el.getBoundingClientRect().top + 4;
    let lo = 0;
    let hi = this.attachedBlocks - 1; // only the blocks that are in the page have a position
    let found = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const last = b[mid].els[b[mid].els.length - 1];
      if (last.getBoundingClientRect().bottom > top) {
        found = mid;
        hi = mid - 1;
      } else lo = mid + 1;
    }
    return found >= 0 ? b[found].from : b[this.attachedBlocks - 1].from;
  }

  /** The deepest rendered element whose source range contains `pos` (or the next block when `pos` is in a gap). */
  elementAt(pos: number): HTMLElement | null {
    const el = this.elementAtNow(pos);
    // A target in the part of a big document that is not in the page yet: put the rest in, then look again.
    if (el && !el.isConnected && this.tail.length) {
      this.flushTail();
      return this.elementAtNow(pos);
    }
    return el;
  }

  private elementAtNow(pos: number): HTMLElement | null {
    const b = this.blocks;
    if (!b.length) return null;
    let lo = 0;
    let hi = b.length - 1;
    let i = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (b[mid].from <= pos) {
        i = mid;
        lo = mid + 1;
      } else hi = mid - 1;
    }
    if (pos > b[i].to && b[i + 1]) return b[i + 1].els[0];
    let best: HTMLElement = b[i].els[0];
    for (;;) {
      const inner = Array.from(best.querySelectorAll<HTMLElement>(":scope > [data-from], :scope > * > [data-from], :scope > * > * > [data-from]")).find(
        (el) => +el.dataset.from! <= pos && pos <= +el.dataset.to!,
      );
      if (!inner) return best;
      best = inner;
    }
  }

  /** The rendered element with this id (a heading, or a footnote), if any. */
  elementById(id: string): HTMLElement | null {
    this.flushTail(); // heading ids are numbered over the whole document
    return this.doc.querySelector<HTMLElement>(`[id="${CSS.escape(id)}"]`);
  }

  scrollElementToTop(el: HTMLElement): void {
    this.el.scrollTop += el.getBoundingClientRect().top - this.el.getBoundingClientRect().top - 8;
  }

  /** Scrolls so that source offset `pos` is at the top. Returns false if nothing is rendered there. */
  scrollToPos(pos: number): boolean {
    if (pos <= 0) {
      this.el.scrollTop = 0;
      return true;
    }
    const el = this.elementAt(pos);
    if (!el) return false;
    this.scrollElementToTop(el);
    return true;
  }
}
