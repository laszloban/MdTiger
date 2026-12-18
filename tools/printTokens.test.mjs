// The print block of tokens.css (S11) must hold exactly the values of the light theme.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseTheme, TOKENS_CSS } from "./contrast.mjs";

describe("print tokens", () => {
  it("equal the light theme", () => {
    const css = readFileSync(TOKENS_CSS, "utf8");
    const light = parseTheme(css, "light");
    const m = /@media print\s*\{\s*:root\[data-theme\]\s*\{([^}]*)\}/.exec(css);
    expect(m).not.toBeNull();
    const print = {};
    for (const d of m[1].matchAll(/--([a-z0-9-]+)\s*:\s*([^;]+);/g)) print[d[1]] = d[2].trim();
    expect(print).toEqual(light);
    expect(m[1]).toContain("color-scheme: light");
  });

  it("do not leak into the dark theme read by the contrast check", () => {
    const css = readFileSync(TOKENS_CSS, "utf8");
    expect(parseTheme(css, "dark")["bg"]).toBe("#1b1d21");
  });
});
