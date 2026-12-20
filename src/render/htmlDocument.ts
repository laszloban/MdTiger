// The self-contained HTML document of the export (FR-EXPORT-02, S16): the CSS the rendered view uses, picked from the
// app's own style sheets, and a cleaned copy of the rendered document (no app chrome, no scripts, no internal attributes).
// Pure apart from the DOM it is given; images are handled by the caller (htmlExport.ts), which knows the shell.

/** One top-level piece of a style sheet: a rule or an at-rule with its block (`body` null for a statement such as `@layer a;`). */
interface CssPart {
  prelude: string;
  body: string | null;
}

/** Splits CSS into its top-level parts. Comments are dropped; strings and nested blocks are kept whole. */
export function splitCss(css: string): CssPart[] {
  const parts: CssPart[] = [];
  let i = 0;
  let start = 0;
  const n = css.length;
  let prelude = "";
  while (i < n) {
    const c = css[i];
    if (c === "/" && css[i + 1] === "*") {
      const end = css.indexOf("*/", i + 2);
      prelude += css.slice(start, i);
      i = end < 0 ? n : end + 2;
      start = i;
      continue;
    }
    if (c === '"' || c === "'") {
      i = skipString(css, i);
      continue;
    }
    if (c === ";") {
      const p = (prelude + css.slice(start, i)).trim();
      if (p) parts.push({ prelude: p, body: null });
      prelude = "";
      start = ++i;
      continue;
    }
    if (c === "{") {
      const p = (prelude + css.slice(start, i)).trim();
      const close = matchBrace(css, i);
      parts.push({ prelude: p, body: css.slice(i + 1, close) });
      prelude = "";
      i = close + 1;
      start = i;
      continue;
    }
    i++;
  }
  return parts;
}

function skipString(css: string, i: number): number {
  const q = css[i];
  for (let j = i + 1; j < css.length; j++) {
    if (css[j] === "\\") j++;
    else if (css[j] === q) return j + 1;
  }
  return css.length;
}

/** The index of the `}` that closes the `{` at `open` (the end of the text if it is missing). */
function matchBrace(css: string, open: number): number {
  let depth = 0;
  for (let i = open; i < css.length; i++) {
    const c = css[i];
    if (c === "/" && css[i + 1] === "*") {
      const end = css.indexOf("*/", i + 2);
      i = end < 0 ? css.length : end + 1;
    } else if (c === '"' || c === "'") i = skipString(css, i) - 1;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return i;
  }
  return css.length;
}

/** The selectors of a rule's prelude, split at top-level commas (not the ones inside `:is(…)`). */
export function selectorList(prelude: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < prelude.length; i++) {
    const c = prelude[i];
    if (c === "(" || c === "[") depth++;
    else if (c === ")" || c === "]") depth--;
    else if (c === "," && depth === 0) {
      out.push(prelude.slice(start, i).trim());
      start = i + 1;
    }
  }
  out.push(prelude.slice(start).trim());
  return out.filter(Boolean);
}

/** Whether a selector styles the rendered document: the document classes, the highlighting tokens, the page itself. */
export function isDocumentSelector(sel: string): boolean {
  return /\.rendered|\.tok-/.test(sel) || /^(html|body|:root(\[[^\]]*\])*)$/.test(sel);
}

const BLOCK_AT_RULES = /^@(media|supports|layer|container)\b/;

/**
 * The parts of `css` the exported document needs: everything inside `@layer <keepLayer>` blocks (the rendered view's own
 * layer), and elsewhere the rules whose selectors all style the document (`isDocumentSelector`), also inside `@media` and
 * other conditional blocks. Layer order statements are kept; everything else (app chrome, `@keyframes`, `@font-face`) is
 * left out.
 */
export function pickCss(css: string, keepLayer = "render"): string {
  const out: string[] = [];
  for (const p of splitCss(css)) {
    if (p.body === null) {
      if (/^@layer\b/.test(p.prelude)) out.push(`${p.prelude};`);
      continue;
    }
    if (p.prelude.startsWith("@")) {
      if (!BLOCK_AT_RULES.test(p.prelude)) continue;
      if (new RegExp(`^@layer\\s+${keepLayer}\\s*$`).test(p.prelude)) {
        out.push(`${p.prelude} {${p.body}}`);
        continue;
      }
      const inner = pickCss(p.body, keepLayer);
      if (inner.trim()) out.push(`${p.prelude} {\n${inner}\n}`);
      continue;
    }
    const sels = selectorList(p.prelude);
    if (sels.length && sels.every(isDocumentSelector)) out.push(`${p.prelude} {${p.body}}`);
  }
  return out.join("\n");
}

// ------------------------------------------------------------ document

/** Elements and attributes that never go into the file: anything that runs code, and the app's controls. */
const DROP_ELEMENTS = "script, iframe, frame, object, embed, applet, link, meta, base, form, button, .math-help-link";
/** Internal attributes of the rendered view (source offsets, render state), removed to keep the file small and clean. */
const DROP_ATTRIBUTES = ["data-from", "data-to", "data-hl", "data-chrome", "data-img", "data-large", "data-timer", "contenteditable", "tabindex"];

/**
 * Cleans a copy of the rendered document (`.rendered-doc`) in place for export: buttons and other controls, the source of
 * rendered Mermaid diagrams, fold state and internal attributes go; anything that could run code goes. Images are left to
 * the caller.
 */
export function cleanForExport(doc: HTMLElement): void {
  for (const e of Array.from(doc.querySelectorAll(DROP_ELEMENTS))) e.remove();
  // Mermaid: a rendered diagram keeps its picture (and the light print copy) only; a failed one keeps its source and message.
  for (const b of Array.from(doc.querySelectorAll<HTMLElement>(".mermaid-block"))) {
    b.removeAttribute("data-show");
    b.querySelector(":scope > .code-chrome")?.remove();
    if (b.dataset.state === "done") {
      for (const e of Array.from(b.querySelectorAll(":scope > pre, :scope > .mermaid-error"))) e.remove();
    } else {
      b.querySelector(":scope > .mermaid-error[hidden]")?.remove();
    }
  }
  // Sections are exported open; a flash from a jump is not part of the document.
  for (const e of Array.from(doc.querySelectorAll(".folded, .fold-hidden, .flash"))) e.classList.remove("folded", "fold-hidden", "flash");
  // Task boxes show their state but cannot be clicked.
  for (const box of Array.from(doc.querySelectorAll<HTMLInputElement>("input"))) {
    if (box.type === "checkbox") {
      box.disabled = true;
      if (box.checked) box.setAttribute("checked", "");
      else box.removeAttribute("checked");
    } else box.remove();
  }
  for (const e of [doc, ...Array.from(doc.querySelectorAll<HTMLElement>("*"))]) {
    for (const a of Array.from(e.attributes)) {
      const name = a.name.toLowerCase();
      if (name.startsWith("on") || DROP_ATTRIBUTES.includes(name)) e.removeAttribute(a.name);
      else if ((name === "href" || name === "src" || name === "xlink:href" || name === "action") && /^\s*(javascript|vbscript):/i.test(a.value)) {
        e.removeAttribute(a.name);
      }
    }
  }
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** No script may run, nothing may be fetched except images that could not be embedded. */
export const EXPORT_CSP = "default-src 'none'; img-src data: https: http:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";

export interface HtmlPage {
  /** The cleaned `.rendered-doc` element (its `outerHTML` goes into the body). */
  doc: HTMLElement;
  title: string;
  css: string;
  /** Attributes for `<html>`: data-theme, data-style, data-custom, class. */
  rootAttrs: Record<string, string>;
  /** Attributes for the pane around the document (the width mode). */
  paneAttrs: Record<string, string>;
  /** `<html>`'s inline custom properties (fonts, sizes, width), with the zoom at 100 %. */
  rootStyle: string;
  generator: string;
}

/** Extra CSS for a page of its own: the pane is not a scroll box of the app window. */
const PAGE_CSS = `html, body { margin: 0; background: var(--bg); color: var(--fg); }
.rendered-pane { height: auto !important; overflow: visible !important; container-type: normal !important; }
.rendered-doc.rendered { padding-bottom: 48px !important; will-change: auto !important; }
.rendered-doc > :is(h1, h2, h3, h4, h5, h6)::before, .rendered-doc > .folded::after { display: none !important; }`;

const attrs = (a: Record<string, string>) =>
  Object.entries(a)
    .filter(([, v]) => v !== "")
    .map(([k, v]) => ` ${k}="${esc(v)}"`)
    .join("");

/** The whole file. */
export function htmlPage(p: HtmlPage): string {
  return `<!DOCTYPE html>
<html${attrs({ lang: "en", ...p.rootAttrs })}${p.rootStyle ? ` style="${esc(p.rootStyle)}"` : ""}>
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${esc(EXPORT_CSP)}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="${esc(p.generator)}">
<title>${esc(p.title)}</title>
<style>
${p.css.replace(/</g, "\\3c ")}
${PAGE_CSS}
</style>
</head>
<body>
<div${attrs({ class: "rendered-pane", ...p.paneAttrs })}>
${p.doc.outerHTML}
</div>
</body>
</html>
`;
}

/** The title of the file: the first heading's text, else the document's name without `.md`. */
export function pageTitle(doc: HTMLElement, fallback: string): string {
  const h = doc.querySelector("h1, h2, h3, h4, h5, h6");
  const t = (h?.textContent ?? "").replace(/\s+/g, " ").trim();
  return t || fallback.replace(/\.(md|markdown)$/i, "");
}
