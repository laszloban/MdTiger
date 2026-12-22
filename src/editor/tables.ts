// Table tools (FR-TABLE-02, FR-TABLE-03): standardize a GFM table to its
// canonical form, and build a new empty table. Pure functions on EditorState.
//
// Cells are split with the same rule as Lezer's GFM table parser (an unescaped
// `|` ends a cell, also inside a code span), so what the renderer sees as a
// cell is what is aligned here. Text inside cells is kept byte for byte.

import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import type { EditorState, TransactionSpec } from "@codemirror/state";
import { EditorSelection } from "@codemirror/state";
import { isolateHistory } from "@codemirror/commands";
import type { SyntaxNode } from "@lezer/common";

export type Align = "none" | "left" | "center" | "right";

const MIN_WIDTH = 3;

/** East Asian wide and fullwidth blocks, emoji: two columns. */
function isWide(cp: number): boolean {
  return (
    (cp >= 0x1100 && cp <= 0x115f) ||
    (cp >= 0x2e80 && cp <= 0xa4cf && cp !== 0x303f) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe30 && cp <= 0xfe6f) ||
    (cp >= 0xff00 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    (cp >= 0x1f300 && cp <= 0x1f64f) ||
    (cp >= 0x1f900 && cp <= 0x1f9ff) ||
    (cp >= 0x20000 && cp <= 0x3fffd)
  );
}

/** Display width: one column per code point, two for East Asian wide ones,
 *  none for combining marks (a decomposed accent shares its letter's column). */
export function displayWidth(s: string): number {
  let w = 0;
  for (const ch of s) {
    const cp = ch.codePointAt(0)!;
    if (cp >= 0x0300 && cp <= 0x036f) continue;
    w += isWide(cp) ? 2 : 1;
  }
  return w;
}

const blank = (s: string) => /^[ \t]*$/.test(s);
const trimCell = (s: string) => s.replace(/^[ \t]+|[ \t]+$/g, "");

/** The cells of one table line (same rule as Lezer's `parseRow`): optional
 *  leading and trailing pipes, `\|` does not split. */
export function splitRow(line: string): string[] {
  const parts: string[] = [];
  let cur = "";
  let esc = false;
  for (const ch of line) {
    if (ch === "|" && !esc) {
      parts.push(cur);
      cur = "";
    } else cur += ch;
    esc = !esc && ch === "\\";
  }
  parts.push(cur);
  if (parts.length > 1 && blank(parts[0])) parts.shift();
  if (parts.length > 0 && blank(parts[parts.length - 1])) parts.pop();
  return parts.map(trimCell);
}

function alignOf(cell: string): Align {
  const m = /^(:?)-+(:?)$/.exec(cell);
  if (!m) return "none";
  if (m[1] && m[2]) return "center";
  if (m[1]) return "left";
  if (m[2]) return "right";
  return "none";
}

function pad(text: string, width: number, align: Align): string {
  const gap = width - displayWidth(text);
  if (gap <= 0) return text;
  if (align === "right") return " ".repeat(gap) + text;
  if (align === "center") {
    const left = Math.floor(gap / 2);
    return " ".repeat(left) + text + " ".repeat(gap - left);
  }
  return text + " ".repeat(gap);
}

function delimiterCell(width: number, align: Align): string {
  switch (align) {
    case "left":
      return ":" + "-".repeat(width - 1);
    case "right":
      return "-".repeat(width - 1) + ":";
    case "center":
      return ":" + "-".repeat(width - 2) + ":";
    default:
      return "-".repeat(width);
  }
}

/** Canonical lines for a table given as its source lines (header, delimiter
 *  row, body rows). Null if the second line is not a delimiter row. */
export function standardizeLines(lines: string[]): string[] | null {
  const g = parseGrid(lines);
  return g ? formatGrid(g.rows, g.aligns) : null;
}

/** A parsed table: the header row and the body rows (all `aligns.length` cells wide), and the column alignments. */
export interface TableGrid {
  rows: string[][];
  aligns: Align[];
}

/** Parses a table's source lines into a rectangular grid; null if the second line is not a delimiter row. */
export function parseGrid(lines: string[]): TableGrid | null {
  if (lines.length < 2) return null;
  const delim = splitRow(lines[1]);
  if (!delim.length || !delim.every((c) => /^:?-+:?$/.test(c))) return null;
  const rows = [splitRow(lines[0]), ...lines.slice(2).map(splitRow)];
  const cols = Math.max(delim.length, ...rows.map((r) => r.length));
  return {
    aligns: Array.from({ length: cols }, (_, i) => (i < delim.length ? alignOf(delim[i]) : "none")),
    rows: rows.map((r) => Array.from({ length: cols }, (_, i) => r[i] ?? "")),
  };
}

/** The canonical lines of a grid: header, delimiter row, body rows (FR-TABLE-02). `grid[0]` is the header. */
export function formatGrid(grid: string[][], aligns: Align[]): string[] {
  const cols = aligns.length;
  const widths = Array.from({ length: cols }, (_, c) => Math.max(MIN_WIDTH, ...grid.map((r) => displayWidth(r[c]))));
  const fmt = (cells: string[]) => "| " + cells.join(" | ") + " |";
  return [
    fmt(grid[0].map((t, c) => pad(t, widths[c], aligns[c]))),
    fmt(aligns.map((a, c) => delimiterCell(widths[c], a))),
    ...grid.slice(1).map((r) => fmt(r.map((t, c) => pad(t, widths[c], aligns[c])))),
  ];
}

function tree(state: EditorState) {
  return ensureSyntaxTree(state, state.doc.length, 2000) ?? syntaxTree(state);
}

/** The edit for one Table node, or null if it is already standard (or lives
 *  inside a list or quote, where the line prefix is not ours to rewrite). */
function tableChange(state: EditorState, node: SyntaxNode): { from: number; to: number; insert: string } | null {
  if (node.parent && node.parent.name !== "Document") return null;
  const first = state.doc.lineAt(node.from);
  const last = state.doc.lineAt(node.to);
  const old: string[] = [];
  for (let n = first.number; n <= last.number; n++) old.push(state.doc.line(n).text);
  const out = standardizeLines(old);
  if (!out) return null;
  const next = out.join(state.lineBreak);
  if (next === old.join(state.lineBreak)) return null;
  return { from: first.from, to: last.to, insert: next };
}

function spec(state: EditorState, changes: { from: number; to: number; insert: string }[]): TransactionSpec | null {
  if (!changes.length) return null;
  return { changes, userEvent: "input.format", annotations: isolateHistory.of("full"), scrollIntoView: true };
}

/** Standardizes the table under the cursor (the main selection's head). */
export function standardizeTableAt(state: EditorState): TransactionSpec | null {
  const pos = state.selection.main.head;
  let n: SyntaxNode | null = tree(state).resolveInner(pos, -1);
  while (n && n.name !== "Table") n = n.parent;
  if (!n) return null;
  const ch = tableChange(state, n);
  return ch ? spec(state, [ch]) : null;
}

/** Whether the cursor is inside a table (enables the single-table command). */
export function inTable(state: EditorState): boolean {
  let n: SyntaxNode | null = syntaxTree(state).resolveInner(state.selection.main.head, -1);
  while (n && n.name !== "Table") n = n.parent;
  return !!n;
}

/** Standardizes every table in the document, in one transaction. */
export function standardizeAllTables(state: EditorState): TransactionSpec | null {
  const changes: { from: number; to: number; insert: string }[] = [];
  tree(state).iterate({
    enter(ref) {
      if (ref.name !== "Table") return;
      const ch = tableChange(state, ref.node);
      if (ch) changes.push(ch);
      return false;
    },
  });
  return spec(state, changes);
}

/** The source lines of an empty table: a header row of blank cells and
 *  `rows - 1` blank body rows, standardized. */
export function tableLines(cols: number, rows: number): string[] {
  const blankRow = "| " + Array.from({ length: cols }, () => " ".repeat(MIN_WIDTH)).join(" | ") + " |";
  const delim = "| " + Array.from({ length: cols }, () => "-".repeat(MIN_WIDTH)).join(" | ") + " |";
  return [blankRow, delim, ...Array.from({ length: Math.max(0, rows - 1) }, () => blankRow)];
}

/** Inserts a block of text (a table, a rule) as its own paragraph: at the
 *  current line if it is empty, else after it; blank lines around it. The
 *  cursor goes `cursorAt` characters into the block. */
export function insertBlock(state: EditorState, block: string, cursorAt: number): TransactionSpec | null {
  const { doc } = state;
  const line = doc.lineAt(state.selection.main.head);
  // Not inside code or front matter.
  let n: SyntaxNode | null = tree(state).resolveInner(line.from, 1);
  while (n) {
    if (n.name === "FencedCode" || n.name === "CodeBlock" || n.name === "FrontMatter") return null;
    n = n.parent;
  }
  const nl = state.lineBreak;
  const prev = line.number > 1 ? doc.line(line.number - 1) : null;
  const next = line.number < doc.lines ? doc.line(line.number + 1) : null;
  let from: number;
  let to: number;
  let before: string;
  if (blank(line.text)) {
    from = line.from;
    to = line.to;
    before = prev && !blank(prev.text) ? nl : "";
  } else {
    from = to = line.to;
    before = nl + nl;
  }
  const after = next && !blank(next.text) ? nl : "";
  const insert = before + block + after;
  return {
    changes: { from, to, insert },
    selection: EditorSelection.cursor(from + before.length + cursorAt),
    userEvent: "input.format",
    annotations: isolateHistory.of("full"),
    scrollIntoView: true,
  };
}

/** Inserts an empty table of `cols` columns and `rows` rows (the header counts
 *  as a row), the cursor in the first header cell. */
export function insertTable(state: EditorState, cols: number, rows: number): TransactionSpec | null {
  const c = Math.max(1, Math.min(50, Math.floor(cols)));
  const r = Math.max(1, Math.min(500, Math.floor(rows)));
  return insertBlock(state, tableLines(c, r).join(state.lineBreak), 2);
}
