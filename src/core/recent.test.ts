import { describe, expect, it } from "vitest";
import { addRecent, cleanRecent, removeRecent } from "./recent";

describe("recent files", () => {
  it("puts the newest first", () => {
    expect(addRecent(["C:\\a.md", "C:\\b.md"], "C:\\c.md", 10)).toEqual(["C:\\c.md", "C:\\a.md", "C:\\b.md"]);
  });

  it("moves a file that is already there to the front, ignoring case and separators", () => {
    expect(addRecent(["C:\\a.md", "C:\\b.md"], "c:/B.md", 10)).toEqual(["c:/B.md", "C:\\a.md"]);
  });

  it("cuts the list to the maximum", () => {
    expect(addRecent(["1", "2", "3"], "4", 3)).toEqual(["4", "1", "2"]);
    expect(addRecent(["1", "2", "3"], "4", 0)).toEqual([]);
  });

  it("removes a path (case-insensitive)", () => {
    expect(removeRecent(["C:\\a.md", "C:\\b.md"], "c:\\A.MD")).toEqual(["C:\\b.md"]);
  });

  it("cleans what was stored", () => {
    expect(cleanRecent(["C:\\a.md", 5, "", "c:\\A.md", "C:\\b.md"], 10)).toEqual(["C:\\a.md", "C:\\b.md"]);
    expect(cleanRecent("nope", 10)).toEqual([]);
    expect(cleanRecent(["1", "2", "3"], 2)).toEqual(["1", "2"]);
  });
});
