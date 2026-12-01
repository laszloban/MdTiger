import { ensureSyntaxTree } from "@codemirror/language";
import { EditorSelection, type EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import tablesMd from "../../tests/fixtures/tables.md?raw";
import tablesStandardMd from "../../tests/fixtures/tables.standard.md?raw";
import { createEditorState } from "./createEditor";
import { displayWidth, insertTable, splitRow, standardizeAllTables, standardizeLines, standardizeTableAt, tableLines } from "./tables";

function stateOf(text: string, caret = 0): EditorState {
  let s = createEditorState(text, "\n");
  s = s.update({ selection: EditorSelection.single(caret) }).state;
  ensureSyntaxTree(s, s.doc.length, 5000);
  return s;
}

/** The document after a command (or the same text when it does nothing). */
function after(s: EditorState, spec: ReturnType<typeof standardizeAllTables>): string {
  return spec ? s.update(spec).state.doc.toString() : s.doc.toString();
}
const standardizeAll = (text: string) => after(stateOf(text), standardizeAllTables(stateOf(text)));

describe("splitRow", () => {
  it("handles outer pipes, padding and escaped pipes", () => {
    expect(splitRow("| a | b |")).toEqual(["a", "b"]);
    expect(splitRow("a|b")).toEqual(["a", "b"]);
    expect(splitRow("|a|b|")).toEqual(["a", "b"]);
    expect(splitRow("| a \\| b | c |")).toEqual(["a \\| b", "c"]);
    expect(splitRow("| a | | c |")).toEqual(["a", "", "c"]);
    expect(splitRow("| short row |")).toEqual(["short row"]);
  });
});

describe("displayWidth", () => {
  it("counts code points, wide characters twice, combining marks not at all", () => {
    expect(displayWidth("abc")).toBe(3);
    expect(displayWidth("árvíztűrő tükörfúrógép")).toBe(22);
    expect(displayWidth("日本語")).toBe(6);
    expect(displayWidth("é")).toBe(1);
  });
});

describe("standardizeLines", () => {
  it("pads columns to the widest cell and keeps the alignment row", () => {
    expect(standardizeLines(["| Left | Center | Right |", "|:-----|:------:|------:|", "| a | b | c |", "| longer cell | mid | 1 234 |"])).toEqual([
      "| Left        | Center | Right |",
      "| :---------- | :----: | ----: |",
      "| a           |   b    |     c |",
      "| longer cell |  mid   | 1 234 |",
    ]);
  });

  it("fills short rows and widens the table for long ones", () => {
    expect(standardizeLines(["|Name|Value|", "|-|-|", "|missing padding|1|", "| extra cell | 2 | 3 |", "| short row |"])).toEqual([
      "| Name            | Value |     |",
      "| --------------- | ----- | --- |",
      "| missing padding | 1     |     |",
      "| extra cell      | 2     | 3   |",
      "| short row       |       |     |",
    ]);
  });

  it("keeps escaped pipes and code spans", () => {
    expect(standardizeLines(["a|b", "-|-", "x \\| y|`z`"])).toEqual(["| a      | b   |", "| ------ | --- |", "| x \\| y | `z` |"]);
  });

  it("aligns Hungarian text and wide characters by display width", () => {
    const out = standardizeLines(["| név | érték |", "|---|---|", "| árvíztűrő | 日本 |", "| a | b |"])!;
    // Each cell ends at the same column.
    expect(new Set(out.map((l) => displayWidth(l))).size).toBe(1);
  });

  it("is idempotent", () => {
    const once = standardizeLines(["|Name|Value|", "|-|:-:|", "|missing padding|1|", "| extra cell | 2 | 3 |"])!;
    expect(standardizeLines(once)).toEqual(once);
  });

  it("refuses a second line that is not a delimiter row", () => {
    expect(standardizeLines(["| a | b |", "| c | d |"])).toBeNull();
  });
});

describe("standardize in a document", () => {
  const messy = "# T\n\n|a|b|\n|-|-|\n|longer|x|\n\ntext\n\n| q |\n|:-:|\n| 1 |\n";

  it("rewrites every table in one transaction, and a second run changes nothing", () => {
    const s = stateOf(messy);
    const spec = standardizeAllTables(s)!;
    expect(spec).not.toBeNull();
    const out = s.update(spec).state.doc.toString();
    expect(out).toBe("# T\n\n| a      | b   |\n| ------ | --- |\n| longer | x   |\n\ntext\n\n|  q  |\n| :-: |\n|  1  |\n");
    const s2 = stateOf(out);
    expect(standardizeAllTables(s2)).toBeNull();
  });

  it("the single-table command works on the table under the cursor only", () => {
    const caret = messy.indexOf("longer");
    const s = stateOf(messy, caret);
    const out = after(s, standardizeTableAt(s));
    expect(out).toContain("| a      | b   |");
    expect(out).toContain("|:-:|");
    expect(standardizeTableAt(stateOf(messy, 0))).toBeNull();
  });

  it("leaves tables inside code blocks alone", () => {
    const text = "```\n|a|b|\n|-|-|\n```\n";
    expect(standardizeAll(text)).toBe(text);
  });

  it("matches the fixture", () => {
    const src = tablesMd;
    const expected = tablesStandardMd;
    expect(standardizeAll(src)).toBe(expected);
    expect(standardizeAll(expected)).toBe(expected);
  });
});

describe("insert table", () => {
  it("makes a standardized empty 3 x 2 table", () => {
    expect(tableLines(3, 2)).toEqual(["|     |     |     |", "| --- | --- | --- |", "|     |     |     |"]);
  });

  it("goes after the current line with a blank line between, cursor in the first header cell", () => {
    const s = stateOf("text", 4);
    const next = s.update(insertTable(s, 3, 2)!).state;
    expect(next.doc.toString()).toBe("text\n\n|     |     |     |\n| --- | --- | --- |\n|     |     |     |");
    expect(next.selection.main.head).toBe("text\n\n| ".length);
  });

  it("uses an empty line as it is", () => {
    const s = stateOf("a\n\n\n\nb", 3);
    const next = s.update(insertTable(s, 1, 1)!).state;
    expect(next.doc.toString()).toBe("a\n\n|     |\n| --- |\n\nb");
  });

  it("the result is a table that standardizing leaves alone", () => {
    const s = stateOf("", 0);
    const out = s.update(insertTable(s, 4, 3)!).state.doc.toString();
    expect(standardizeAll(out)).toBe(out);
  });

  it("not inside a code block", () => {
    const s = stateOf("```\ncode\n```", 6);
    expect(insertTable(s, 2, 2)).toBeNull();
  });
});
