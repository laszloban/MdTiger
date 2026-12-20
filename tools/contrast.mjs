// WCAG contrast check for the colour tokens in src/styles/tokens.css (S08).
//
//   node tools/contrast.mjs            prints every ratio and exits 1 on a failure
//
// `src/styles/contrast.test.ts` runs the same check inside `npm test`.

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const TOKENS_CSS = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "styles", "tokens.css");

/** Text pairs need 4.5:1 (WCAG AA); the accent against the page as a UI colour needs 3:1. */
const TEXT = 4.5;
const UI = 3;

const BACKGROUNDS = ["bg", "bg-chrome", "bg-sidebar", "bg-code"];

/** [foreground token, background tokens, minimum ratio] */
export const PAIRS = [
  ["fg", [...BACKGROUNDS, "bg-zebra", "bg-tab-active"], TEXT],
  ["caret", [...BACKGROUNDS, "bg-zebra"], UI],
  ["fg-muted", BACKGROUNDS, TEXT],
  ["fg-on-accent", ["accent"], TEXT],
  ["accent-text", ["bg", "bg-code"], TEXT],
  ["accent", ["bg", "bg-chrome"], UI],
  ["tok-link", ["bg", "bg-code"], TEXT],
  ["tok-heading", ["bg", "bg-code"], TEXT],
  ["tok-keyword", ["bg", "bg-code"], TEXT],
  ["tok-string", ["bg", "bg-code"], TEXT],
  ["tok-number", ["bg", "bg-code"], TEXT],
  ["tok-comment", ["bg", "bg-code"], TEXT],
  ["tok-meta", ["bg", "bg-code"], TEXT],
  ["tok-type", ["bg", "bg-code"], TEXT],
  ["tok-property", ["bg", "bg-code"], TEXT],
  ["tok-name", ["bg", "bg-code"], TEXT],
  ["tok-operator", ["bg", "bg-code"], TEXT],
  ["tok-math", ["bg", "bg-code"], TEXT],
  ["danger", ["bg", "bg-code"], TEXT],
  ["alert-note", ["bg"], TEXT],
  ["alert-tip", ["bg"], TEXT],
  ["alert-important", ["bg"], TEXT],
  ["alert-warning", ["bg"], TEXT],
  ["alert-caution", ["bg"], TEXT],
  ["fg", ["diagram-fill"], TEXT],
  ["accent", ["diagram-fill"], UI],
];

/** Custom properties of one theme block: { name: value }. */
export function parseTheme(css, theme) {
  const re = new RegExp(`:root\\[data-theme="${theme}"\\]\\s*\\{([^}]*)\\}`, "g");
  const out = {};
  for (const m of css.matchAll(re)) {
    for (const d of m[1].matchAll(/--([a-z0-9-]+)\s*:\s*([^;]+);/g)) out[d[1]] = d[2].trim();
  }
  return out;
}

function channel(v) {
  const c = v / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

export function luminance(hex) {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) throw new Error(`not a #rrggbb colour: ${hex}`);
  const n = parseInt(m[1], 16);
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
}

export function ratio(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** Every pair for both themes: [{ theme, fg, bg, ratio, min, ok }]. */
export function check(css = readFileSync(TOKENS_CSS, "utf8")) {
  const results = [];
  for (const theme of ["light", "dark"]) {
    const t = parseTheme(css, theme);
    for (const [fg, bgs, min] of PAIRS) {
      for (const bg of bgs) {
        if (!t[fg] || !t[bg]) {
          results.push({ theme, fg, bg, ratio: 0, min, ok: false, missing: true });
          continue;
        }
        const r = ratio(t[fg], t[bg]);
        results.push({ theme, fg, bg, ratio: r, min, ok: r >= min });
      }
    }
  }
  return results;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const results = check();
  for (const r of results) {
    console.log(`${r.ok ? "ok  " : "FAIL"} ${r.theme.padEnd(5)} ${r.fg} on ${r.bg}: ${r.missing ? "token missing" : r.ratio.toFixed(2)} (min ${r.min})`);
  }
  process.exit(results.every((r) => r.ok) ? 0 : 1);
}
