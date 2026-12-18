import { describe, expect, it } from "vitest";
import { decideExternal, mapTopPosition } from "./external";

const base = { knownMtime: 100, edited: false, missing: false };

describe("decideExternal (FR-FILE-04 decision table)", () => {
  it("ignores a change whose modification time is the one of our own save", () => {
    expect(decideExternal({ ...base, event: "changed", diskMtime: 100 })).toBe("ignore");
    expect(decideExternal({ ...base, edited: true, event: "changed", diskMtime: 100 })).toBe("ignore");
  });
  it("wants to read the file when the time differs", () => {
    expect(decideExternal({ ...base, event: "changed", diskMtime: 200 })).toBe("read");
  });
  it("only updates the bookkeeping when the text is the same", () => {
    expect(decideExternal({ ...base, event: "changed", diskMtime: 200, sameText: true })).toBe("adopt");
    expect(decideExternal({ ...base, edited: true, event: "changed", diskMtime: 200, sameText: true })).toBe("adopt");
  });
  it("reloads silently without local edits", () => {
    expect(decideExternal({ ...base, event: "changed", diskMtime: 200, sameText: false })).toBe("reload");
  });
  it("asks with the banner when there are local edits", () => {
    expect(decideExternal({ ...base, edited: true, event: "changed", diskMtime: 200, sameText: false })).toBe("banner-changed");
  });
  it("shows the deleted banner once", () => {
    expect(decideExternal({ ...base, event: "removed" })).toBe("banner-deleted");
    expect(decideExternal({ ...base, missing: true, event: "removed" })).toBe("ignore");
  });
  it("treats a file that comes back after a deletion as a change, even with the old modification time", () => {
    expect(decideExternal({ ...base, missing: true, event: "changed", diskMtime: 100 })).toBe("read");
    expect(decideExternal({ ...base, missing: true, event: "changed", diskMtime: 300, sameText: false })).toBe("reload");
    expect(decideExternal({ ...base, missing: true, edited: true, event: "changed", diskMtime: 300, sameText: false })).toBe("banner-changed");
    expect(decideExternal({ ...base, missing: true, event: "changed", diskMtime: 300, sameText: true })).toBe("adopt");
  });
});

describe("mapTopPosition (reading position after a reload)", () => {
  const old = "# A\n\ntext a\n\n## B\n\ntext b\n\n## C\n\ntext c\n";
  const at = (t: string, s: string) => t.indexOf(s);

  it("keeps the offset when nothing above moved", () => {
    const next = old.replace("text c", "text c changed");
    expect(mapTopPosition(old, next, at(old, "## C"))).toBe(at(next, "## C"));
  });
  it("finds the same line when text was added above", () => {
    const next = "# New first\n\nintro\n\n" + old;
    expect(mapTopPosition(old, next, at(old, "## C"))).toBe(at(next, "## C"));
  });
  it("finds the same line when text was removed above", () => {
    const next = old.replace("# A\n\ntext a\n\n", "");
    expect(mapTopPosition(old, next, at(old, "## C"))).toBe(at(next, "## C"));
  });
  it("starts at a line start even from the middle of a line", () => {
    expect(mapTopPosition(old, old, at(old, "text b") + 3)).toBe(at(old, "text b"));
  });
  it("picks the identical line nearest to the old offset", () => {
    const a = "x\n\nsame\n\nmid\n\nsame\n\nend\n";
    const next = "new\n\n" + a;
    expect(mapTopPosition(a, next, a.lastIndexOf("same"))).toBe(next.lastIndexOf("same"));
  });
  it("clamps when the line is gone and the text got shorter", () => {
    const next = "# A\n";
    const p = mapTopPosition(old, next, at(old, "text c"));
    expect(p).toBeGreaterThanOrEqual(0);
    expect(p).toBeLessThanOrEqual(next.length);
    expect(p === 0 || next[p - 1] === "\n").toBe(true);
  });
  it("copes with empty texts and offsets past the end", () => {
    expect(mapTopPosition("", "abc", 5)).toBe(0);
    expect(mapTopPosition("abc", "", 2)).toBe(0);
    expect(mapTopPosition(old, old, 10_000)).toBeLessThanOrEqual(old.length);
  });
  it("handles CRLF documents", () => {
    const a = "# A\r\n\r\ntext\r\n\r\n## B\r\n";
    const next = "intro\r\n\r\n" + a;
    expect(mapTopPosition(a, next, a.indexOf("## B"))).toBe(next.indexOf("## B"));
  });
});
