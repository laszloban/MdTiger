// TeX math in the rendered view (S13, FR-MD-06). This module itself is loaded lazily too (rich.ts, main.ts),
// the first time a document has a formula or the math help or autocomplete needs a preview. The renderer emits `.math-inline` and `.math-display`
// elements with the TeX in `data-tex`; this module typesets them with MathJax when they come near the
// viewport, like the Mermaid diagrams (S05): MathJax is loaded with a dynamic `import()` the first time a
// formula needs it, never at startup. The SVG is cached by TeX source and display flag, so an incremental
// re-render (S04) does not typeset again. The SVG draws with `currentColor`: one picture fits the light and
// dark themes and print.
//
// A formula that fails shows its TeX source in a `.math-error` box with MathJax's message as its title;
// the message is logged once per formula. Never a pop-up (NFR-11).

import { NEAR_VIEWPORT_PX } from "./code";

/** The elements the renderer emits for math. */
export const MATH_SELECTOR = ".math-inline, .math-display";
const MATH = MATH_SELECTOR;

type Engine = typeof import("./mathjax");

let enginePromise: Promise<Engine> | null = null;
let loaded = false;

/** Whether the MathJax chunk has been requested (tests check it stays false for documents without math). */
export function mathLoaded(): boolean {
  return loaded;
}

function engine(): Promise<Engine> {
  loaded = true;
  enginePromise ??= import("./mathjax");
  return enginePromise;
}

export type TypesetResult = { svg: string } | { error: string };

// Bounded: a long session of editing formulas must not grow without limit.
const CACHE_MAX = 2000;
const cache = new Map<string, TypesetResult>();
const keyOf = (tex: string, display: boolean) => `${display ? "D" : "I"}\u0000${tex}`;
let typesetCount = 0;

/** How many formulas MathJax has actually typeset (cache misses); tests check incremental renders reuse the cache. */
export function mathTypesetCount(): number {
  return typesetCount;
}

/** The cached result for a formula, if it was typeset before. */
export function cachedMath(tex: string, display: boolean): TypesetResult | undefined {
  return cache.get(keyOf(tex, display));
}

let chain: Promise<unknown> = Promise.resolve();

/** Typesets one formula (cached). Never rejects: a TeX error comes back as `{ error }`. Runs one at a time. */
export function typeset(tex: string, display: boolean): Promise<TypesetResult> {
  const key = keyOf(tex, display);
  const hit = cache.get(key);
  if (hit) return Promise.resolve(hit);
  const run = async (): Promise<TypesetResult> => {
    const again = cache.get(key);
    if (again) return again;
    let result: TypesetResult;
    try {
      const { texToSvg } = await engine();
      typesetCount++;
      result = { svg: await texToSvg(tex, display) };
    } catch (e) {
      // MathJax's TexError is not an Error, but it has a message.
      const msg = (e as { message?: unknown } | null)?.message;
      result = { error: typeof msg === "string" ? msg : String(e) };
    }
    cache.delete(key);
    cache.set(key, result);
    if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value!);
    return result;
  };
  const p = chain.then(run, run);
  chain = p.catch(() => undefined);
  return p;
}

/** Puts a result into a math element: the SVG, or the source in an error box. */
export function applyMath(el: HTMLElement, result: TypesetResult): void {
  const tex = el.dataset.tex ?? "";
  if ("svg" in result) {
    el.innerHTML = result.svg;
    el.classList.remove("math-error");
    el.removeAttribute("title");
    el.dataset.state = "done";
  } else {
    el.textContent = sourceWithDelimiters(el);
    el.classList.add("math-error");
    el.title = `TeX error: ${result.error}`;
    el.dataset.state = "error";
  }
  el.setAttribute("role", "img");
  el.setAttribute("aria-label", tex);
}

/** Typesets the math elements of a rendered pane when they come near its viewport. */
export class MathRenderer {
  private observer: IntersectionObserver | null = null;
  private readonly logged = new Set<string>();

  constructor(
    private readonly scroller: HTMLElement,
    private readonly log: (level: "warn", msg: string) => void = () => undefined,
  ) {}

  /** Decorates the math elements in `roots` (and the roots themselves). Idempotent. */
  decorate(roots: HTMLElement[]): void {
    for (const root of roots) {
      if (root.matches(MATH)) this.observe(root);
      for (const e of Array.from(root.querySelectorAll<HTMLElement>(MATH))) this.observe(e);
    }
  }

  observe(el: HTMLElement): void {
    if (el.dataset.state) return;
    const tex = el.dataset.tex ?? "";
    const display = el.classList.contains("math-display");
    // Cache hit (an incremental re-render, the same formula twice): no observer, no MathJax.
    const hit = cachedMath(tex, display);
    if (hit) {
      this.finish(el, hit);
      return;
    }
    el.dataset.state = "pending";
    if (typeof IntersectionObserver === "undefined") {
      void this.render(el);
      return;
    }
    this.observer ??= new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          this.observer?.unobserve(e.target);
          void this.render(e.target as HTMLElement);
        }
      },
      { root: this.scroller, rootMargin: `${NEAR_VIEWPORT_PX}px 0px` },
    );
    this.observer.observe(el);
  }

  async render(el: HTMLElement): Promise<void> {
    if (el.dataset.state === "rendering" || el.dataset.state === "done" || el.dataset.state === "error") return;
    el.dataset.state = "rendering";
    const tex = el.dataset.tex ?? "";
    const result = await typeset(tex, el.classList.contains("math-display"));
    if (el.dataset.tex !== tex) return; // replaced while MathJax worked
    this.finish(el, result);
  }

  private finish(el: HTMLElement, result: TypesetResult): void {
    applyMath(el, result);
    if ("error" in result) {
      const key = `${el.dataset.tex}\u0000${result.error}`;
      if (!this.logged.has(key)) {
        this.logged.add(key);
        this.log("warn", `TeX error: ${result.error} in ${JSON.stringify((el.dataset.tex ?? "").slice(0, 200))}`);
      }
    }
  }

  /** Print (S11): every formula is typeset now, not when it comes near the viewport. */
  async prepareForPrint(): Promise<void> {
    const els = Array.from(this.scroller.querySelectorAll<HTMLElement>(MATH));
    await Promise.all(
      els.map((el) => {
        if (el.dataset.state === "pending") this.observer?.unobserve(el);
        if (!el.dataset.state) this.observe(el);
        return this.render(el);
      }),
    );
    const deadline = Date.now() + 15_000;
    while (els.some((e) => e.dataset.state === "rendering") && Date.now() < deadline) await new Promise((r) => setTimeout(r, 30));
  }

  disconnect(): void {
    this.observer?.disconnect();
    this.observer = null;
  }
}

// ------------------------------------------------------------ copy

/** A formula as Markdown: its TeX with the delimiters it was written with. */
export function sourceWithDelimiters(el: HTMLElement): string {
  const tex = el.dataset.tex ?? "";
  if (el.dataset.fence) return "```math\n" + tex + "\n```";
  return el.classList.contains("math-display") || el.dataset.dollars === "2" ? `$$${tex}$$` : `$${tex}$`;
}

/**
 * The text to copy for a selection in the rendered view that contains formulas: the selection's text with
 * each formula replaced by its TeX and delimiters, so a paste is still Markdown. Null when the selection
 * holds no formula (the default copy then applies).
 */
export function mathSelectionText(range: Range, root: HTMLElement): string | null {
  const els = Array.from(root.querySelectorAll<HTMLElement>(MATH)).filter((el) => range.intersectsNode(el));
  // The selection may start or end inside a formula's SVG.
  const startMath = (range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement)?.closest<HTMLElement>(MATH);
  const endMath = (range.endContainer instanceof Element ? range.endContainer : range.endContainer.parentElement)?.closest<HTMLElement>(MATH);
  if (!els.length && !startMath && !endMath) return null;
  const r = range.cloneRange();
  if (startMath) r.setStartBefore(startMath);
  if (endMath) r.setEndAfter(endMath);
  const frag = r.cloneContents();
  for (const m of Array.from(frag.querySelectorAll<HTMLElement>(MATH))) {
    const text = sourceWithDelimiters(m);
    const display = m.classList.contains("math-display") && m.tagName === "DIV";
    m.replaceWith(document.createTextNode(display ? `\n${text}\n` : text));
  }
  // Block elements become line breaks, as the browser's own copy does.
  const holder = document.createElement("div");
  holder.append(frag);
  for (const b of Array.from(holder.querySelectorAll("p, li, h1, h2, h3, h4, h5, h6, blockquote, tr, div, pre"))) b.append(document.createTextNode("\n"));
  for (const br of Array.from(holder.querySelectorAll("br"))) br.replaceWith("\n");
  return holder.textContent!.replace(/\n{3,}/g, "\n\n").replace(/^\n+|\n+$/g, "");
}

/** The `copy` handler part for math: true when it put the text on the clipboard. */
export function onMathCopy(e: ClipboardEvent, root: HTMLElement): boolean {
  const sel = getSelection();
  if (!sel || sel.isCollapsed || sel.rangeCount === 0 || !e.clipboardData) return false;
  const range = sel.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer)) return false;
  const text = mathSelectionText(range, root);
  if (text === null) return false;
  e.clipboardData.setData("text/plain", text);
  e.preventDefault();
  return true;
}
