// TeX math in the shared Lezer Markdown parser (S13, FR-MD-06). One parser for the editor and the rendered
// view (plan §3), so math is a Markdown extension registered in `markdownSupport.ts`.
//
// - `InlineMath` (children `InlineMathMark`): `$…$` with the rules GitHub and Pandoc use: the opening `$`
//   is not followed by a space, the closing one is not preceded by a space and not followed by a digit
//   ("costs $5 and $10" stays text); `\$` is a literal dollar (the Escape parser sees it first); no line
//   end inside. `$$…$$` inside a paragraph is display math too (it may span lines).
// - `BlockMath` (children `BlockMathMark`, `MathText` per line, and the container markers): a line that is
//   `$$`, optionally followed by TeX, up to a line that ends with `$$`, also inside lists and quotes. An
//   unclosed block runs to the end of its container, like an unclosed fence.
// - Fenced ```math blocks stay `FencedCode`; the renderer draws them as display math.

import { tags as t, styleTags, Tag } from "@lezer/highlight";
import type { BlockContext, Element, InlineContext, Line, MarkdownConfig } from "@lezer/markdown";

/** The highlight tag of a formula's extent in Source mode (`tok-math`). */
export const mathTag = Tag.define();

const DOLLAR = 36;
const BACKSLASH = 92;
const BACKTICK = 96;
const isSpace = (c: number) => c === 32 || c === 9 || c === 10 || c === 13;
const isDigit = (c: number) => c >= 48 && c <= 57;

/** Skips a code span that starts at `i` (a backtick run): returns the position after it, or -1 if it is not closed. */
function skipCodeSpan(cx: InlineContext, i: number, end: number): number {
  let n = 0;
  while (i + n < end && cx.char(i + n) === BACKTICK) n++;
  for (let j = i + n; j < end; ) {
    if (cx.char(j) !== BACKTICK) {
      j++;
      continue;
    }
    let m = 0;
    while (j + m < end && cx.char(j + m) === BACKTICK) m++;
    if (m === n) return j + m;
    j += m;
  }
  return -1;
}

/** `$$…$$` inside a paragraph, starting at `pos`: the end, or -1. */
function displayInline(cx: InlineContext, pos: number): number {
  for (let i = pos + 2; i + 1 < cx.end; i++) {
    const c = cx.char(i);
    if (c === BACKSLASH) {
      i++;
      continue;
    }
    if (c === DOLLAR && cx.char(i + 1) === DOLLAR) return i > pos + 2 ? i + 2 : -1;
  }
  return -1;
}

/** `$…$` starting at `pos`: the position of the closing `$`, or -1. */
function closingDollar(cx: InlineContext, pos: number): number {
  if (pos + 1 >= cx.end || isSpace(cx.char(pos + 1)) || cx.char(pos + 1) === DOLLAR) return -1;
  for (let i = pos + 1; i < cx.end; i++) {
    const c = cx.char(i);
    if (c === 10 || c === 13) return -1;
    if (c === BACKSLASH) {
      i++; // `\$` (and any other escaped character) inside math is part of the TeX
      continue;
    }
    if (c === BACKTICK) {
      // A code span that starts inside wins (its `$` stays literal): no formula across it.
      const after = skipCodeSpan(cx, i, cx.end);
      if (after > 0) return -1;
      continue;
    }
    if (c === DOLLAR) {
      if (isSpace(cx.char(i - 1))) continue;
      if (i + 1 < cx.end && isDigit(cx.char(i + 1))) continue;
      return i;
    }
  }
  return -1;
}

function parseInlineMath(cx: InlineContext, next: number, pos: number): number {
  if (next !== DOLLAR) return -1;
  // The second `$` of a `$$` that did not make display math is text, not the start of a formula.
  if (pos > cx.offset && cx.char(pos - 1) === DOLLAR) return -1;
  if (cx.char(pos + 1) === DOLLAR) {
    const end = displayInline(cx, pos);
    if (end < 0) return -1;
    return cx.addElement(cx.elt("InlineMath", pos, end, [cx.elt("InlineMathMark", pos, pos + 2), cx.elt("InlineMathMark", end - 2, end)]));
  }
  const close = closingDollar(cx, pos);
  if (close < 0) return -1;
  return cx.addElement(cx.elt("InlineMath", pos, close + 1, [cx.elt("InlineMathMark", pos, pos + 1), cx.elt("InlineMathMark", close, close + 1)]));
}

/** Whether `line` opens a math block: `$$` at its start (not indented code), and no `$$` after it that is not at the end. */
export function opensBlockMath(line: Line): boolean {
  if (line.indent - line.baseIndent >= 4) return false;
  const text = line.text;
  if (text.charCodeAt(line.pos) !== DOLLAR || text.charCodeAt(line.pos + 1) !== DOLLAR) return false;
  const rest = text.slice(line.pos + 2).trimEnd();
  const inner = rest.indexOf("$$");
  // `$$a$$ is …` is a paragraph with display math in it; `$$a$$` alone is a block.
  return inner < 0 || inner === rest.length - 2;
}

function parseBlockMath(cx: BlockContext, line: Line): boolean {
  if (!opensBlockMath(line)) return false;
  const from = cx.lineStart + line.pos;
  const children: Element[] = [cx.elt("BlockMathMark", from, from + 2)];
  const text = (a: number, b: number) => {
    // Leading spaces are kept: a TeX matrix may be indented on purpose; only empty pieces are skipped.
    if (b > a) children.push(cx.elt("MathText", cx.lineStart + a, cx.lineStart + b));
  };
  const firstRest = line.text.slice(line.pos + 2).trimEnd();
  const firstEnd = line.pos + 2 + firstRest.length;
  if (firstRest.length >= 2 && firstRest.endsWith("$$")) {
    // One line: `$$x$$`.
    text(line.pos + 2, firstEnd - 2);
    children.push(cx.elt("BlockMathMark", cx.lineStart + firstEnd - 2, cx.lineStart + firstEnd));
    const to = cx.lineStart + firstEnd;
    cx.nextLine();
    cx.addElement(cx.elt("BlockMath", from, to, children));
    return true;
  }
  text(line.pos + 2, firstEnd);
  let to = cx.lineStart + firstEnd;
  // As FencedCode does: a line whose containers (list item, quote) no longer continue ends the block.
  // `Line.depth` is not in the typings; it is there at run time.
  while (cx.nextLine() && (line as Line & { depth: number }).depth >= cx.depth) {
    for (const m of line.markers) children.push(m);
    const body = line.text.trimEnd();
    if (body.length - line.basePos >= 2 && body.endsWith("$$")) {
      text(line.basePos, body.length - 2);
      children.push(cx.elt("BlockMathMark", cx.lineStart + body.length - 2, cx.lineStart + body.length));
      to = cx.lineStart + body.length;
      cx.nextLine();
      cx.addElement(cx.elt("BlockMath", from, to, children));
      return true;
    }
    text(line.basePos, body.length);
    if (body.length > line.basePos) to = cx.lineStart + body.length;
  }
  // Unclosed: up to the end of its container.
  cx.addElement(cx.elt("BlockMath", from, Math.max(to, from + 2), children));
  return true;
}

/** The math extension for `@lezer/markdown`. */
export const MathExtension: MarkdownConfig = {
  defineNodes: [{ name: "BlockMath", block: true }, "BlockMathMark", "MathText", "InlineMath", "InlineMathMark"],
  props: [
    styleTags({
      "InlineMath BlockMath": mathTag,
      "InlineMathMark BlockMathMark": t.processingInstruction,
    }),
  ],
  parseBlock: [
    {
      name: "BlockMath",
      before: "FencedCode",
      parse: parseBlockMath,
      // A `$$` line ends the paragraph above it (AI-written documents put no blank line before display math).
      endLeaf: (_cx, line) => opensBlockMath(line),
    },
  ],
  parseInline: [{ name: "InlineMath", before: "Emphasis", parse: parseInlineMath }],
};

/** The TeX of a math node and whether it is display math. `src` is the whole document text. */
export function mathSource(node: { name: string; from: number; to: number; getChildren(name: string): { from: number; to: number }[] }, src: string): { tex: string; display: boolean } {
  if (node.name === "InlineMath") {
    const marks = node.getChildren("InlineMathMark");
    const open = marks[0];
    const close = marks[1];
    return { tex: src.slice(open?.to ?? node.from, close?.from ?? node.to), display: !!open && open.to - open.from === 2 };
  }
  const parts = node.getChildren("MathText").map((n) => src.slice(n.from, n.to));
  return { tex: parts.join("\n"), display: true };
}
