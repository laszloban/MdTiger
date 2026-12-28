// HTML from the clipboard to Markdown (S15, FR-EDIT-12). Our own small
// converter over an inert DOMParser document (no scripts run, no images
// load). It knows the clipboard HTML of Word and Outlook (MsoNormal, mso-list
// paragraphs), Google Docs (the font-weight:normal <b> wrapper, styled spans)
// and browsers (plain semantic HTML).

const SKIP = new Set(["SCRIPT", "STYLE", "HEAD", "META", "TITLE", "LINK", "TEMPLATE", "NOSCRIPT", "IFRAME", "OBJECT", "EMBED", "SVG", "BUTTON", "SELECT", "TEXTAREA", "CANVAS", "VIDEO", "AUDIO", "MATH"]);
const BLOCK = new Set([
  "ADDRESS", "ARTICLE", "ASIDE", "BLOCKQUOTE", "BODY", "CENTER", "DD", "DETAILS", "DIV", "DL", "DT", "FIELDSET", "FIGCAPTION", "FIGURE",
  "FOOTER", "FORM", "H1", "H2", "H3", "H4", "H5", "H6", "HEADER", "HR", "LI", "MAIN", "NAV", "OL", "P", "PRE", "SECTION", "SUMMARY", "TABLE",
  "UL", "HTML",
]);

/** Parses clipboard HTML into an inert document. */
export function parseHtml(html: string): Document {
  return new DOMParser().parseFromString(html, "text/html");
}

const styleOf = (el: Element): string => (el.getAttribute("style") ?? "").toLowerCase().replace(/\s+/g, "");

function isBoldStyle(s: string): boolean {
  const m = /font-weight:(\w+)/.exec(s);
  return !!m && (m[1] === "bold" || m[1] === "bolder" || (+m[1] >= 600 && +m[1] <= 900));
}
const isItalicStyle = (s: string) => /font-style:(italic|oblique)/.test(s);
const isStrikeStyle = (s: string) => /text-decoration(-line)?:[^;]*line-through/.test(s);
const isHidden = (s: string) => /display:none|mso-hide:all|visibility:hidden/.test(s);
const isPreStyle = (s: string) => /white-space:pre(?!-line)/.test(s);

/** Word and Outlook list paragraphs carry `mso-list: lN levelM` (the bullet sits in a `mso-list: Ignore` span). */
function wordListLevel(el: Element): number | null {
  if (el.tagName !== "P" && el.tagName !== "H1" && el.tagName !== "H2" && el.tagName !== "H3") return null;
  const m = /mso-list:l\d+level(\d+)/.exec(styleOf(el));
  return m ? +m[1] : null;
}
const isWordMarker = (el: Element) => /mso-list:ignore/.test(styleOf(el));

/** True if the HTML carries structure worth converting; colour-only HTML (what editors and IDEs put next to copied code)
 *  is not, so its plain text is pasted instead. */
export function isRichHtml(doc: Document): boolean {
  const body = doc.body;
  if (!body) return false;
  for (const el of Array.from(body.querySelectorAll("*"))) {
    if (el.closest("pre, code, kbd, samp")) continue;
    if (inPreStyle(el)) continue;
    const t = el.tagName;
    if (/^H[1-6]$/.test(t) || ["UL", "OL", "TABLE", "BLOCKQUOTE", "HR", "STRONG", "EM", "DEL", "S", "STRIKE"].includes(t)) return true;
    if (t === "A" && el.getAttribute("href") && !el.getAttribute("href")!.startsWith("#")) return true;
    if (t === "IMG" && /^https?:/i.test(el.getAttribute("src") ?? "")) return true;
    if (t === "B" && !/font-weight:(normal|400)/.test(styleOf(el))) return true;
    if (t === "I") return true;
    const s = styleOf(el);
    if (isBoldStyle(s) || isItalicStyle(s) || wordListLevel(el) !== null) return true;
  }
  return false;
}

function inPreStyle(el: Element): boolean {
  for (let e: Element | null = el; e; e = e.parentElement) if (isPreStyle(styleOf(e))) return true;
  return false;
}

// ------------------------------------------------------------ inline

interface Style {
  b: boolean;
  i: boolean;
  s: boolean;
}
type Seg = { text: string; raw: false; st: Style } | { text: string; raw: true; st: Style };
const MARKS: { key: keyof Style; mark: string }[] = [
  { key: "b", mark: "**" },
  { key: "i", mark: "*" },
  { key: "s", mark: "~~" },
];

/** Escapes text so it stays literal in Markdown. Line-start markers are handled per paragraph. */
export function escapeText(t: string): string {
  return t
    .replace(/[\\`*[\]~]/g, (c) => (c === "]" ? c : `\\${c}`))
    .replace(/(^|[^A-Za-z0-9])_|_(?=[^A-Za-z0-9]|$)/g, (m) => m.replace("_", "\\_"))
    .replace(/<(?=[A-Za-z/!?])/g, "\\<")
    .replace(/&(?=#?\w+;)/g, "\\&");
}

function codeSpan(text: string): string {
  const t = text.replace(/\n/g, " ");
  if (!t) return "";
  const longest = Math.max(0, ...(t.match(/`+/g) ?? []).map((r) => r.length));
  const fence = "`".repeat(longest + 1);
  const pad = t.startsWith("`") || t.endsWith("`") ? " " : "";
  return `${fence}${pad}${t}${pad}${fence}`;
}

class Inline {
  segs: Seg[] = [];

  constructor(private readonly table = false) {}

  walk(node: Node, st: Style): void {
    if (node.nodeType === 3) {
      const text = (node.nodeValue ?? "").replace(/\u00a0/g, " ").replace(/[ \t\r\n\f]+/g, " ");
      if (text) this.segs.push({ text, raw: false, st });
      return;
    }
    if (node.nodeType !== 1) return;
    const el = node as Element;
    const t = el.tagName.toUpperCase();
    if (SKIP.has(t) || isHidden(styleOf(el)) || isWordMarker(el)) return;
    if (t === "BR") return void this.segs.push({ text: this.table ? "<br>" : "\\\n", raw: true, st });
    if (t === "IMG") {
      const src = el.getAttribute("src") ?? "";
      const alt = (el.getAttribute("alt") ?? "").replace(/[[\]\n]/g, " ").trim();
      if (/^https?:\/\//i.test(src)) this.segs.push({ text: `![${alt}](${linkUrl(src)})`, raw: true, st });
      else if (alt) this.segs.push({ text: alt, raw: false, st });
      return;
    }
    if (t === "INPUT") {
      if ((el.getAttribute("type") ?? "").toLowerCase() === "checkbox") this.segs.push({ text: el.hasAttribute("checked") ? "[x] " : "[ ] ", raw: true, st });
      return;
    }
    if (t === "CODE" || t === "KBD" || t === "SAMP" || t === "TT") {
      const code = codeSpan(el.textContent ?? "");
      if (code) this.segs.push({ text: code, raw: true, st });
      return;
    }
    if (t === "A") {
      const href = (el.getAttribute("href") ?? "").trim();
      if (href && !href.startsWith("#") && !/^javascript:/i.test(href)) {
        const inner = new Inline(this.table);
        for (const c of Array.from(el.childNodes)) inner.walk(c, st);
        const text = inner.emit(st).trim();
        const plain = (el.textContent ?? "").trim();
        const md = !text ? `<${href}>` : plain === href && /^(https?:|mailto:)/i.test(href) ? `<${href}>` : `[${text}](${linkUrl(href)})`;
        this.segs.push({ text: md, raw: true, st });
        return;
      }
    }
    const s = styleOf(el);
    const next: Style = { ...st };
    if (t === "STRONG" || (t === "B" && !/font-weight:(normal|400)/.test(s)) || isBoldStyle(s)) next.b = true;
    if (/font-weight:(normal|400)/.test(s) && t !== "B") next.b = false;
    if (t === "EM" || t === "I" || t === "CITE" || isItalicStyle(s)) next.i = true;
    if (/font-style:normal/.test(s)) next.i = false;
    if (t === "DEL" || t === "S" || t === "STRIKE" || isStrikeStyle(s)) next.s = true;
    for (const c of Array.from(el.childNodes)) this.walk(c, next);
  }

  /** The Markdown of the collected segments; marks already in `base` are not repeated. */
  emit(base: Style = { b: false, i: false, s: false }): string {
    // Merge neighbours with the same style (Word splits text into many runs).
    const segs: Seg[] = [];
    for (const g of this.segs) {
      const last = segs[segs.length - 1];
      const same = last && !last.raw && !g.raw && last.st.b === g.st.b && last.st.i === g.st.i && last.st.s === g.st.s;
      if (same) last.text += g.text;
      else segs.push({ ...g });
    }
    let out = "";
    const open: (keyof Style)[] = [];
    const want = (st: Style) => MARKS.filter((m) => st[m.key] && !base[m.key]).map((m) => m.key);
    const markOf = (k: keyof Style) => MARKS.find((m) => m.key === k)!.mark;
    const closeFrom = (i: number) => {
      if (i >= open.length) return;
      const ws = /\s*$/.exec(out)![0];
      out = out.slice(0, out.length - ws.length);
      for (let k = open.length - 1; k >= i; k--) out += markOf(open[k]);
      open.length = i;
      out += ws;
    };
    for (const g of segs) {
      const text = g.raw ? g.text : escapeText(g.text);
      if (!g.raw && !text.trim()) {
        out += text;
        continue;
      }
      const w = want(g.st);
      let k = 0;
      while (k < open.length && w.includes(open[k])) k++;
      closeFrom(k);
      const toOpen = w.filter((m) => !open.includes(m));
      if (toOpen.length) {
        const lead = g.raw ? "" : /^\s*/.exec(text)![0];
        out += lead;
        for (const m of toOpen) {
          out += markOf(m);
          open.push(m);
        }
        out += text.slice(lead.length);
      } else out += text;
    }
    closeFrom(0);
    return out;
  }
}

function linkUrl(u: string): string {
  const url = u.trim().replace(/ /g, "%20");
  return /[()<>]/.test(url) ? `<${url.replace(/[<>]/g, encodeURIComponent)}>` : url;
}

// ------------------------------------------------------------ blocks

/** A line that would start a block by accident gets a backslash. */
function escapeLineStart(line: string): string {
  if (/^\s*([-+]|\d{1,9}[.)])(\s|$)/.test(line) || /^\s*[#>]/.test(line) || /^\s*([-=])\1{2,}\s*$/.test(line)) {
    const m = /^(\s*)(\d{1,9})([.)].*)$/.exec(line);
    return m ? `${m[1]}${m[2]}\\${m[3]}` : line.replace(/^(\s*)/, "$1\\");
  }
  return line;
}

function paragraph(md: string): string {
  return md
    .split("\n")
    .map((l) => escapeLineStart(l.replace(/^[ \t]+/, "").replace(/[ \t]+$/, "")))
    .join("\n")
    .replace(/\\\n*$/, "")
    .trim();
}

const indent = (text: string, by: string) =>
  text
    .split("\n")
    .map((l, i) => (i === 0 || l === "" ? l : by + l))
    .join("\n");

class Blocks {
  out: string[] = [];
  private inline = new Inline();

  constructor(private readonly st: Style = { b: false, i: false, s: false }) {}

  private flush(): void {
    const p = paragraph(this.inline.emit());
    if (p) this.out.push(p);
    this.inline = new Inline();
  }

  container(el: Element): void {
    const kids = Array.from(el.childNodes);
    for (let i = 0; i < kids.length; i++) {
      const n = kids[i];
      if (n.nodeType === 1 && wordListLevel(n as Element) !== null) {
        this.flush();
        let j = i;
        const items: Element[] = [];
        while (j < kids.length) {
          const k = kids[j];
          if (k.nodeType === 3 && !(k.nodeValue ?? "").trim()) {
            j++;
            continue;
          }
          if (k.nodeType !== 1 || wordListLevel(k as Element) === null) break;
          items.push(k as Element);
          j++;
        }
        this.out.push(wordList(items));
        i = j - 1;
        continue;
      }
      this.node(n);
    }
    this.flush();
  }

  private node(n: Node): void {
    if (n.nodeType !== 1) {
      this.inline.walk(n, this.st);
      return;
    }
    const el = n as Element;
    const t = el.tagName.toUpperCase();
    if (SKIP.has(t) || isHidden(styleOf(el))) return;
    if (!BLOCK.has(t) && !isPreStyle(styleOf(el))) {
      // An inline element that holds blocks (a <b> wrapper around paragraphs: Google Docs) is walked as a container.
      if (el.querySelector(Array.from(BLOCK).join(","))) {
        this.flush();
        const st = { ...this.st };
        const s = styleOf(el);
        if ((t === "B" && !/font-weight:(normal|400)/.test(s)) || t === "STRONG") st.b = true;
        if (t === "I" || t === "EM") st.i = true;
        const inner = new Blocks(st);
        inner.container(el);
        this.out.push(...inner.out);
        return;
      }
      this.inline.walk(el, this.st);
      return;
    }
    this.flush();
    const md = this.block(el, t);
    if (md) this.out.push(md);
  }

  private block(el: Element, t: string): string {
    const s = styleOf(el);
    if (/^H[1-6]$/.test(t) || el.classList.contains("MsoTitle")) {
      const level = t === "P" ? 1 : +t[1];
      const inl = new Inline();
      inl.walk(el, { ...this.st, b: true });
      const text = inl.emit({ b: true, i: false, s: false }).replace(/\\\n/g, " ").replace(/\s+/g, " ").trim();
      return text ? `${"#".repeat(level)} ${text}` : "";
    }
    if (t === "HR") return "---";
    if (t === "PRE" || isPreStyle(s)) return fence(el);
    if (t === "UL" || t === "OL") return list(el, this.st);
    if (t === "TABLE") return table(el, this.st);
    if (t === "BLOCKQUOTE") {
      const inner = new Blocks(this.st);
      inner.container(el);
      return inner.out
        .join("\n\n")
        .split("\n")
        .map((l) => (l ? `> ${l}` : ">"))
        .join("\n");
    }
    const inner = new Blocks(this.st);
    inner.container(el);
    return inner.out.join("\n\n");
  }
}

function preText(el: Element): string {
  let out = "";
  const walk = (n: Node) => {
    if (n.nodeType === 3) out += (n.nodeValue ?? "").replace(/\u00a0/g, " ");
    else if (n.nodeType === 1) {
      const t = (n as Element).tagName.toUpperCase();
      if (t === "BR") out += "\n";
      else if (!SKIP.has(t)) {
        const block = t === "DIV" || t === "P";
        if (block && out && !out.endsWith("\n")) out += "\n";
        n.childNodes.forEach(walk);
        if (block && !out.endsWith("\n")) out += "\n";
      }
    }
  };
  el.childNodes.forEach(walk);
  return out.replace(/\r\n?/g, "\n").replace(/\n+$/, "");
}

function fence(el: Element): string {
  const code = preText(el);
  const cls = `${el.getAttribute("class") ?? ""} ${el.querySelector("code")?.getAttribute("class") ?? ""}`;
  const lang = /(?:^|\s)(?:language|lang)-([\w+#.-]+)/.exec(cls)?.[1] ?? "";
  const longest = Math.max(2, ...(code.match(/`+/g) ?? []).map((r) => r.length));
  const f = "`".repeat(longest + 1);
  return `${f}${lang}\n${code}\n${f}`;
}

function itemContent(li: Element, st: Style): string {
  const inner = new Blocks(st);
  inner.container(li);
  let text = "";
  inner.out.forEach((b, i) => {
    if (i > 0) text += /^(\s*)([-*+]|\d+[.)]) /.test(b) && !/\n\n/.test(inner.out[i - 1]) ? "\n" : "\n\n";
    text += b;
  });
  return text.replace(/^\[([ x])\] +/, "[$1] ");
}

function list(el: Element, st: Style): string {
  const ordered = el.tagName.toUpperCase() === "OL";
  let n = Number(el.getAttribute("start") ?? "1") || 1;
  const lines: string[] = [];
  for (const c of Array.from(el.children)) {
    const t = c.tagName.toUpperCase();
    if (t === "UL" || t === "OL") {
      // A list directly inside a list belongs to the item before it.
      const nested = list(c, st);
      if (lines.length) {
        const pad = " ".repeat(markerWidth(lines[lines.length - 1]));
        lines[lines.length - 1] += `\n${nested.split("\n").map((l) => (l ? pad + l : l)).join("\n")}`;
      } else lines.push(nested);
      continue;
    }
    if (t !== "LI") continue;
    const marker = ordered ? `${n++}. ` : "- ";
    lines.push(marker + indent(itemContent(c, st), " ".repeat(marker.length)));
  }
  return lines.join("\n");
}

const markerWidth = (item: string) => /^(\d+\. |- )/.exec(item)?.[0].length ?? 2;

/** Word list paragraphs (a flat run of `<p>` with levels) as a nested Markdown list. */
function wordList(items: Element[]): string {
  const lines: string[] = [];
  const counters: number[] = [];
  const widths: number[] = [];
  for (const p of items) {
    const level = Math.max(1, wordListLevel(p) ?? 1);
    const markerText = Array.from(p.querySelectorAll("*")).find(isWordMarker)?.textContent?.replace(/\u00a0/g, " ").trim() ?? "";
    const ordered = /^[0-9a-zA-Z]{1,5}[.)]$/.test(markerText);
    counters.length = level;
    counters[level - 1] = (counters[level - 1] ?? 0) + 1;
    widths.length = level - 1;
    const pad = widths.reduce((a, w) => a + w, 0);
    const marker = ordered ? `${counters[level - 1]}. ` : "- ";
    widths[level - 1] = marker.length;
    const inl = new Inline();
    for (const c of Array.from(p.childNodes)) inl.walk(c, { b: false, i: false, s: false });
    const text = paragraph(inl.emit()).replace(/\n/g, `\n${" ".repeat(pad + marker.length)}`);
    lines.push(" ".repeat(pad) + marker + text);
  }
  return lines.join("\n");
}

function table(el: Element, st: Style): string {
  const rows = Array.from(el.querySelectorAll("tr")).filter((r) => r.closest("table") === el);
  const grid: string[][] = [];
  rows.forEach((r) => {
    const cells: string[] = [];
    for (const c of Array.from(r.children)) {
      const t = c.tagName.toUpperCase();
      if (t !== "TD" && t !== "TH") continue;
      const inner = new Blocks(st);
      inner.container(c);
      const text = inner.out
        .map((b) => b.replace(/\\\n/g, "<br>").replace(/\n+/g, " "))
        .join("<br>")
        .replace(/\|/g, "\\|")
        .trim();
      cells.push(text);
      const span = Math.min(50, Number(c.getAttribute("colspan") ?? "1") || 1);
      for (let k = 1; k < span; k++) cells.push("");
    }
    if (cells.length) grid.push(cells);
  });
  if (!grid.length) return "";
  const cols = Math.max(...grid.map((r) => r.length));
  // A one-cell table is a layout box (mail signatures, Word text boxes): its content, not a table.
  if (cols === 1 && grid.length === 1) {
    const inner = new Blocks(st);
    inner.container(rows[0].children[0]);
    return inner.out.join("\n\n");
  }
  const line = (r: string[]) => `| ${Array.from({ length: cols }, (_, i) => r[i] ?? "").join(" | ")} |`;
  const out = [line(grid[0]), `| ${Array.from({ length: cols }, () => "---").join(" | ")} |`];
  for (const r of grid.slice(1)) out.push(line(r));
  return out.join("\n");
}

/** The Markdown for clipboard HTML. Blocks are separated by one blank line; no trailing newline. */
export function htmlToMarkdown(input: string | Document): string {
  const doc = typeof input === "string" ? parseHtml(input) : input;
  if (!doc.body) return "";
  const b = new Blocks();
  b.container(doc.body);
  return b.out
    .join("\n\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
