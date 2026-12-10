import { describe, expect, it } from "vitest";
import { fuzzyScore, rankFuzzy } from "./fuzzy";

describe("fuzzyScore", () => {
  it("matches subsequences, case-insensitively, and rejects the rest", () => {
    expect(fuzzyScore("sav", "Save as…")).not.toBeNull();
    expect(fuzzyScore("sva", "Save as…")).not.toBeNull();
    expect(fuzzyScore("xyz", "Save")).toBeNull();
    expect(fuzzyScore("", "anything")).toBe(0);
  });

  it("ranks exact, prefix, substring, then scattered matches", () => {
    const exact = fuzzyScore("bold", "Bold")!;
    const prefix = fuzzyScore("bol", "Bold")!;
    const word = fuzzyScore("list", "Bulleted list")!;
    const scattered = fuzzyScore("bld", "Bold")!;
    expect(exact).toBeGreaterThan(prefix);
    expect(prefix).toBeGreaterThan(word);
    expect(word).toBeGreaterThan(scattered);
  });
});

describe("rankFuzzy", () => {
  const cmds = [
    { id: "format.bullet", label: "Bulleted list" },
    { id: "format.bold", label: "Bold" },
    { id: "format.rule", label: "Horizontal rule" },
    { id: "view.source", label: "Source view" },
  ];
  const texts = (c: { id: string; label: string }) => [c.label, c.id];

  it("puts Bold first for `bold`", () => {
    expect(rankFuzzy(cmds, "bold", texts)[0].id).toBe("format.bold");
  });

  it("matches on the id too", () => {
    expect(rankFuzzy(cmds, "view.so", texts)[0].id).toBe("view.source");
  });

  it("keeps the original order for an empty query", () => {
    expect(rankFuzzy(cmds, "", texts).map((c) => c.id)).toEqual(cmds.map((c) => c.id));
  });

  it("drops what does not match", () => {
    expect(rankFuzzy(cmds, "zzz", texts)).toEqual([]);
  });
});
