// Paste (S15): HTML on the clipboard becomes Markdown (FR-EDIT-12), an image is saved next to the document and linked
// (FR-LINK-04). Everything else is CodeMirror's own plain-text paste, unchanged.

import { syntaxTree } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import type { SyntaxNode } from "@lezer/common";
import { htmlToMarkdown, isRichHtml, parseHtml } from "./htmlToMarkdown";

export type PasteDecision = { kind: "image" } | { kind: "markdown"; markdown: string } | { kind: "plain" };

/** Syntax nodes inside which a paste is always plain text: code, front matter, raw HTML. */
const LITERAL = new Set(["FencedCode", "CodeBlock", "InlineCode", "CodeText", "FrontMatter", "HTMLBlock", "CommentBlock"]);

/** True if `pos` lies inside code (or other literal text), where a paste must stay exactly what was copied. */
export function inLiteralContext(state: EditorState, pos: number): boolean {
  const tree = syntaxTree(state);
  for (const side of [-1, 1] as const) {
    for (let n: SyntaxNode | null = tree.resolveInner(pos, side); n; n = n.parent) if (LITERAL.has(n.name) && n.from < pos && pos < n.to) return true;
  }
  return false;
}

/** What a paste with this clipboard content should do. */
export function decidePaste(data: { text: string; html: string; hasImage: boolean }, literal: boolean): PasteDecision {
  if (data.hasImage && !data.text.trim()) return { kind: "image" };
  if (literal || !data.html.trim()) return { kind: "plain" };
  const doc = parseHtml(data.html);
  if (!isRichHtml(doc)) return { kind: "plain" };
  const markdown = htmlToMarkdown(doc);
  return markdown ? { kind: "markdown", markdown } : { kind: "plain" };
}

/** Markdown that is one line of inline text goes in as it is; blocks get the blank lines a block needs around them. */
export function isInline(md: string): boolean {
  return !md.includes("\n") && !/^(#{1,6} |[-+] |\d{1,9}\. |> |\||```|---$)/.test(md);
}

/** Replaces the main selection with pasted Markdown: one transaction (one undo step), the cursor after it. */
export function insertPasted(view: EditorView, md: string): void {
  const state = view.state;
  const { from, to } = state.selection.main;
  let text = md;
  if (!isInline(md)) {
    const line = state.doc.lineAt(from);
    const before = state.doc.sliceString(line.from, from);
    if (before.trim()) text = `\n\n${text}`;
    else if (line.number > 1 && from === line.from && state.doc.line(line.number - 1).text.trim()) text = `\n${text}`;
    const endLine = state.doc.lineAt(to);
    const after = state.doc.sliceString(to, endLine.to);
    if (after.trim()) text += "\n\n";
    else if (endLine.number < state.doc.lines && state.doc.line(endLine.number + 1).text.trim()) text += "\n";
  }
  // The cursor goes after the pasted text, before the blank line added behind it.
  const body = text.trimEnd();
  const insert = state.toText(text.split("\n").join(state.lineBreak));
  const cursorAt = from + state.toText(body.split("\n").join(state.lineBreak)).length;
  view.dispatch({
    changes: { from, to, insert },
    selection: { anchor: cursorAt },
    userEvent: "input.paste",
    scrollIntoView: true,
  });
}

/** The file-name stem of a pasted image: `pasted-YYYYMMDD-HHMMSS` in local time. */
export function imageStem(now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `pasted-${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
}

/** The Markdown for an image saved at `rel` (relative to the document). */
export const imageMarkdown = (rel: string) => `![](${/[\s()<>]/.test(rel) ? `<${rel}>` : rel})`;

/** The first image file of a paste event's data, if any. */
export function imageFileOf(data: DataTransfer): File | null {
  for (const item of Array.from(data.items ?? [])) {
    if (item.kind === "file" && item.type.startsWith("image/")) {
      const f = item.getAsFile();
      if (f) return f;
    }
  }
  for (const f of Array.from(data.files ?? [])) if (f.type.startsWith("image/")) return f;
  return null;
}
