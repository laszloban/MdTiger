// Live preview (S18, FR-EDIT-04, NFR-09): the source editor drawn rendered in place. The document stays plain Markdown
// text; only decorations change what is drawn. A line shows its Markdown while a selection touches it; a block drawn as a
// widget (code, table, math, alert) shows its Markdown while a selection touches the block.
//
// Two layers:
// - inline (ViewPlugin, visible ranges only): hidden marks, heading and quote line styles, images, inline math, task
//   checkboxes, bullets, rules;
// - blocks (StateField, because block widgets must come from state): top-level code blocks (with Mermaid and ```math),
//   tables, display math and alerts, drawn by the same renderer as the rendered view. The field walks only the top-level
//   nodes of the parsed tree and builds no DOM; CodeMirror draws a widget only when it is in view.
//
// Loaded lazily (createEditor.ts `setLivePreview`) the first time a tab enters Live.

import { syntaxTree } from "@codemirror/language";
import { markdownLanguage } from "@codemirror/lang-markdown";
import { EditorSelection, Prec, StateEffect, StateField, type EditorState, type Extension, type Range, type Text, type Transaction } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, keymap, ViewPlugin, type ViewUpdate, WidgetType } from "@codemirror/view";
import type { SyntaxNode, Tree } from "@lezer/common";
import type { MarkdownParser } from "@lezer/markdown";
import type { Host } from "../host/host";
import { addChrome, blockCode, copyPlain, flashCopied, Highlighter } from "../render/code";
import { ImageLoader } from "../render/images";
import { addMermaidChrome, MermaidRenderer, onMermaidClick } from "../render/mermaid";
import { alertType, renderBlock, RenderContext } from "../render/render";
import { blockElements } from "../render/view";
import { mathSource } from "./mathSyntax";
import { lezerMarkdownExtensions } from "./markdownSupport";

export interface LiveDeps {
  host: Pick<Host, "fileUrl" | "log">;
  /** The path of the document (null while it is untitled): relative images resolve against it. */
  docPath(): string | null;
  /** A task checkbox was clicked: toggle the marker at this offset (one transaction). False if there is no marker. */
  toggleTask(markerFrom: number): boolean;
  /** Ctrl+click on a link inside a rendered block. */
  followLink(href: string): void;
}

// ------------------------------------------------------------------ shared state of one editor

/** What the widgets of one editor share: the lazy renderers of code, diagrams, math and images. */
class LiveContext {
  private highlighter: Highlighter | null = null;
  private mermaid: MermaidRenderer | null = null;
  private math: Promise<import("../render/math").MathRenderer> | null = null;
  readonly images: ImageLoader;

  constructor(readonly deps: LiveDeps) {
    this.images = new ImageLoader({ host: deps.host, docPath: deps.docPath });
  }

  /** Decorates a rendered block as the rendered view does (rich.ts): code chrome and highlighting, Mermaid, math, images. */
  decorate(root: HTMLElement, scroller: HTMLElement): void {
    contexts.add(this);
    for (const e of Array.from(root.querySelectorAll<HTMLElement>(".code-block"))) {
      addChrome(e);
      (this.highlighter ??= new Highlighter(scroller)).observe(e);
    }
    for (const e of Array.from(root.querySelectorAll<HTMLElement>(".mermaid-block"))) {
      addMermaidChrome(e);
      (this.mermaid ??= new MermaidRenderer(scroller)).observe(e);
    }
    this.images.attach([root]);
    const math = Array.from(root.querySelectorAll<HTMLElement>(".math-inline, .math-display"));
    if (math.length) void this.mathRenderer(scroller).then((m) => m.decorate(math));
  }

  mathRenderer(scroller: HTMLElement): Promise<import("../render/math").MathRenderer> {
    this.math ??= import("../render/math").then((m) => new m.MathRenderer(scroller, (level, msg) => this.deps.host.log(level, msg)));
    return this.math;
  }

  rerenderDiagrams(): void {
    this.mermaid?.rerenderAll();
  }

  destroy(): void {
    this.highlighter?.disconnect();
    this.mermaid?.disconnect();
    void this.math?.then((m) => m.disconnect());
    this.highlighter = this.mermaid = this.math = null;
    contexts.delete(this);
  }
}

const contexts = new Set<LiveContext>();

/** The Mermaid theme changed (S08): diagrams drawn in live editors follow, as the rendered view's do. */
export function rerenderLiveDiagrams(): void {
  for (const c of contexts) c.rerenderDiagrams();
}

// ------------------------------------------------------------------ what shows raw

/** The line numbers a selection range touches. */
function activeLines(state: EditorState): Set<number> {
  const out = new Set<number>();
  for (const r of state.selection.ranges) {
    const a = state.doc.lineAt(r.from).number;
    const b = state.doc.lineAt(r.to).number;
    for (let l = a; l <= b && l - a < 5000; l++) out.add(l);
  }
  return out;
}

/** Whether a selection range touches [from, to] (both ends included: a cursor right after a block is in it). */
function touched(state: EditorState, from: number, to: number): boolean {
  for (const r of state.selection.ranges) if (r.from <= to && r.to >= from) return true;
  return false;
}

// ------------------------------------------------------------------ block layer

/** A top-level block drawn as one widget: whole lines from `from` to `to`. */
export interface LiveBlock {
  from: number;
  to: number;
  kind: "code" | "mermaid" | "math" | "table" | "alert";
}

/** The candidates of a tree, cached per tree (a selection change keeps the tree). */
const blockCache = new WeakMap<Tree, { doc: Text; window: LiveWindow | null; blocks: LiveBlock[] }>();

/**
 * The part of the document whose blocks are drawn as widgets: the viewport with a wide margin, so that a block becomes a
 * widget well before it scrolls into view (no jump on screen). Walking every top-level node of a 2 MB document on each
 * keystroke cost about 6 ms; the window keeps that walk to a few thousand nodes.
 */
interface LiveWindow {
  from: number;
  to: number;
}
/** Characters on each side of the viewport. */
export const WINDOW_MARGIN = 60_000;
const setWindow = StateEffect.define<LiveWindow>();
const windowField = StateField.define<LiveWindow>({
  create: (state) => ({ from: 0, to: Math.min(state.doc.length, 2 * WINDOW_MARGIN) }),
  update(w, tr) {
    for (const e of tr.effects) if (e.is(setWindow)) return e.value;
    return tr.docChanged ? { from: tr.changes.mapPos(w.from, -1), to: tr.changes.mapPos(w.to, 1) } : w;
  },
});

function lineSpan(doc: Text, from: number, to: number): { from: number; to: number } {
  const first = doc.lineAt(from);
  // A node that ends at the start of a line (after the line break) ends on the line before.
  const endAt = to > from && doc.lineAt(to).from === to ? to - 1 : to;
  return { from: first.from, to: doc.lineAt(Math.min(endAt, doc.length)).to };
}

function blockKind(node: SyntaxNode, doc: Text): LiveBlock["kind"] | null {
  switch (node.name) {
    case "FencedCode": {
      const info = node.getChild("CodeInfo");
      const lang = info ? doc.sliceString(info.from, info.to).trim().split(/\s+/)[0].toLowerCase() : "";
      // An unclosed fence runs to the end of the document: it stays raw until it is closed.
      if (node.getChildren("CodeMark").length < 2) return null;
      return lang === "mermaid" ? "mermaid" : lang === "math" ? "math" : "code";
    }
    case "CodeBlock":
      return "code";
    case "Table":
      return "table";
    case "BlockMath": {
      const marks = node.getChildren("BlockMathMark");
      return marks.length >= 2 ? "math" : null;
    }
    case "Blockquote": {
      let first = node.firstChild;
      while (first && first.name === "QuoteMark") first = first.nextSibling;
      if (!first || first.name !== "Paragraph") return null;
      const line = doc.lineAt(first.from);
      return alertType(doc.sliceString(first.from, Math.min(line.to, first.to))) ? "alert" : null;
    }
  }
  return null;
}

const CANDIDATES = new Set(["FencedCode", "CodeBlock", "Table", "BlockMath", "Blockquote"]);

/** The top-level blocks of the parsed part of the document that are drawn as widgets. */
export function liveBlocks(state: EditorState): LiveBlock[] {
  const tree = syntaxTree(state);
  const win = state.field(windowField, false) ?? null;
  const hit = blockCache.get(tree);
  if (hit && hit.doc === state.doc && hit.window === win) return hit.blocks;
  const doc = state.doc;
  const blocks: LiveBlock[] = [];
  const complete = tree.length >= doc.length;
  // A cursor, not SyntaxNode siblings: a 2 MB document has tens of thousands of top-level nodes, walked on every edit.
  const cur = tree.cursor();
  if (win ? cur.childAfter(win.from) : cur.firstChild()) {
    do {
      if (win && cur.from > win.to) break;
      // The last node of a partial parse may be cut short.
      if (!complete && cur.to >= tree.length) break;
      if (!CANDIDATES.has(cur.name)) continue;
      const kind = blockKind(cur.node, doc);
      if (kind) blocks.push({ ...lineSpan(doc, cur.from, cur.to), kind });
    } while (cur.nextSibling());
  }
  blockCache.set(tree, { doc, window: win, blocks });
  return blocks;
}

/** The parser of the editor (GFM plus MdTiger's extensions), for rendering one block on its own. */
const blockParser = (markdownLanguage.parser as MarkdownParser).configure(lezerMarkdownExtensions);

/** Renders a block's Markdown with the rendered view's renderer. Offsets in `data-from` are relative to the block. */
export function renderLiveBlock(text: string): HTMLElement[] {
  const tree = blockParser.parse(text);
  const ctx = new RenderContext(text, tree);
  const els: HTMLElement[] = [];
  for (let c = tree.topNode.firstChild; c; c = c.nextSibling) els.push(...blockElements(renderBlock(ctx, c)));
  return els;
}

class BlockWidget extends WidgetType {
  private source: string | null = null;

  /** The text is read from `doc` only when it is needed (drawing, comparing a drawn widget): the field makes a widget for
   *  every block of the document on each edit. */
  constructor(
    readonly doc: Text,
    readonly from: number,
    readonly to: number,
    readonly kind: LiveBlock["kind"],
    readonly ctx: LiveContext,
  ) {
    super();
  }

  get text(): string {
    return (this.source ??= this.doc.sliceString(this.from, this.to));
  }

  eq(o: BlockWidget): boolean {
    if (o.kind !== this.kind || o.to - o.from !== this.to - this.from) return false;
    if (o.doc === this.doc && o.from === this.from) return true;
    return o.text === this.text;
  }

  get estimatedHeight(): number {
    const lines = this.doc.lineAt(this.to).number - this.doc.lineAt(this.from).number + 1;
    if (this.kind === "mermaid") return 300;
    if (this.kind === "math") return 60;
    return Math.max(1, lines) * 24 + 16;
  }

  toDOM(view: EditorView): HTMLElement {
    const wrap = document.createElement("div");
    wrap.className = `lp-block lp-block-${this.kind} rendered-doc`;
    wrap.append(...renderLiveBlock(this.text));
    this.ctx.decorate(wrap, view.scrollDOM);
    wrap.addEventListener("mousedown", (e) => onBlockMouseDown(e, wrap, view, this.ctx));
    wrap.addEventListener("click", (e) => onBlockClick(e, wrap));
    return wrap;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

/** A mouse press on a rendered block puts the cursor at the source of what was pressed, which shows the block's Markdown. */
function onBlockMouseDown(e: MouseEvent, wrap: HTMLElement, view: EditorView, ctx: LiveContext): void {
  if (e.button !== 0) return;
  const t = e.target as Element | null;
  if (!t) return;
  // Buttons (Copy, Source, Zoom) act on click; the press must not move the cursor away from them.
  if (t.closest("button")) {
    e.preventDefault();
    return;
  }
  const a = t.closest("a[href]");
  if (a && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    ctx.deps.followLink(a.getAttribute("href") ?? "");
    return;
  }
  e.preventDefault();
  const el = t.closest<HTMLElement>("[data-from]");
  const rel = el && wrap.contains(el) ? Number(el.dataset.from) || 0 : 0;
  const start = view.posAtDOM(wrap);
  const pos = Math.min(start + rel, view.state.doc.length);
  view.dispatch({ selection: EditorSelection.cursor(pos), scrollIntoView: true, userEvent: "select.pointer" });
  view.focus();
}

function onBlockClick(e: MouseEvent, wrap: HTMLElement): void {
  const t = e.target as Element | null;
  const btn = t?.closest<HTMLElement>("button");
  if (!t || !btn || !wrap.contains(btn)) return;
  if (onMermaidClick(t)) return;
  if (btn.classList.contains("copy-btn")) {
    const block = btn.closest<HTMLElement>(".code-block");
    if (block) void copyPlain(blockCode(block)).then(() => flashCopied(btn));
  }
}

const rawLine = Decoration.line({ class: "lp-raw" });

/**
 * The block decorations. `old` (with the transaction that led here) lets an unchanged block keep its decoration object:
 * CodeMirror compares the old and new sets of the whole document after every edit, and identical objects are not compared
 * at all (a 2 MB document has thousands of blocks; comparing new widgets by their text cost several ms per keystroke).
 */
function buildBlocks(state: EditorState, ctx: LiveContext, old?: DecorationSet, tr?: Transaction): DecorationSet {
  const keep = new Map<string, Decoration>();
  if (old && tr) {
    const end = tr.startState.doc.length;
    old.between(0, end, (from, to, deco) => {
      if (!(deco.spec.widget instanceof BlockWidget)) return;
      if (tr.docChanged && tr.changes.touchesRange(from, to)) return;
      const a = tr.changes.mapPos(from, 1);
      const b = tr.changes.mapPos(to, -1);
      keep.set(`${a}:${b}:${(deco.spec.widget as BlockWidget).kind}`, deco);
    });
  }
  const ranges: Range<Decoration>[] = [];
  for (const b of liveBlocks(state)) {
    if (touched(state, b.from, b.to)) {
      // Shown raw: monospace lines, so a table or code block lines up while it is edited.
      for (let pos = b.from; pos <= b.to; ) {
        const line = state.doc.lineAt(pos);
        ranges.push(rawLine.range(line.from));
        pos = line.to + 1;
      }
      continue;
    }
    const deco = keep.get(`${b.from}:${b.to}:${b.kind}`) ?? Decoration.replace({ widget: new BlockWidget(state.doc, b.from, b.to, b.kind, ctx), block: true });
    ranges.push(deco.range(b.from, b.to));
  }
  return Decoration.set(ranges, true);
}

function blockLayer(ctx: LiveContext): StateField<DecorationSet> {
  return StateField.define<DecorationSet>({
    create: (state) => buildBlocks(state, ctx),
    update(deco, tr) {
      if (tr.docChanged || tr.selection || syntaxTree(tr.startState) !== syntaxTree(tr.state) || tr.effects.some((e) => e.is(setWindow)))
        return buildBlocks(tr.state, ctx, deco, tr);
      return deco;
    },
    provide: (f) => EditorView.decorations.from(f),
  });
}

/** The blocks drawn as widgets right now (not touched by a selection). */
function hiddenBlocks(state: EditorState): LiveBlock[] {
  return liveBlocks(state).filter((b) => !touched(state, b.from, b.to));
}

// ------------------------------------------------------------------ inline layer

class ImageWidget extends WidgetType {
  constructor(
    readonly target: string,
    readonly alt: string,
    readonly ctx: LiveContext,
  ) {
    super();
  }
  eq(o: ImageWidget) {
    return o.target === this.target && o.alt === this.alt;
  }
  toDOM(view: EditorView) {
    const span = document.createElement("span");
    span.className = "lp-image image-placeholder";
    span.dataset.src = this.target;
    span.title = this.target;
    span.textContent = this.alt || this.target;
    // Same loader as the rendered view: relative paths, failures and the alt text box.
    this.ctx.images.attach([span]);
    cursorOnPress(span, view);
    return span;
  }
  ignoreEvent() {
    return true;
  }
}

class MathWidget extends WidgetType {
  constructor(
    readonly tex: string,
    readonly display: boolean,
    readonly source: string,
    readonly ctx: LiveContext,
  ) {
    super();
  }
  eq(o: MathWidget) {
    return o.source === this.source;
  }
  toDOM(view: EditorView) {
    const span = document.createElement("span");
    // `$$…$$` inside a line flows with the text, as in the Rendered view (#14).
    span.className = "math-inline lp-math";
    span.dataset.tex = this.tex;
    if (this.display) span.dataset.dollars = "2";
    span.textContent = this.source;
    void this.ctx.mathRenderer(view.scrollDOM).then((m) => m.decorate([span]));
    cursorOnPress(span, view);
    return span;
  }
  ignoreEvent() {
    return true;
  }
}

class CheckboxWidget extends WidgetType {
  constructor(
    readonly checked: boolean,
    readonly ctx: LiveContext,
  ) {
    super();
  }
  eq(o: CheckboxWidget) {
    return o.checked === this.checked;
  }
  toDOM(view: EditorView) {
    const box = document.createElement("input");
    box.type = "checkbox";
    box.className = "task-box lp-task";
    box.checked = this.checked;
    box.addEventListener("mousedown", (e) => {
      // Toggle on the press: the cursor stays where it is, so the line does not turn raw under the pointer.
      e.preventDefault();
      if (e.button !== 0) return;
      const from = view.posAtDOM(box);
      if (!this.ctx.deps.toggleTask(from)) this.ctx.deps.host.log("warn", `task marker not found at offset ${from}`);
    });
    box.addEventListener("click", (e) => e.preventDefault());
    return box;
  }
  ignoreEvent() {
    return true;
  }
}

class BulletWidget extends WidgetType {
  eq() {
    return true;
  }
  toDOM(view: EditorView) {
    const s = document.createElement("span");
    s.className = "lp-bullet";
    cursorOnPress(s, view);
    return s;
  }
  ignoreEvent() {
    return true;
  }
}

class RuleWidget extends WidgetType {
  eq() {
    return true;
  }
  toDOM(view: EditorView) {
    const s = document.createElement("span");
    s.className = "lp-hr";
    cursorOnPress(s, view);
    return s;
  }
  ignoreEvent() {
    return true;
  }
}

/** A press on an inline widget puts the cursor at the widget's source (its line then shows raw). */
function cursorOnPress(el: HTMLElement, view: EditorView): void {
  el.addEventListener("mousedown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    view.dispatch({ selection: EditorSelection.cursor(view.posAtDOM(el)), userEvent: "select.pointer" });
    view.focus();
  });
}

const hide = Decoration.replace({});
const lineClass = (cls: string) => Decoration.line({ class: cls });
const markClass = (cls: string) => Decoration.mark({ class: cls });

/** The inline decorations of the visible ranges. Exported for the tests. */
export function inlineDecorations(view: EditorView, ctx: LiveContext): DecorationSet {
  const { state } = view;
  const doc = state.doc;
  const active = activeLines(state);
  const lineOf = (pos: number) => doc.lineAt(pos).number;
  const isActive = (from: number, to = from) => {
    const a = lineOf(from);
    const b = lineOf(to);
    for (let l = a; l <= b; l++) if (active.has(l)) return true;
    return false;
  };
  const out: Range<Decoration>[] = [];
  const seen = new Set<string>();
  const add = (key: string, r: Range<Decoration>) => {
    if (seen.has(key)) return;
    seen.add(key);
    out.push(r);
  };
  const tree = syntaxTree(state);

  for (const { from, to } of view.visibleRanges) {
    tree.iterate({
      from,
      to,
      enter(n) {
        // Blocks drawn as widgets, and raw ones, get nothing inline (a raw table must line up).
        if (n.node.parent?.name === "Document" && blockKind(n.node, doc)) return false;
        const name = n.name;
        const h = /^ATXHeading(\d)$/.exec(name);
        if (h) {
          const line = doc.lineAt(n.from);
          add(`h${line.from}`, lineClass(`lp-h lp-h${h[1]}`).range(line.from));
          if (!active.has(line.number)) {
            const marks = n.node.getChildren("HeaderMark");
            for (const [i, m] of marks.entries()) {
              // The opening marks with the space after them; closing marks with the spaces before them.
              if (i === 0) {
                const end = Math.min(m.to + (doc.sliceString(m.to, m.to + 1) === " " ? 1 : 0), line.to);
                if (end > m.from) add(`hm${m.from}`, hide.range(m.from, end));
              } else if (i > 0) {
                let s = m.from;
                while (s > line.from && doc.sliceString(s - 1, s) === " ") s--;
                add(`hm${s}`, hide.range(s, m.to));
              }
            }
          }
          return undefined;
        }
        const sh = /^SetextHeading(\d)$/.exec(name);
        if (sh) {
          const mark = n.node.getChild("HeaderMark");
          const textEnd = mark ? mark.from : n.to;
          for (let pos = n.from; pos < textEnd; ) {
            const line = doc.lineAt(pos);
            add(`h${line.from}`, lineClass(`lp-h lp-h${sh[1]}`).range(line.from));
            pos = line.to + 1;
          }
          if (mark && !isActive(n.from, n.to)) {
            const ml = doc.lineAt(mark.from);
            add(`sm${ml.from}`, lineClass("lp-setext-mark").range(ml.from));
            add(`smh${mark.from}`, hide.range(mark.from, mark.to));
          }
          return undefined;
        }
        switch (name) {
          case "Strikethrough":
            add(`del${n.from}`, markClass("lp-del").range(n.from, n.to));
            return undefined;
          case "EmphasisMark":
          case "StrikethroughMark":
            if (!isActive(n.from)) add(`m${n.from}`, hide.range(n.from, n.to));
            return false;
          case "InlineCode": {
            add(`ic${n.from}`, markClass("lp-icode").range(n.from, n.to));
            if (!isActive(n.from, n.to)) for (const m of n.node.getChildren("CodeMark")) add(`m${m.from}`, hide.range(m.from, m.to));
            return false;
          }
          case "Link": {
            const marks = n.node.getChildren("LinkMark");
            const url = n.node.getChild("URL");
            const label = n.node.getChild("LinkLabel");
            // `[text]` alone may be plain text ("[sic]"): only links with a target or a reference label are drawn.
            if (marks.length < 2 || (!url && !label)) return undefined;
            const textFrom = marks[0].to;
            const textTo = marks[1].from;
            if (textTo > textFrom) add(`l${n.from}`, markClass("lp-link").range(textFrom, textTo));
            if (!isActive(n.from, n.to)) {
              add(`lo${n.from}`, hide.range(n.from, textFrom));
              add(`lc${textTo}`, hide.range(textTo, n.to));
            }
            return undefined;
          }
          case "Autolink": {
            add(`l${n.from}`, markClass("lp-link").range(n.from, n.to));
            if (!isActive(n.from, n.to)) for (const m of n.node.getChildren("LinkMark")) add(`m${m.from}`, hide.range(m.from, m.to));
            return false;
          }
          case "URL":
            if (n.node.parent?.name === "Paragraph" || n.node.parent?.name === "TableCell") add(`l${n.from}`, markClass("lp-link").range(n.from, n.to));
            return false;
          case "Image": {
            if (isActive(n.from, n.to) || lineOf(n.from) !== lineOf(n.to)) return false;
            const marks = n.node.getChildren("LinkMark");
            const url = n.node.getChild("URL");
            if (!url || marks.length < 2) return false;
            const target = doc.sliceString(url.from, url.to).replace(/^<|>$/g, "");
            const alt = doc.sliceString(marks[0].to, marks[1].from);
            add(`i${n.from}`, Decoration.replace({ widget: new ImageWidget(target, alt, ctx) }).range(n.from, n.to));
            return false;
          }
          case "InlineMath": {
            if (isActive(n.from, n.to)) return false;
            const src = doc.sliceString(n.from, n.to);
            const m = mathSource(
              { name: n.name, from: 0, to: src.length, getChildren: (c: string) => n.node.getChildren(c).map((x) => ({ from: x.from - n.from, to: x.to - n.from })) },
              src,
            );
            add(`im${n.from}`, Decoration.replace({ widget: new MathWidget(m.tex, m.display, src, ctx) }).range(n.from, n.to));
            return false;
          }
          case "Task": {
            const tm = n.node.getChild("TaskMarker");
            if (tm && !isActive(tm.from)) {
              const checked = /\[[xX]\]/.test(doc.sliceString(tm.from, tm.to));
              add(`t${tm.from}`, Decoration.replace({ widget: new CheckboxWidget(checked, ctx) }).range(tm.from, tm.to));
            }
            return undefined;
          }
          case "ListMark": {
            const item = n.node.parent;
            const list = item?.parent;
            if (!item || list?.name !== "BulletList" || isActive(n.from)) return false;
            if (item.getChild("Task")) {
              // A task item shows its checkbox only, as GitHub does.
              const end = Math.min(n.to + (doc.sliceString(n.to, n.to + 1) === " " ? 1 : 0), doc.lineAt(n.from).to);
              add(`lm${n.from}`, hide.range(n.from, end));
            } else {
              add(`lm${n.from}`, Decoration.replace({ widget: new BulletWidget() }).range(n.from, n.to));
            }
            return false;
          }
          case "Blockquote": {
            for (let pos = Math.max(n.from, from); pos <= Math.min(n.to, to); ) {
              const line = doc.lineAt(pos);
              add(`q${line.from}`, lineClass("lp-quote").range(line.from));
              pos = line.to + 1;
            }
            return undefined;
          }
          case "QuoteMark": {
            if (isActive(n.from)) return false;
            const end = Math.min(n.to + (doc.sliceString(n.to, n.to + 1) === " " ? 1 : 0), doc.lineAt(n.from).to);
            add(`qm${n.from}`, hide.range(n.from, end));
            return false;
          }
          case "HorizontalRule": {
            if (isActive(n.from, n.to)) return false;
            add(`hr${n.from}`, Decoration.replace({ widget: new RuleWidget() }).range(n.from, n.to));
            return false;
          }
          case "Escape":
            if (!isActive(n.from)) add(`e${n.from}`, hide.range(n.from, n.from + 1));
            return false;
          case "FencedCode":
          case "CodeBlock":
          case "FrontMatter":
          case "HTMLBlock":
          case "CommentBlock":
            return false;
        }
        return undefined;
      },
    });
  }
  return Decoration.set(out, true);
}

function inlineLayer(ctx: LiveContext): Extension {
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      private pending = false;
      private gone = false;
      constructor(view: EditorView) {
        this.decorations = inlineDecorations(view, ctx);
        this.follow(view);
      }
      update(u: ViewUpdate) {
        if (u.docChanged || u.viewportChanged || u.selectionSet || syntaxTree(u.startState) !== syntaxTree(u.state)) this.decorations = inlineDecorations(u.view, ctx);
        if (u.viewportChanged) this.follow(u.view);
      }
      /** Moves the block window when the viewport nears its edge (a dispatch cannot happen inside an update). */
      follow(view: EditorView) {
        if (this.pending) return;
        const want = (v: EditorView) => {
          const w = v.state.field(windowField, false);
          const { from, to } = v.viewport;
          const len = v.state.doc.length;
          if (!w) return null;
          const half = WINDOW_MARGIN / 2;
          if (w.from <= Math.max(0, from - half) && w.to >= Math.min(len, to + half)) return null;
          return { from: Math.max(0, from - WINDOW_MARGIN), to: Math.min(len, to + WINDOW_MARGIN) };
        };
        if (!want(view)) return;
        this.pending = true;
        queueMicrotask(() => {
          this.pending = false;
          if (this.gone) return;
          const next = want(view);
          if (next) view.dispatch({ effects: setWindow.of(next) });
        });
      }
      destroy() {
        this.gone = true;
        ctx.destroy();
      }
    },
    { decorations: (v) => v.decorations },
  );
}

// ------------------------------------------------------------------ keys

/** ArrowDown above a rendered block and ArrowUp below it move into the block (its first or last line) instead of over it. */
export function enterBlock(forward: boolean): (view: EditorView) => boolean {
  return (view) => {
    const sel = view.state.selection;
    if (sel.ranges.length > 1 || !sel.main.empty) return false;
    const doc = view.state.doc;
    const line = doc.lineAt(sel.main.head);
    const blocks = hiddenBlocks(view.state);
    const b = forward
      ? line.number < doc.lines && blocks.find((x) => x.from === line.to + 1)
      : line.number > 1 && blocks.find((x) => x.to === line.from - 1);
    if (!b) return false;
    // Inside a wrapped line the arrow moves within the line: only from its last (first) visual row does it enter the block.
    if (doc.lineAt(view.moveVertically(sel.main, forward).head).number === line.number) return false;
    view.dispatch({ selection: EditorSelection.cursor(forward ? b.from : doc.lineAt(b.to).from), scrollIntoView: true, userEvent: "select" });
    return true;
  };
}

// ------------------------------------------------------------------ the extension

/** The live-preview extension for one editor. */
export function livePreview(deps: LiveDeps): Extension {
  const ctx = new LiveContext(deps);
  return [
    windowField,
    blockLayer(ctx),
    inlineLayer(ctx),
    Prec.high(
      keymap.of([
        { key: "ArrowDown", run: enterBlock(true) },
        { key: "ArrowUp", run: enterBlock(false) },
      ]),
    ),
    EditorView.editorAttributes.of({ class: "lp-on" }),
  ];
}
