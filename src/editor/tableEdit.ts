// Structural table edits (FR-TABLE-04): add or remove a row or column, move a
// column, set a column's alignment. Pure functions on EditorState, like the
// S07 table tools in tables.ts: the table under the cursor is parsed with the
// same cell rule as the renderer, changed as a grid and written back in the
// standardized form, as one undo step. Cell text is kept byte for byte.

import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import { EditorSelection, type EditorState, type TransactionSpec } from "@codemirror/state";
import { isolateHistory } from "@codemirror/commands";
import type { SyntaxNode } from "@lezer/common";
import { formatGrid, parseGrid, type Align, type TableGrid } from "./tables";

/** The table under the main cursor: its line range, its grid and the cell the cursor is in. */
export interface TableAt {
  fromLine: number;
  toLine: number;
  grid: TableGrid;
  /** Source line index in the table: 0 the header, 1 the delimiter row, 2… the body rows. */
  line: number;
  /** The column the cursor is in. */
  col: number;
}

/** Index of the cell `offset` falls in: the unescaped pipes before it (a leading pipe not counted). */
export function columnAt(lineText: string, offset: number): number {
  let pipes = 0;
  let esc = false;
  let leading = false;
  let seenText = false;
  for (let i = 0; i < offset && i < lineText.length; i++) {
    const ch = lineText[i];
    if (ch === "|" && !esc) {
      if (!seenText && pipes === 0) leading = true;
      pipes++;
    } else if (ch !== " " && ch !== "\t") seenText = true;
    esc = !esc && ch === "\\";
  }
  return Math.max(0, leading ? pipes - 1 : pipes);
}

/** Offset in `line` where the text of cell `col` starts (after its pipe and the padding); one space after the pipe for an empty cell. */
export function cellTextStart(line: string, col: number): number {
  let pipes = 0;
  let esc = false;
  let afterPipe = 0;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === "|" && !esc && ++pipes === col + 1) {
      afterPipe = i + 1;
      break;
    }
    esc = !esc && ch === "\\";
  }
  let i = afterPipe;
  while (i < line.length && line[i] === " ") i++;
  if (i >= line.length || line[i] === "|") return Math.min(afterPipe + 1, i);
  return i;
}

function tree(state: EditorState) {
  return ensureSyntaxTree(state, state.doc.length, 2000) ?? syntaxTree(state);
}

/** The table under the cursor, or null (also for tables inside lists or quotes: their line prefix is not ours to rewrite). */
export function tableAt(state: EditorState): TableAt | null {
  const pos = state.selection.main.head;
  let n: SyntaxNode | null = tree(state).resolveInner(pos, -1);
  while (n && n.name !== "Table") n = n.parent;
  if (!n || (n.parent && n.parent.name !== "Document")) return null;
  const first = state.doc.lineAt(n.from);
  const last = state.doc.lineAt(n.to);
  const lines: string[] = [];
  for (let k = first.number; k <= last.number; k++) lines.push(state.doc.line(k).text);
  const grid = parseGrid(lines);
  if (!grid) return null;
  const cur = state.doc.lineAt(pos);
  const line = Math.min(Math.max(0, cur.number - first.number), lines.length - 1);
  const col = Math.min(columnAt(cur.text, pos - cur.from), grid.aligns.length - 1);
  return { fromLine: first.number, toLine: last.number, grid, line, col };
}

export type TableEdit =
  | "rowAbove"
  | "rowBelow"
  | "deleteRow"
  | "colLeft"
  | "colRight"
  | "deleteCol"
  | "moveColLeft"
  | "moveColRight"
  | "alignLeft"
  | "alignCenter"
  | "alignRight"
  | "alignNone";

const ALIGN_OF: Partial<Record<TableEdit, Align>> = { alignLeft: "left", alignCenter: "center", alignRight: "right", alignNone: "none" };

/** The grid after the edit and where the cursor goes (row 0 the header, 1… body rows; a column), or null if the edit does not apply. */
export function editGrid(t: TableAt, edit: TableEdit): { grid: TableGrid; row: number; col: number } | null {
  const rows = t.grid.rows.map((r) => [...r]);
  const aligns = [...t.grid.aligns];
  const cols = aligns.length;
  // Grid row of the cursor: the header and the delimiter row are row 0.
  const row = t.line <= 1 ? 0 : t.line - 1;
  const col = t.col;
  const blankRow = () => Array.from({ length: cols }, () => "");
  switch (edit) {
    case "rowAbove":
    case "rowBelow": {
      const at = row === 0 ? 1 : edit === "rowAbove" ? row : row + 1;
      rows.splice(at, 0, blankRow());
      return { grid: { rows, aligns }, row: at, col };
    }
    case "deleteRow": {
      if (row === 0) return null;
      rows.splice(row, 1);
      return { grid: { rows, aligns }, row: Math.min(row, rows.length - 1), col };
    }
    case "colLeft":
    case "colRight": {
      const at = edit === "colLeft" ? col : col + 1;
      for (const r of rows) r.splice(at, 0, "");
      aligns.splice(at, 0, "none");
      return { grid: { rows, aligns }, row, col: at };
    }
    case "deleteCol": {
      if (cols <= 1) return null;
      for (const r of rows) r.splice(col, 1);
      aligns.splice(col, 1);
      return { grid: { rows, aligns }, row, col: Math.min(col, cols - 2) };
    }
    case "moveColLeft":
    case "moveColRight": {
      const to = edit === "moveColLeft" ? col - 1 : col + 1;
      if (to < 0 || to >= cols) return null;
      for (const r of rows) [r[col], r[to]] = [r[to], r[col]];
      [aligns[col], aligns[to]] = [aligns[to], aligns[col]];
      return { grid: { rows, aligns }, row, col: to };
    }
    default: {
      const a = ALIGN_OF[edit];
      if (a === undefined) return null;
      aligns[col] = a;
      return { grid: { rows, aligns }, row, col };
    }
  }
}

/** Whether `edit` would change the table under the cursor (enables the command). */
export function canEditTable(state: EditorState, edit: TableEdit): boolean {
  const t = tableAt(state);
  if (!t) return false;
  const r = editGrid(t, edit);
  if (!r) return false;
  if (edit.startsWith("align")) return t.grid.aligns[t.col] !== ALIGN_OF[edit];
  return true;
}

/** Why `edit` cannot run here (for the palette's greyed entry), or null when it can. */
export function tableEditWhy(state: EditorState, edit: TableEdit): string | null {
  if (canEditTable(state, edit)) return null;
  if (!tableAt(state)) return "Put the cursor in a table first (not inside a list or quote)";
  if (edit === "deleteRow") return "The header row cannot be deleted";
  if (edit === "deleteCol") return "The last column cannot be deleted";
  if (edit === "moveColLeft" || edit === "moveColRight") return "The column is already at the edge";
  return "The column already has this alignment";
}

/** The alignment of the column under the cursor, or null outside a table. */
export function columnAlignAt(state: EditorState): Align | null {
  const t = tableAt(state);
  return t ? t.grid.aligns[t.col] : null;
}

/** The transaction for a structural edit of the table under the cursor; null if there is none or the edit does not apply. */
export function editTable(state: EditorState, edit: TableEdit): TransactionSpec | null {
  const t = tableAt(state);
  if (!t) return null;
  const r = editGrid(t, edit);
  if (!r) return null;
  const out = formatGrid(r.grid.rows, r.grid.aligns);
  const from = state.doc.line(t.fromLine).from;
  const to = state.doc.line(t.toLine).to;
  const insert = out.join(state.lineBreak);
  // The cursor: the line of row `r.row` (the delimiter row sits after the header).
  const outLine = r.row === 0 ? 0 : r.row + 1;
  let offset = 0;
  for (let i = 0; i < outLine; i++) offset += out[i].length + state.lineBreak.length;
  offset += cellTextStart(out[outLine], r.col);
  return {
    changes: { from, to, insert },
    selection: EditorSelection.cursor(from + offset),
    userEvent: "input.format",
    annotations: isolateHistory.of("full"),
    scrollIntoView: true,
  };
}
