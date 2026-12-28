import { ensureSyntaxTree } from "@codemirror/language";
import { undo } from "@codemirror/commands";
import { EditorSelection, type EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { describe, expect, it } from "vitest";
import { createEditorState } from "./createEditor";
import { canEditTable, cellTextStart, columnAlignAt, columnAt, editTable, tableAt, type TableEdit } from "./tableEdit";

/** A state with the caret where `|^|` marks it (the marker is removed). */
function stateAt(marked: string): EditorState {
  const caret = marked.indexOf("^");
  const text = marked.slice(0, caret) + marked.slice(caret + 1);
  let s = createEditorState(text, "\n");
  s = s.update({ selection: EditorSelection.single(caret) }).state;
  ensureSyntaxTree(s, s.doc.length, 5000);
  return s;
}

function run(marked: string, edit: TableEdit): { text: string; caretLine: string; caretCol: number } | null {
  const s = stateAt(marked);
  const spec = editTable(s, edit);
  if (!spec) return null;
  const n = s.update(spec).state;
  const head = n.selection.main.head;
  const line = n.doc.lineAt(head);
  return { text: n.doc.toString(), caretLine: line.text, caretCol: head - line.from };
}

const T = ["| Name | Qty |", "| :--- | --: |", "| a^pple | 1 |", "| pear | 22 |"].join("\n");

describe("columnAt / cellTextStart", () => {
  it("counts unescaped pipes, the leading pipe not counted", () => {
    expect(columnAt("| a | b |", 2)).toBe(0);
    expect(columnAt("| a | b |", 6)).toBe(1);
    expect(columnAt("a | b", 0)).toBe(0);
    expect(columnAt("a | b", 4)).toBe(1);
    expect(columnAt("| a \\| b | c |", 8)).toBe(0);
  });
  it("finds the start of a cell's text", () => {
    const line = "| abc |  12 |     |";
    expect(cellTextStart(line, 0)).toBe(2);
    expect(cellTextStart(line, 1)).toBe(9);
    expect(cellTextStart(line, 2)).toBe(14);
  });
});

describe("tableAt", () => {
  it("knows the line and the column of the cursor", () => {
    const t = tableAt(stateAt(T))!;
    expect(t.line).toBe(2);
    expect(t.col).toBe(0);
    expect(t.grid.aligns).toEqual(["left", "right"]);
  });
  it("is null outside a table and for a table inside a list", () => {
    expect(tableAt(stateAt("just ^text"))).toBeNull();
    expect(tableAt(stateAt("- item\n\n  | a | b |\n  | - | - |\n  | ^1 | 2 |\n"))).toBeNull();
  });
});

describe("editTable", () => {
  it("inserts a row below and above, standardized, the cursor in the new row", () => {
    const below = run(T, "rowBelow")!;
    expect(below.text).toBe(["| Name  | Qty |", "| :---- | --: |", "| apple |   1 |", "|       |     |", "| pear  |  22 |"].join("\n"));
    expect(below.caretLine).toBe("|       |     |");
    expect(below.caretCol).toBe(2);
    const above = run(T, "rowAbove")!;
    expect(above.text.split("\n")[2]).toBe("|       |     |");
    expect(above.text.split("\n")[3]).toBe("| apple |   1 |");
  });

  it("inserts the first body row from the header or the delimiter row", () => {
    const fromHeader = run("| A^ | B |\n| - | - |\n| 1 | 2 |", "rowAbove")!;
    expect(fromHeader.text.split("\n")).toEqual(["| A   | B   |", "| --- | --- |", "|     |     |", "| 1   | 2   |"]);
    const fromDelim = run("| A | B |\n| -^ | - |\n| 1 | 2 |", "rowBelow")!;
    expect(fromDelim.text.split("\n")[2]).toBe("|     |     |");
  });

  it("deletes a body row but never the header", () => {
    expect(run(T, "deleteRow")!.text).toBe(["| Name | Qty |", "| :--- | --: |", "| pear |  22 |"].join("\n"));
    expect(run("| A^ | B |\n| - | - |\n| 1 | 2 |", "deleteRow")).toBeNull();
    // The last body row can go: a header-only table is valid GFM.
    expect(run("| A | B |\n| - | - |\n| 1^ | 2 |", "deleteRow")!.text).toBe("| A   | B   |\n| --- | --- |");
  });

  it("inserts columns left and right, without alignment", () => {
    const right = run(T, "colRight")!;
    expect(right.text.split("\n")).toEqual(["| Name  |     | Qty |", "| :---- | --- | --: |", "| apple |     |   1 |", "| pear  |     |  22 |"]);
    expect(right.caretCol).toBe(cellTextStart(right.caretLine, 1));
    const left = run(T, "colLeft")!;
    expect(left.text.split("\n")[0]).toBe("|     | Name  | Qty |");
  });

  it("deletes a column but not the last one", () => {
    expect(run(T, "deleteCol")!.text).toBe(["| Qty |", "| --: |", "|   1 |", "|  22 |"].join("\n"));
    expect(run("| A^ |\n| - |\n| 1 |", "deleteCol")).toBeNull();
  });

  it("moves a column with its alignment; nothing at the edge", () => {
    const moved = run(T, "moveColRight")!;
    expect(moved.text.split("\n")).toEqual(["| Qty | Name  |", "| --: | :---- |", "|   1 | apple |", "|  22 | pear  |"]);
    expect(moved.caretCol).toBe(cellTextStart(moved.caretLine, 1));
    expect(run(T, "moveColLeft")).toBeNull();
  });

  it("sets the alignment of the cursor's column", () => {
    expect(run(T, "alignCenter")!.text.split("\n")[1]).toBe("| :---: | --: |");
    expect(run(T, "alignRight")!.text.split("\n")[2]).toBe("| apple |   1 |");
    expect(run(T, "alignNone")!.text.split("\n")[1]).toBe("| ----- | --: |");
    expect(columnAlignAt(stateAt(T))).toBe("left");
    expect(canEditTable(stateAt(T), "alignLeft")).toBe(false);
    expect(canEditTable(stateAt(T), "alignRight")).toBe(true);
  });

  it("keeps escaped pipes, code spans and wide characters byte for byte", () => {
    const src = ["| a \\| b | `x\\|y` |", "| --- | --- |", "| 日本^ | é |"].join("\n");
    const out = run(src, "rowBelow")!.text;
    expect(out).toContain("a \\| b");
    expect(out).toContain("`x\\|y`");
    expect(out).toContain("日本");
  });

  it("is one undo step", () => {
    const view = new EditorView({ state: stateAt(T) });
    view.dispatch(editTable(view.state, "colRight")!);
    view.dispatch(editTable(view.state, "rowBelow")!);
    undo(view);
    expect(view.state.doc.toString().split("\n")[0]).toBe("| Name  |     | Qty |");
    undo(view);
    expect(view.state.doc.toString()).toBe(T.replace("^", ""));
    view.destroy();
  });

  it("does nothing outside a table", () => {
    expect(editTable(stateAt("no ^table"), "rowBelow")).toBeNull();
    expect(canEditTable(stateAt("no ^table"), "rowBelow")).toBe(false);
  });

  it("keeps the CRLF line break of the document", () => {
    const text = "| a | b |\r\n| - | - |\r\n| 1 | 2 |";
    let s = createEditorState(text, "\r\n");
    s = s.update({ selection: EditorSelection.single(text.indexOf("1")) }).state;
    ensureSyntaxTree(s, s.doc.length, 5000);
    const out = s.update(editTable(s, "rowBelow")!).state.sliceDoc();
    expect(out.split("\r\n")).toHaveLength(4);
  });
});
