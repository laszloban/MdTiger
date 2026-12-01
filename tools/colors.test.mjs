// No hard-coded colours outside tokens.css and the render style files (S08 test 9).
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SRC = join(dirname(fileURLToPath(import.meta.url)), "..", "src");

function files(dir) {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : [p];
  });
}

const sources = files(SRC).filter((p) => /\.(css|ts)$/.test(p) && !/\.test\.ts$/.test(p));
const rel = (p) => relative(SRC, p).split("\\").join("/");
const allowed = (p) => rel(p) === "styles/tokens.css" || rel(p).startsWith("styles/render/");

/** A colour value: #rgb[a] / #rrggbb[aa] in a declaration, or an rgb(), rgba(), hsl(), hsla() call. */
const HEX = /:[^;{}]*#[0-9a-fA-F]{3,8}\b/;
const FUNC = /\b(rgba?|hsla?)\(/;

describe("colours", () => {
  it("sees the sources", () => {
    const names = sources.map(rel);
    for (const n of ["styles/base.css", "styles/tokens.css", "main.ts", "styles/render/github.css"]) expect(names).toContain(n);
  });

  it("are defined only in tokens.css and the render styles", () => {
    const offenders = [];
    for (const p of sources) {
      if (allowed(p)) continue;
      readFileSync(p, "utf8")
        .split("\n")
        .forEach((line, i) => {
          if (HEX.test(line) || FUNC.test(line)) offenders.push(`${rel(p)}:${i + 1}: ${line.trim()}`);
        });
    }
    expect(offenders).toEqual([]);
  });
});
