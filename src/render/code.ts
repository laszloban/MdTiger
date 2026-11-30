// Code blocks in the rendered view (FR-CODE-01 … -05, -08): lazy syntax
// highlighting with the editor's own Lezer parsers, the language label, the
// hover copy button, and the rule that copying from a code block gives plain
// text only.

import { LanguageDescription } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { classHighlighter, highlightCode } from "@lezer/highlight";
import type { Parser } from "@lezer/common";

/** Margin around the viewport within which a block is highlighted (px). */
export const NEAR_VIEWPORT_PX = 1000;

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// ------------------------------------------------------------ languages

/** Names documents use that the language data does not list under that spelling. */
const ALIASES: Record<string, string> = {
  ps1: "powershell",
  pwsh: "powershell",
  psm1: "powershell",
  posh: "powershell",
  console: "shell",
  terminal: "shell",
  patch: "diff",
  udiff: "diff",
  cs: "csharp",
  "c#": "csharp",
  docker: "dockerfile",
  ini: "properties",
  cfg: "properties",
  conf: "properties",
};

/** The language description for a fence's language tag, or null (plain monospace). */
export function languageFor(lang: string): LanguageDescription | null {
  const name = ALIASES[lang.toLowerCase()] ?? lang;
  return (
    LanguageDescription.matchLanguageName(languages, name, true) ??
    LanguageDescription.matchLanguageName(languages, lang, true) ??
    // Some tags are file extensions (`md`, `ps1`, `yml`).
    LanguageDescription.matchFilename(languages, `file.${lang}`)
  );
}

const parsers = new Map<string, Promise<Parser | null>>();

function parserFor(lang: string): Promise<Parser | null> {
  let p = parsers.get(lang);
  if (!p) {
    const desc = languageFor(lang);
    p = desc ? desc.load().then((s) => s.language.parser).catch(() => null) : Promise.resolve(null);
    parsers.set(lang, p);
  }
  return p;
}

/** The highlighted HTML of `code` in `lang`: `<span class="tok-…">` runs; the text content is unchanged. Null for an unknown language. */
export async function highlightHtml(code: string, lang: string): Promise<string | null> {
  const parser = await parserFor(lang);
  if (!parser) return null;
  let html = "";
  highlightCode(
    code,
    parser.parse(code),
    classHighlighter,
    (text, classes) => (html += classes ? `<span class="${classes}">${esc(text)}</span>` : esc(text)),
    () => (html += "\n"),
  );
  return html;
}

// ------------------------------------------------------------ clipboard

/** Puts plain text (and nothing else) on the clipboard. */
export async function copyPlain(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // The async API can be refused: fall back to a copy event we control.
    const onCopy = (e: ClipboardEvent) => {
      e.preventDefault();
      e.clipboardData?.setData("text/plain", text);
    };
    document.addEventListener("copy", onCopy, { once: true });
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
    document.removeEventListener("copy", onCopy);
  }
}

/** Shows "Copied" on a copy button for a moment. */
export function flashCopied(btn: HTMLElement, label = "Copy"): void {
  btn.textContent = "Copied";
  btn.classList.add("copied");
  clearTimeout(Number(btn.dataset.timer));
  btn.dataset.timer = String(
    setTimeout(() => {
      btn.textContent = label;
      btn.classList.remove("copied");
    }, 1500),
  );
}

const BLOCK = ".code-block, .mermaid-block";

function blockOf(n: Node | null): HTMLElement | null {
  const el = n instanceof Element ? n : (n?.parentElement ?? null);
  return el?.closest<HTMLElement>(BLOCK) ?? null;
}

/**
 * The text to copy when the selection lies within one code block (FR-CODE-08), else null.
 * A selection that merely touches the block's edge (a triple click ends at the start of the next
 * element) still counts, as long as no other text is selected.
 */
export function codeSelectionText(range: Range): string | null {
  const a = blockOf(range.startContainer);
  const b = blockOf(range.endContainer);
  const block = a ?? b;
  if (!block || (a && b && a !== b)) return null;
  const pre = block.querySelector("pre");
  if (!pre) return null;
  const inner = range.cloneRange();
  if (!a) {
    // Starts before the block: only blank text may lie in front of it.
    const head = range.cloneRange();
    head.setEnd(pre, 0);
    if (head.toString().trim() !== "") return null;
    inner.setStart(pre, 0);
  }
  if (!b) {
    const tail = range.cloneRange();
    tail.setStart(pre, pre.childNodes.length);
    if (tail.toString().trim() !== "") return null;
    inner.setEnd(pre, pre.childNodes.length);
  }
  // Chrome (label, buttons) sits outside the `pre`: clamp to it.
  const pr = document.createRange();
  pr.selectNodeContents(pre);
  if (inner.compareBoundaryPoints(Range.START_TO_START, pr) < 0) inner.setStart(pre, 0);
  if (inner.compareBoundaryPoints(Range.END_TO_END, pr) > 0) inner.setEnd(pre, pre.childNodes.length);
  return inner.toString();
}

/** The `copy` handler of the rendered view: code selections go to the clipboard as `text/plain` only. */
export function onCopyEvent(e: ClipboardEvent, root: HTMLElement): void {
  const sel = getSelection();
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return;
  const range = sel.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer)) return;
  const text = codeSelectionText(range);
  if (text === null || !e.clipboardData) return;
  e.clipboardData.setData("text/plain", text);
  e.preventDefault();
}

/** The raw code of a block (what the copy button copies). */
export function blockCode(block: HTMLElement): string {
  return block.querySelector("pre code")?.textContent ?? "";
}

// ------------------------------------------------------------ chrome

/** Adds the language label and the copy button to a `.code-block`. Idempotent. */
export function addChrome(block: HTMLElement): void {
  if (block.dataset.chrome) return;
  block.dataset.chrome = "1";
  const chrome = document.createElement("div");
  chrome.className = "code-chrome";
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "copy-btn";
  btn.title = "Copy code";
  btn.setAttribute("aria-label", "Copy code");
  btn.textContent = "Copy";
  chrome.append(btn);
  const lang = block.dataset.lang;
  if (lang) {
    const label = document.createElement("span");
    label.className = "code-lang";
    label.textContent = lang;
    chrome.append(label);
  }
  block.prepend(chrome);
}

// ------------------------------------------------------------ highlighting

/** Highlights `.code-block`s when they come near the viewport of `scroller`. */
export class Highlighter {
  private observer: IntersectionObserver | null = null;

  constructor(private readonly scroller: HTMLElement) {}

  observe(block: HTMLElement): void {
    if (block.dataset.hl || !block.dataset.lang) return;
    if (typeof IntersectionObserver === "undefined") {
      void this.highlight(block);
      return;
    }
    this.observer ??= new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          this.observer?.unobserve(e.target);
          void this.highlight(e.target as HTMLElement);
        }
      },
      { root: this.scroller, rootMargin: `${NEAR_VIEWPORT_PX}px 0px` },
    );
    this.observer.observe(block);
  }

  async highlight(block: HTMLElement): Promise<void> {
    if (block.dataset.hl) return;
    block.dataset.hl = "pending";
    const code = block.querySelector("code");
    const lang = block.dataset.lang;
    if (!code || !lang) return;
    const text = code.textContent ?? "";
    const html = await highlightHtml(text, lang).catch(() => null);
    if (html === null) {
      block.dataset.hl = "none";
      return;
    }
    code.innerHTML = html;
    block.dataset.hl = "done";
  }

  disconnect(): void {
    this.observer?.disconnect();
    this.observer = null;
  }
}
