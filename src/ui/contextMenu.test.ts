import { describe, expect, it } from "vitest";
import { contextEntries, copyableTarget, type MenuSpot } from "./contextMenu";

const labels = (spot: MenuSpot) => contextEntries(spot).map((g) => g.map((e) => e.label));

describe("context menu entries", () => {
  it("a link in the rendered view: Open link, Copy link address, then Copy and Select all of the text", () => {
    expect(labels({ link: { href: "https://example.com" }, rendered: { selection: false } })).toEqual([
      ["Open link", "Copy link address"],
      ["Select all"],
    ]);
  });

  it("a link in the editor gets the link group above the editor group", () => {
    const groups = labels({ link: { href: "a.md" }, editor: { selection: true, inTable: false } });
    expect(groups[0]).toEqual(["Open link", "Copy link address"]);
    expect(groups[1]).toEqual(["Cut", "Copy", "Copy as rich text", "Paste", "Select all"]);
  });

  it("the editor: Cut, Copy, Paste, Select all; Cut and Copy are greyed without a selection", () => {
    const g = contextEntries({ editor: { selection: false, inTable: false } });
    expect(g.map((x) => x.map((e) => e.label))).toEqual([["Cut", "Copy", "Paste", "Select all"]]);
    expect(g[0].map((e) => !!e.disabled)).toEqual([true, true, false, false]);
    // With a selection, Copy as rich text (S15) follows Copy.
    const s = contextEntries({ editor: { selection: true, inTable: false } })[0];
    expect(s.map((e) => e.label)).toEqual(["Cut", "Copy", "Copy as rich text", "Paste", "Select all"]);
    expect(s.map((e) => !!e.disabled)).toEqual([false, false, false, false, false]);
    expect(s[2].command).toBe("edit.copyRich");
  });

  it("the editor inside a table also offers the row and column edits and Standardize table, as commands", () => {
    const g = contextEntries({ editor: { selection: false, inTable: true } });
    expect(g).toHaveLength(2);
    expect(g[1].map((e) => e.command)).toEqual(["table.rowBelow", "table.colRight", "table.deleteRow", "table.deleteCol", "table.standardize"]);
    expect(g[1][4]).toEqual({ id: "standardize-table", label: "Standardize table", command: "table.standardize" });
  });

  it("rendered text: Select all, and Copy only with a selection", () => {
    expect(labels({ rendered: { selection: false } })).toEqual([["Select all"]]);
    expect(labels({ rendered: { selection: true } })).toEqual([["Copy", "Select all"]]);
  });

  it("a code block in the rendered view adds Copy code", () => {
    expect(labels({ codeBlock: true, rendered: { selection: false } })).toEqual([["Copy code"], ["Select all"]]);
  });

  it("an image adds Copy image address and Open image", () => {
    expect(labels({ image: { src: "a.png" }, rendered: { selection: false } })).toEqual([["Copy image address", "Open image"], ["Select all"]]);
  });

  it("an image that is also a link has both groups, link first", () => {
    const g = labels({ link: { href: "https://x" }, image: { src: "a.png" }, rendered: { selection: false } });
    expect(g.slice(0, 2)).toEqual([["Open link", "Copy link address"], ["Copy image address", "Open image"]]);
  });

  it("a text field gets the edit entries", () => {
    expect(labels({ field: { selection: true } })).toEqual([["Cut", "Copy", "Paste", "Select all"]]);
  });

  it("nothing at a spot that offers nothing", () => {
    expect(contextEntries({})).toEqual([]);
  });
});

describe("copyable link target", () => {
  it("a web address is copied as written", () => {
    expect(copyableTarget(" https://example.com/a?b=1 ", "C:\\docs\\a.md")).toBe("https://example.com/a?b=1");
  });

  it("a relative file becomes the absolute path", () => {
    expect(copyableTarget("img\\pic.png", "C:\\docs\\a.md")).toBe("C:\\docs\\img\\pic.png");
    expect(copyableTarget("../b.md#intro", "C:\\docs\\sub\\a.md")).toBe("C:\\docs\\b.md");
  });

  it("an anchor is copied as written", () => {
    expect(copyableTarget("#intro", "C:\\docs\\a.md")).toBe("#intro");
  });
});
