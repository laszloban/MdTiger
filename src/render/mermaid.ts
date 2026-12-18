// Mermaid diagrams (FR-MERMAID-01 … -03). The Mermaid bundle is large, so it
// is loaded only when a document has a diagram that comes near the viewport,
// never at startup. Diagrams render one after the other (Mermaid keeps global
// state while it renders), and the SVG is cached by source text and theme so an
// incremental re-render of the rest of the document does not redo it.

import { blockCode, copyPlain, flashCopied, NEAR_VIEWPORT_PX } from "./code";

type MermaidApi = typeof import("mermaid").default;

let mermaidPromise: Promise<MermaidApi> | null = null;
let initializedTheme: string | null = null;
let loaded = false;
let counter = 0;

/** The Mermaid theme to render with. S08 replaces this to follow the app theme. */
let themeSource: () => string = () => "default";

export function currentMermaidTheme(): string {
  return themeSource();
}

/** S08 sets where the theme comes from; it also re-renders open diagrams (`MermaidRenderer.rerenderAll`). */
export function setMermaidThemeSource(fn: () => string): void {
  themeSource = fn;
}

/** Whether the Mermaid bundle has been requested (tests check it stays false for documents without diagrams). */
export function mermaidLoaded(): boolean {
  return loaded;
}

function loadMermaid(): Promise<MermaidApi> {
  loaded = true;
  mermaidPromise ??= import("mermaid").then((m) => m.default);
  return mermaidPromise;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// SVG by theme and source. Bounded: a long session with many edited diagrams must not grow without limit.
const CACHE_MAX = 200;
const cache = new Map<string, string>();
const cacheKey = (theme: string, source: string) => `${theme}\u0000${source}`;
function cachePut(key: string, svg: string): void {
  cache.delete(key);
  cache.set(key, svg);
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value!);
}

let chain: Promise<unknown> = Promise.resolve();

/** Renders `source` to an SVG string, or throws Mermaid's syntax error. */
async function renderSvg(source: string, theme: string): Promise<string> {
  const hit = cache.get(cacheKey(theme, source));
  if (hit !== undefined) return hit;
  const run = async () => {
    const mermaid = await loadMermaid();
    if (initializedTheme !== theme) {
      mermaid.initialize({ startOnLoad: false, securityLevel: "strict", theme: theme as never, suppressErrorRendering: true });
      initializedTheme = theme;
    }
    const id = `mmd-${++counter}`;
    try {
      const { svg } = await mermaid.render(id, source);
      cachePut(cacheKey(theme, source), svg);
      return svg;
    } finally {
      // Mermaid can leave its temporary element in <body> when a render fails.
      document.getElementById(id)?.remove();
      document.getElementById(`d${id}`)?.remove();
    }
  };
  const result = chain.then(run, run);
  chain = result.catch(() => undefined);
  return result;
}

/** Adds the toolbar (toggle, copy, label) and the diagram and error areas to a `.mermaid-block`. Idempotent. */
export function addMermaidChrome(block: HTMLElement): void {
  if (block.dataset.chrome) return;
  block.dataset.chrome = "1";
  const chrome = document.createElement("div");
  chrome.className = "code-chrome";
  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "mermaid-toggle";
  toggle.textContent = "Source";
  toggle.title = "Show the diagram source";
  const copy = document.createElement("button");
  copy.type = "button";
  copy.className = "copy-btn";
  copy.title = "Copy Mermaid source";
  copy.setAttribute("aria-label", "Copy Mermaid source");
  copy.textContent = "Copy";
  const label = document.createElement("span");
  label.className = "code-lang";
  label.textContent = "mermaid";
  chrome.append(toggle, copy, label);
  const error = document.createElement("div");
  error.className = "mermaid-error";
  error.hidden = true;
  const diagram = document.createElement("div");
  diagram.className = "mermaid-svg";
  block.prepend(chrome, error, diagram);
}

/** Toggles a diagram between its picture and its source. */
export function toggleMermaidSource(block: HTMLElement): void {
  const showing = block.dataset.show === "source";
  if (showing) delete block.dataset.show;
  else block.dataset.show = "source";
  const toggle = block.querySelector<HTMLElement>(".mermaid-toggle");
  if (toggle) {
    toggle.textContent = showing ? "Source" : "Diagram";
    toggle.title = showing ? "Show the diagram source" : "Show the diagram";
  }
}

/** Click on the chrome of a Mermaid block. Returns true if it was handled. */
export function onMermaidClick(target: Element): boolean {
  const block = target.closest<HTMLElement>(".mermaid-block");
  if (!block) return false;
  const btn = target.closest<HTMLElement>("button");
  if (!btn) return false;
  if (btn.classList.contains("mermaid-toggle")) {
    toggleMermaidSource(block);
    return true;
  }
  if (btn.classList.contains("copy-btn")) {
    void copyPlain(blockCode(block)).then(() => flashCopied(btn));
    return true;
  }
  return false;
}

/** Renders `.mermaid-block`s when they come near the viewport of `scroller`. */
export class MermaidRenderer {
  private observer: IntersectionObserver | null = null;
  private readonly blocks = new Set<HTMLElement>();

  constructor(private readonly scroller: HTMLElement) {}

  observe(block: HTMLElement): void {
    if (block.dataset.state !== "pending") return;
    if (this.blocks.size > 500) for (const b of this.blocks) if (!b.isConnected) this.blocks.delete(b);
    this.blocks.add(block);
    if (typeof IntersectionObserver === "undefined") {
      void this.render(block);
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
    this.observer.observe(block);
  }

  /** Renders (or re-renders) one block now. */
  async render(block: HTMLElement): Promise<void> {
    if (block.dataset.state === "rendering") return;
    block.dataset.state = "rendering";
    const source = blockCode(block);
    const theme = currentMermaidTheme();
    const diagram = block.querySelector<HTMLElement>(".mermaid-svg");
    const error = block.querySelector<HTMLElement>(".mermaid-error");
    if (!diagram || !error) return;
    try {
      const svg = await renderSvg(source, theme);
      // The block may have been edited or dropped while Mermaid worked.
      if (blockCode(block) !== source) return;
      diagram.innerHTML = svg;
      error.hidden = true;
      block.dataset.state = "done";
    } catch (e) {
      // FR-MERMAID-02: the message and the source; the rest of the document is unaffected.
      const msg = e instanceof Error ? e.message : String(e);
      error.innerHTML = `<strong>Mermaid error:</strong> <span class="mermaid-error-text">${esc(msg)}</span>`;
      error.hidden = false;
      diagram.replaceChildren();
      block.dataset.state = "error";
      delete block.dataset.show;
    }
  }

  /** Print (S11): every diagram is rendered now, not when it comes near the viewport. With `light`, each finished diagram also
   *  gets a copy in the light Mermaid theme (`.mermaid-print`, shown by the print stylesheet only), so a dark theme prints
   *  dark text on white paper; without it, the copies are removed. Never changes what the screen shows. */
  async prepareForPrint(light: boolean): Promise<void> {
    const blocks = Array.from(this.scroller.querySelectorAll<HTMLElement>(".mermaid-block"));
    for (const b of blocks) {
      if (!b.querySelector(".mermaid-svg")) continue; // chrome not added yet (cannot happen after a render)
      if (b.dataset.state === "pending") {
        this.observer?.unobserve(b);
        await this.render(b);
      }
    }
    // A diagram that is being rendered (it came into view just now) is waited for.
    const deadline = Date.now() + 15_000;
    while (blocks.some((b) => b.dataset.state === "rendering") && Date.now() < deadline) await new Promise((r) => setTimeout(r, 30));
    for (const b of blocks) {
      b.querySelector(":scope > .mermaid-print")?.remove();
      if (!light || b.dataset.state !== "done") continue;
      try {
        const svg = await renderSvg(blockCode(b), "default");
        const copy = document.createElement("div");
        copy.className = "mermaid-print";
        copy.innerHTML = svg;
        b.querySelector(".mermaid-svg")?.after(copy);
      } catch {
        /* the dark picture is printed instead */
      }
    }
  }

  /** Renders every diagram again with the current theme (S08 calls this when the theme changes). */
  rerenderAll(): void {
    for (const b of this.blocks) {
      if (!b.isConnected) {
        this.blocks.delete(b);
        continue;
      }
      if (b.dataset.state === "rendering") continue;
      b.dataset.state = "pending";
      this.observe(b);
    }
  }

  disconnect(): void {
    this.observer?.disconnect();
    this.observer = null;
  }
}
