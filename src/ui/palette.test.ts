import { describe, expect, it } from "vitest";
import { paletteEntries, type PaletteEntry } from "./palette";

const e = (id: string, label: string, enabled = true): PaletteEntry => ({ id, label, shortcut: "", enabled, reason: enabled ? "" : "no" });
const all = [e("view.source", "Source view"), e("format.bold", "Bold", false), e("file.open", "Open…"), e("format.italic", "Italic", false), e("file.new", "New")];

describe("palette entries", () => {
  it("with no query: recently used first, then the rest by label", () => {
    expect(paletteEntries(all, "", ["file.new"]).map((x) => x.id)).toEqual(["file.new", "format.bold", "format.italic", "file.open", "view.source"]);
  });

  it("with no query and no history: by label", () => {
    expect(paletteEntries(all, "", []).map((x) => x.label)).toEqual(["Bold", "Italic", "New", "Open…", "Source view"]);
  });

  it("ignores recent ids that no longer exist", () => {
    expect(paletteEntries(all, "", ["gone", "file.open"])[0].id).toBe("file.open");
  });

  it("a query ranks Bold first, greyed entries stay in the list", () => {
    const r = paletteEntries(all, "bold", []);
    expect(r[0].id).toBe("format.bold");
    expect(r[0].enabled).toBe(false);
  });

  it("matches on the id too", () => {
    expect(paletteEntries(all, "format.it", []).map((x) => x.id)).toEqual(["format.italic"]);
  });
});
