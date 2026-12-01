// Runs tools/contrast.mjs inside `npm test`: the text pairs of both themes must meet WCAG AA.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { check, luminance, parseTheme, ratio, TOKENS_CSS } from "./contrast.mjs";

const css = () => readFileSync(TOKENS_CSS, "utf8");

describe("tools/contrast.mjs", () => {
  it("computes the WCAG ratio", () => {
    expect(ratio("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(ratio("#ffffff", "#ffffff")).toBeCloseTo(1, 5);
    expect(luminance("#ffffff")).toBeCloseTo(1, 5);
  });

  it("reads both theme blocks of tokens.css", () => {
    expect(parseTheme(css(), "light").bg).toBe("#ffffff");
    expect(parseTheme(css(), "dark").bg).toBe("#1b1d21");
  });

  it("every text pair of both themes meets WCAG AA (4.5:1; the accent as a UI colour 3:1)", () => {
    const failures = check(css())
      .filter((r) => !r.ok)
      .map((r) => `${r.theme}: ${r.fg} on ${r.bg} = ${r.ratio.toFixed(2)} (needs ${r.min})`);
    expect(failures).toEqual([]);
  });

  it("both themes define the same tokens", () => {
    const light = Object.keys(parseTheme(css(), "light")).sort();
    const dark = Object.keys(parseTheme(css(), "dark")).sort();
    expect(dark).toEqual(light);
  });
});
