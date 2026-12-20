// Copy as rich text (S15, FR-EXPORT-03): clean HTML for Word, Outlook and Teams. No classes, ids, data attributes or
// theme colours go out; code blocks become unformatted monospace text (FR-CODE-08); images point at their files.

import { classifyLink } from "../render/links";

const MONO = "font-family: Consolas, 'Courier New', monospace";
const PRE_STYLE = `${MONO}; white-space: pre-wrap; margin: 0 0 8pt 0`;
// No colour: the border takes the text colour of the target document (and src/ may hold no colour literals).
const CELL_STYLE = "border: 1px solid; padding: 3pt 6pt; vertical-align: top";

/** Attributes that survive, per tag; everything else (class, id, data-*, style, on*) is dropped. */
const KEEP: Record<string, string[]> = {
  A: ["href"],
  IMG: ["src", "alt", "width", "height"],
  TD: ["colspan", "rowspan", "align"],
  TH: ["colspan", "rowspan", "align"],
  OL: ["start"],
};
const DROP = "button, input:not(.task-box), script, style, template, .code-chrome, .mermaid-svg, .mermaid-error, .fold-hidden, .image-label, [hidden]";

/** A `file:///` URL for a local path (Word loads images from it). */
export function fileUrlOf(path: string): string {
  const p = path.replace(/\\/g, "/");
  if (p.startsWith("//")) return `file:${encodeURI(p)}`;
  return `file:///${encodeURI(p.replace(/^\/+/, ""))}`;
}

/** The address an image should have in copied HTML: web and data URLs as they are, local files as `file:///` URLs. */
export function imageUrlFor(target: string, docPath: string | null): string | null {
  const t = target.trim();
  if (/^(https?:|data:image\/)/i.test(t)) return t;
  if (/^file:/i.test(t)) return t;
  const c = classifyLink(t, docPath);
  if (c.kind === "markdown" || c.kind === "file") return fileUrlOf(c.path);
  return null;
}

function replaceWithText(el: Element, text: string): void {
  el.replaceWith(el.ownerDocument.createTextNode(text));
}

/** The text of a `pre`, partial or not. */
const preText = (el: Element): string => (el.querySelector("pre") ?? el).textContent?.replace(/\n$/, "") ?? "";

/** Clean clipboard HTML from rendered nodes (a selection's fragment, or a whole rendered document). `root` is changed. */
export function cleanHtml(root: DocumentFragment | Element, docPath: string | null): string {
  const doc = root.ownerDocument ?? document;
  for (const el of Array.from(root.querySelectorAll(DROP))) el.remove();
  // Code and diagrams: their raw text, monospace, no colours (FR-CODE-08 / FR-EXPORT-03).
  for (const el of Array.from(root.querySelectorAll(".code-block, .mermaid-block, .front-matter"))) {
    const pre = doc.createElement("pre");
    pre.textContent = preText(el);
    el.replaceWith(pre);
  }
  for (const el of Array.from(root.querySelectorAll("pre"))) el.textContent = (el.textContent ?? "").replace(/\n$/, "");
  // Images: the placeholder span knows the target as written.
  for (const el of Array.from(root.querySelectorAll(".image-placeholder"))) {
    const target = el.getAttribute("data-src") ?? "";
    const alt = el.querySelector("img")?.getAttribute("alt") ?? el.getAttribute("title") ?? "";
    const url = imageUrlFor(target, docPath);
    if (!url) {
      replaceWithText(el, alt || target);
      continue;
    }
    const img = doc.createElement("img");
    img.setAttribute("src", url);
    if (alt) img.setAttribute("alt", alt);
    el.replaceWith(img);
  }
  for (const el of Array.from(root.querySelectorAll("img"))) {
    const src = el.getAttribute("src") ?? "";
    if (!/^(https?:|data:image\/|file:)/i.test(src)) el.remove();
  }
  for (const el of Array.from(root.querySelectorAll("input.task-box"))) replaceWithText(el, (el as HTMLInputElement).checked || el.hasAttribute("checked") ? "[x] " : "[ ] ");
  // Math (S13): its TeX with delimiters, so a paste back into MdTiger is Markdown again.
  for (const el of Array.from(root.querySelectorAll("[data-tex]"))) {
    const tex = el.getAttribute("data-tex") ?? "";
    const display = el.classList.contains("math-display");
    if (display) {
      const p = doc.createElement("p");
      p.textContent = `$$${tex}$$`;
      el.replaceWith(p);
    } else replaceWithText(el, `$${tex}$`);
  }
  for (const el of Array.from(root.querySelectorAll("*"))) {
    const keep = KEEP[el.tagName] ?? [];
    for (const a of Array.from(el.attributes)) if (!keep.includes(a.name)) el.removeAttribute(a.name);
    if (el.tagName === "A" && /^javascript:/i.test(el.getAttribute("href") ?? "")) el.removeAttribute("href");
  }
  for (const el of Array.from(root.querySelectorAll("table"))) {
    el.setAttribute("border", "1");
    el.setAttribute("cellspacing", "0");
    el.setAttribute("cellpadding", "4");
    el.setAttribute("style", "border-collapse: collapse");
  }
  for (const el of Array.from(root.querySelectorAll("td, th"))) el.setAttribute("style", CELL_STYLE);
  for (const el of Array.from(root.querySelectorAll("pre"))) el.setAttribute("style", PRE_STYLE);
  for (const el of Array.from(root.querySelectorAll("code"))) if (!el.closest("pre")) el.setAttribute("style", MONO);
  // Leftover wrapper divs (code-block wrappers are gone; fold sections may remain) carry nothing.
  const box = doc.createElement("div");
  box.append(...Array.from(root.childNodes).map((n) => n.cloneNode(true)));
  return box.innerHTML.trim();
}

const INLINE = new Set(["STRONG", "EM", "B", "I", "DEL", "S", "CODE", "A", "SUP", "SUB", "H1", "H2", "H3", "H4", "H5", "H6"]);
const CONTAINER = new Set(["UL", "OL", "BLOCKQUOTE", "TABLE", "THEAD", "TBODY", "TR"]);
const TABLE_PART = new Set(["TABLE", "THEAD", "TBODY", "TR"]);

/** The selected nodes with the ancestors that give them meaning (a selection inside bold text stays bold; rows stay in
 *  their table), up to the rendered document. */
export function selectionFragment(range: Range, root: Element): DocumentFragment {
  const frag = range.cloneContents();
  const start = range.commonAncestorContainer;
  const node = start instanceof Element ? start : start.parentElement;
  let current: Node = frag;
  let inTable = false;
  for (let e = node; e && e !== root && !e.classList.contains("rendered-doc"); e = e.parentElement) {
    const tag = e.tagName;
    const wrap = INLINE.has(tag) || (e === node && CONTAINER.has(tag)) || (inTable && TABLE_PART.has(tag));
    if (!wrap) continue;
    inTable ||= e === node && TABLE_PART.has(tag);
    const w = e.cloneNode(false) as Element;
    w.append(current);
    current = w;
  }
  if (current === frag) return frag;
  const out = document.createDocumentFragment();
  out.append(current);
  return out;
}

/** The rendered view's `copy` handler (after the code-block check): the selection as plain text plus clean HTML. */
export function copyRenderedRich(e: ClipboardEvent, root: HTMLElement, docPath: string | null): void {
  const sel = getSelection();
  if (!sel || sel.isCollapsed || sel.rangeCount === 0 || !e.clipboardData) return;
  const range = sel.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer)) return;
  const html = cleanHtml(selectionFragment(range, root), docPath);
  e.clipboardData.setData("text/plain", sel.toString());
  e.clipboardData.setData("text/html", html);
  e.preventDefault();
}

/** Writes plain text and HTML to the clipboard from a command (not a copy event). False if the WebView refused. */
export async function writeRichClipboard(text: string, html: string): Promise<boolean> {
  let done = false;
  const onCopy = (e: ClipboardEvent) => {
    if (!e.clipboardData) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    e.clipboardData.setData("text/plain", text);
    e.clipboardData.setData("text/html", html);
    done = true;
  };
  document.addEventListener("copy", onCopy, true);
  try {
    document.execCommand("copy");
  } finally {
    document.removeEventListener("copy", onCopy, true);
  }
  if (done) return true;
  try {
    await navigator.clipboard.write([new ClipboardItem({ "text/plain": new Blob([text], { type: "text/plain" }), "text/html": new Blob([html], { type: "text/html" }) })]);
    return true;
  } catch {
    return false;
  }
}
