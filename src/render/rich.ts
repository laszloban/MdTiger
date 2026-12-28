// The interactive side of the rendered view (S05): code blocks, Mermaid,
// images, links and task checkboxes. One RichContent per RenderedView. It
// decorates the elements a render creates (idempotently: kept elements of an
// incremental render are decorated already) and handles clicks and copying.

import type { Host } from "../host/host";
import { addChrome, blockCode, copyPlain, flashCopied, Highlighter, onCopyEvent, selectRenderedDocument } from "./code";
import { clipboardImpl, loadClipboardImpl } from "../clipboard/lazy";
import { ImageLoader } from "./images";
import type { MathRenderer } from "./math";

/** The renderer's math elements (math.ts, which is loaded with the first of them). */
const MATH_SELECTOR = ".math-inline, .math-display";
import { addMermaidChrome, MermaidRenderer, onMermaidClick } from "./mermaid";
import type { RenderedView } from "./view";

export interface RichDeps {
  host: Pick<Host, "fileUrl" | "log">;
  /** The path of the document this view shows (null while it is untitled). */
  docPath(): string | null;
  /** A link was clicked. `href` is the target as written in the document. */
  followLink(href: string): void;
  /** A task checkbox was clicked: toggle the marker at this source offset. False if the source there is not a task marker. */
  toggleTask(markerFrom: number): boolean;
  /** Shows (or, with null, clears) the target of the link under the pointer. */
  hoverLink(href: string | null): void;
  /** Ctrl+Z / Ctrl+Y pressed while the rendered view has the focus. */
  undo(redo: boolean): void;
}

const SELECTOR = ".code-block, .mermaid-block, .image-placeholder";

export class RichContent {
  readonly images: ImageLoader;
  private readonly highlighter: Highlighter;
  private readonly mermaid: MermaidRenderer;
  /** Loaded with the first formula (math.ts pulls in MathJax only when one is typeset). */
  private math: Promise<MathRenderer> | null = null;
  /** The math module once it is there: a copy event must be answered at once. Any formula in the view has loaded it. */
  private mathModule: typeof import("./math") | null = null;

  constructor(
    private readonly view: RenderedView,
    private readonly d: RichDeps,
  ) {
    this.images = new ImageLoader({ host: d.host, docPath: d.docPath });
    this.highlighter = new Highlighter(view.el);
    this.mermaid = new MermaidRenderer(view.el);
    view.onElements = (els) => this.decorate(els);
    const el = view.el;
    el.addEventListener("click", (e) => this.onClick(e));
    el.addEventListener("copy", (e) => {
      // A selection with formulas copies their TeX (S13).
      if (this.mathModule?.onMathCopy(e, el)) return;
      // A selection inside one code block: plain text only (FR-CODE-08).
      onCopyEvent(e, el);
      if (e.defaultPrevented) return;
      // Anything else: plain text plus clean HTML (S15, FR-EXPORT-03). The cleaner loads lazily (when the app is idle);
      // a copy before it is there is the browser's own copy.
      const clip = clipboardImpl();
      if (clip) clip.copyRenderedRich(e, el, this.d.docPath());
      else void loadClipboardImpl();
    });
    el.addEventListener("keydown", (e) => this.onKey(e));
    el.addEventListener("mouseover", (e) => {
      const t = e.target as Element | null;
      const a = t?.closest?.("a");
      this.d.hoverLink(a && el.contains(a) ? (a.getAttribute("href") ?? null) : null);
      // Inline code gets a copy button (FR-CODE-07, S16); its module loads with the first hover.
      const c = t?.closest?.<HTMLElement>(":not(pre) > code");
      if (c) void import("./inlineCopy").then((m) => m.showInlineCopy(c, el));
    });
    el.addEventListener("mouseleave", () => this.d.hoverLink(null));
  }

  /** Re-renders the diagrams (the theme changed: S08). */
  rerenderDiagrams(): void {
    this.mermaid.rerenderAll();
  }

  /** Makes everything lazy ready for print (S11): all code blocks highlighted, all diagrams rendered (with a light copy when
   *  `darkTheme`), all images loaded or failed. Resolves when done; a stuck image does not hold it longer than a few seconds. */
  async prepareForPrint(darkTheme: boolean): Promise<void> {
    const root = this.view.doc;
    const blocks = Array.from(root.querySelectorAll<HTMLElement>(".code-block[data-lang]"));
    await Promise.all(blocks.map((b) => this.highlighter.highlight(b)));
    const deadline = Date.now() + 5000;
    while (root.querySelector('.code-block[data-hl="pending"]') && Date.now() < deadline) await new Promise((r) => setTimeout(r, 20));
    await this.mermaid.prepareForPrint(darkTheme);
    if (this.math || root.querySelector(MATH_SELECTOR)) await (await this.mathRenderer()).prepareForPrint();
    // The text of a web link is its address: print it once.
    for (const a of Array.from(root.querySelectorAll<HTMLAnchorElement>('a[href^="http"]'))) {
      const same = (a.textContent ?? "").trim() === (a.getAttribute("href") ?? "");
      a.toggleAttribute("data-print-same", same);
    }
    const imgs = Array.from(root.querySelectorAll<HTMLImageElement>("img.md-image"));
    for (const img of imgs) img.loading = "eager"; // lazy images in a pane that is not shown never load
    await Promise.race([
      Promise.all(
        imgs.map((img) =>
          img.complete || img.hidden
            ? Promise.resolve()
            : new Promise<void>((res) => {
                img.addEventListener("load", () => res(), { once: true });
                img.addEventListener("error", () => res(), { once: true });
              }),
        ),
      ),
      new Promise((r) => setTimeout(r, 6000)),
    ]);
  }

  /** Decorates the code blocks, diagrams and images in `roots` (and the roots themselves). */
  decorate(roots: HTMLElement[]): void {
    for (const root of roots) {
      if (root.matches(SELECTOR)) this.one(root);
      for (const e of Array.from(root.querySelectorAll<HTMLElement>(SELECTOR))) this.one(e);
    }
    if (roots.some((r) => r.matches(MATH_SELECTOR) || r.querySelector(MATH_SELECTOR))) void this.mathRenderer().then((m) => m.decorate(roots));
  }

  private mathRenderer(): Promise<MathRenderer> {
    this.math ??= import("./math").then((m) => {
      this.mathModule = m;
      return new m.MathRenderer(this.view.el, (level, msg) => this.d.host.log(level, msg));
    });
    return this.math;
  }

  private one(e: HTMLElement): void {
    if (e.classList.contains("code-block")) {
      addChrome(e);
      this.highlighter.observe(e);
    } else if (e.classList.contains("mermaid-block")) {
      addMermaidChrome(e);
      this.mermaid.observe(e);
    } else if (e.classList.contains("image-placeholder")) {
      this.images.attach([e]);
    }
  }

  private onClick(e: MouseEvent): void {
    const t = e.target as Element | null;
    if (!t || e.button !== 0) return;

    // Task checkbox: the click already toggled the box (optimistic); make the source follow.
    if (t instanceof HTMLInputElement && t.classList.contains("task-box")) {
      const from = Number(t.dataset.from);
      if (!Number.isFinite(from) || !this.d.toggleTask(from)) {
        t.checked = !t.checked; // the source no longer has a marker there: undo the optimistic change
        this.d.host.log("warn", `task marker not found at offset ${t.dataset.from}`);
      }
      // Keep the focus in the view so Ctrl+Z reaches it, even after the block is re-rendered.
      this.view.el.focus({ preventScroll: true });
      return;
    }

    // Copy and toggle buttons of code and Mermaid blocks.
    const btn = t.closest<HTMLElement>("button");
    if (btn && this.view.el.contains(btn)) {
      if (onMermaidClick(t)) return;
      if (btn.classList.contains("copy-btn")) {
        const block = btn.closest<HTMLElement>(".code-block");
        if (block) void copyPlain(blockCode(block)).then(() => flashCopied(btn));
        return;
      }
    }

    // Links: a plain click follows (Rendered and Split).
    const a = t.closest("a");
    if (a && this.view.el.contains(a)) {
      // A selection drag that ends on a link is not a click on it.
      if (!getSelection()?.isCollapsed && getSelection()?.toString()) return;
      const href = a.getAttribute("href");
      if (href) this.d.followLink(href);
    }
  }

  private onKey(e: KeyboardEvent): void {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    // Select all selects the document, not the app chrome around it (FR-APP-07).
    if (e.code === "KeyA" && !e.shiftKey) {
      e.preventDefault();
      selectRenderedDocument(this.view.el);
      return;
    }
    // Undo and redo work on the source, also while only the rendered view is shown (a checkbox click is undoable).
    if (e.code === "KeyZ" && !e.shiftKey) {
      e.preventDefault();
      this.d.undo(false);
    } else if (e.code === "KeyY" || (e.code === "KeyZ" && e.shiftKey)) {
      e.preventDefault();
      this.d.undo(true);
    }
  }
}
