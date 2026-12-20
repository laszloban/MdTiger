// Headings of a document, taken from the editor's Lezer tree (the same parse
// the renderer uses), the outline tree built from them, the keys that carry
// the fold state across edits, and the filter. Pure functions: no DOM.

import { ensureSyntaxTree } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";
import type { SyntaxNode } from "@lezer/common";

export interface Heading {
  level: number;
  /** The heading as written, reduced to plain text. Nothing is added (FR-NAV-02). */
  text: string;
  /** Source offsets of the heading (marker or first line to the end of its last line). */
  from: number;
  to: number;
  /** A direct child of the document (not inside a quote or a list). Only these have sections. */
  top: boolean;
}

export interface OutlineNode {
  h: Heading;
  /** Path of heading texts from the root plus an occurrence index among equal siblings (FR-NAV-05). */
  key: string;
  /** 1 for a root. */
  depth: number;
  parent: OutlineNode | null;
  children: OutlineNode[];
}

const HEADING_NAME = /^(ATX|Setext)Heading([1-6])$/;
const CONTAINERS = new Set(["Document", "Blockquote", "BulletList", "OrderedList", "ListItem"]);

const ESC = 0xe000;

/** Inline Markdown of a heading reduced to its plain text, for a caller that has only the string (FR-NAV-10). The outline uses
 *  `headingText`, which reads the syntax tree. */
export function plainHeadingText(raw: string): string {
  const inline = (s: string): string =>
    s
      .replace(/\\([\\`*_{}[\]()#+\-.!|~<>])/g, (_, c: string) => String.fromCharCode(ESC + c.charCodeAt(0)))
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/!?\[([^\]]*)\]\[[^\]]*\]/g, "$1")
      .replace(/<(https?:\/\/[^>\s]+|mailto:[^>\s]+)>/gi, "$1")
      .replace(/<\/?[a-zA-Z][^>]*>/g, "")
      .replace(/(\*\*|__|~~)/g, "")
      .replace(/\*([^*\n]+)\*/g, "$1")
      .replace(/(^|[^\p{L}\p{N}_])_([^_\n]+)_(?![\p{L}\p{N}_])/gu, "$1$2");
  const parts = raw.split(/(`+[^`]+?`+)/);
  const out = parts
    .map((p, i) => {
      if (i % 2 === 1) return p.replace(/^`+|`+$/g, "").trim();
      return inline(p);
    })
    .join("");
  // Escaped characters were parked in the private use area: bring them back as plain characters.
  return out
    .replace(/[-]/g, (c) => String.fromCharCode(c.charCodeAt(0) - ESC))
    .replace(/\s+/g, " ")
    .trim();
}

/** Named and numeric character references, as the rendered view shows them. Unknown names stay as written. */
const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", copy: "\u00a9", reg: "\u00ae", trade: "\u2122", hellip: "\u2026", mdash: "\u2014", ndash: "\u2013", laquo: "\u00ab", raquo: "\u00bb", ldquo: "\u201c", rdquo: "\u201d", lsquo: "\u2018", rsquo: "\u2019", times: "\u00d7", deg: "\u00b0", euro: "\u20ac" };
export function decodeEntity(ref: string): string {
  const m = /^&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([A-Za-z][A-Za-z0-9]*));$/.exec(ref);
  if (!m) return ref;
  if (m[3]) return ENTITIES[m[3]] ?? ref;
  const code = m[1] ? parseInt(m[1], 10) : parseInt(m[2], 16);
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "\ufffd";
}

/** Nodes that are syntax, not text. */
const MARKS = new Set(["HeaderMark", "EmphasisMark", "CodeMark", "LinkMark", "StrikethroughMark", "QuoteMark", "ListMark", "LinkTitle", "LinkLabel", "HTMLTag", "Comment", "FootnoteReference"]);

/**
 * A heading's text as the rendered view shows it (FR-NAV-10), from the heading's inline nodes in the Lezer tree: marks
 * and link targets are dropped, link and image text kept, escapes and entities resolved, raw HTML tags and footnote
 * references left out. Inline nodes this function does not know (math from S13, for example) keep their source text.
 */
export function headingText(node: SyntaxNode, slice: (from: number, to: number) => string): string {
  const marks = node.getChildren("HeaderMark");
  let from = node.from;
  let to = node.to;
  if (node.name.startsWith("ATX")) {
    if (marks[0]) from = marks[0].to;
    if (marks.length > 1) to = marks[marks.length - 1].from;
  } else if (marks.length) {
    to = marks[marks.length - 1].from; // the Setext underline
  }
  const text = (n: SyntaxNode, a: number, b: number): string => {
    let out = "";
    let at = a;
    for (let c = n.firstChild; c; c = c.nextSibling) {
      if (c.to <= a || c.from >= b) continue;
      if (c.from > at) out += slice(at, c.from);
      out += one(c);
      at = Math.max(at, c.to);
    }
    if (at < b) out += slice(at, b);
    return out;
  };
  const one = (c: SyntaxNode): string => {
    if (MARKS.has(c.name)) return "";
    switch (c.name) {
      case "InlineCode": {
        const m = c.getChildren("CodeMark");
        return slice(m[0]?.to ?? c.from, m[1]?.from ?? c.to).trim();
      }
      case "Link":
      case "Image": {
        const m = c.getChildren("LinkMark");
        return text(c, m[0]?.to ?? c.from, m[1]?.from ?? c.to);
      }
      case "Autolink": {
        const u = c.getChild("URL");
        return u ? slice(u.from, u.to) : slice(c.from, c.to).slice(1, -1);
      }
      case "Escape":
        return slice(c.from + 1, c.to);
      case "Entity":
        return decodeEntity(slice(c.from, c.to));
      default:
        return c.firstChild ? text(c, c.from, c.to) : slice(c.from, c.to);
    }
  };
  return text(node, from, to).replace(/\s+/g, " ").trim();
}

/** All headings of the document in order, or null while the parse isn't finished. */
export function headingsFromState(state: EditorState, timeoutMs = 200): Heading[] | null {
  const tree = ensureSyntaxTree(state, state.doc.length, timeoutMs);
  if (!tree) return null;
  const doc = state.doc;
  const out: Heading[] = [];
  tree.iterate({
    enter(n) {
      const m = HEADING_NAME.exec(n.name);
      if (!m) return CONTAINERS.has(n.name);
      out.push({ level: +m[2], text: headingText(n.node, (a, b) => doc.sliceString(a, b)), from: n.from, to: n.to, top: n.node.parent?.name === "Document" });
      return false;
    },
  });
  return out;
}

/** The outline tree. A jump in levels (H1 then H3) nests the H3 under the H1; no heading is invented. */
export function buildTree(headings: readonly Heading[]): { roots: OutlineNode[]; nodes: OutlineNode[] } {
  const roots: OutlineNode[] = [];
  const nodes: OutlineNode[] = [];
  const stack: OutlineNode[] = [];
  const seenRoot = new Map<string, number>();
  const seenOf = new Map<OutlineNode, Map<string, number>>();
  for (const h of headings) {
    while (stack.length && stack[stack.length - 1].h.level >= h.level) stack.pop();
    const parent = stack.length ? stack[stack.length - 1] : null;
    let seen = parent ? seenOf.get(parent) : seenRoot;
    if (!seen) seenOf.set(parent!, (seen = new Map()));
    const n = seen.get(h.text) ?? 0;
    seen.set(h.text, n + 1);
    const node: OutlineNode = {
      h,
      key: `${parent ? parent.key : ""}\u001f${h.text}\u001e${n}`,
      depth: parent ? parent.depth + 1 : 1,
      parent,
      children: [],
    };
    (parent ? parent.children : roots).push(node);
    nodes.push(node);
    stack.push(node);
  }
  return { roots, nodes };
}

/** True when two heading lists show the same rows (offsets may differ). */
export function sameOutline(a: readonly Heading[], b: readonly Heading[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i].level !== b[i].level || a[i].text !== b[i].text) return false;
  return true;
}

export interface OutlineRow {
  node: OutlineNode;
  /** Shown because it matches the filter (always true without a filter). */
  matches: boolean;
}

/** Substring, case-insensitive, accent-sensitive (FR-NAV-08). */
export function matchesFilter(text: string, query: string): boolean {
  return text.toLowerCase().includes(query.toLowerCase());
}

/** The rows to show: folded subtrees are left out; with a filter only the matches and their ancestors show, folds ignored. */
export function visibleRows(roots: readonly OutlineNode[], folded: ReadonlySet<string>, filter: string): OutlineRow[] {
  const q = filter.trim();
  const rows: OutlineRow[] = [];
  if (!q) {
    const walk = (list: readonly OutlineNode[]) => {
      for (const n of list) {
        rows.push({ node: n, matches: true });
        if (n.children.length && !folded.has(n.key)) walk(n.children);
      }
    };
    walk(roots);
    return rows;
  }
  // A node shows if it or a descendant matches.
  const walk = (n: OutlineNode): boolean => {
    const own = matchesFilter(n.h.text, q);
    const start = rows.length;
    rows.push({ node: n, matches: own });
    let any = own;
    for (const c of n.children) if (walk(c)) any = true;
    if (!any) rows.length = start;
    return any;
  };
  for (const r of roots) walk(r);
  return rows;
}

/** Fold state after a rebuild: keys that no longer exist are dropped, new nodes start expanded. */
export function reconcileFolds(folded: ReadonlySet<string>, nodes: readonly OutlineNode[]): Set<string> {
  const out = new Set<string>();
  if (!folded.size) return out;
  for (const n of nodes) if (n.children.length && folded.has(n.key)) out.add(n.key);
  return out;
}

/** Keys that fold every node that has children. */
export function collapseAllKeys(nodes: readonly OutlineNode[]): Set<string> {
  return new Set(nodes.filter((n) => n.children.length).map((n) => n.key));
}

/** Keys that show headings down to `level` (1 to 6): nodes of that level or deeper are folded. */
export function expandToLevelKeys(nodes: readonly OutlineNode[], level: number): Set<string> {
  return new Set(nodes.filter((n) => n.children.length && n.h.level >= level).map((n) => n.key));
}

/** Index of the last heading that starts at or before `pos` (-1 if none). Headings are sorted by offset. */
export function currentHeadingIndex(headings: readonly Heading[], pos: number): number {
  let lo = 0;
  let hi = headings.length - 1;
  let idx = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (headings[mid].from <= pos) {
      idx = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return idx;
}
