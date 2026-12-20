// Fails if the JavaScript that loads at startup grows beyond its budget (S10, NFR-01). "At startup" = the entry script of
// dist/index.html plus the chunks it preloads; lazily loaded chunks (Mermaid, code-language parsers, ...) are not counted.
// The budget is the size when S10 was written plus 15 %. Raise it only on purpose: change BUDGET_BYTES and say why in the step notes.
// Usage: node tools/check-bundle.mjs   (after `vite build`; also run by `npm run check:ci`)
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** Static startup JavaScript at S10: 819,587 bytes (entry 460 kB + 3 shared chunks); times 1.15 is 942,525, rounded down to 940,000. */
export const BUDGET_BYTES = 940_000;

/** Phase 2: the entry chunk (index-*.js) after S13 (TeX math) was 485,127 bytes. Each later phase-2 step (S14, S15, S16,
 *  S17) may add at most 5 kB to it and loads everything else lazily; the four together get 20 kB. A step that needs more
 *  raises the baseline here on purpose and says why in its step notes. (S13 itself had 5 kB over S12's 480,629.) */
export const ENTRY_BASELINE_BYTES = 485_127;
export const ENTRY_GROWTH_BYTES = 20_000;

/** S13: the lazily loaded MathJax chunk (TeX input, SVG output, base font: 1.40 MB at S13). The glyph ranges outside the base
 *  font are separate chunks that load on demand and are not counted. */
export const MATHJAX_BYTES = 1_600_000;

const dist = join(dirname(fileURLToPath(import.meta.url)), "..", "dist");
const html = readFileSync(join(dist, "index.html"), "utf8");
const files = new Set();
for (const m of html.matchAll(/(?:src|href)="\.\/(assets\/[^"]+\.js)"/g)) files.add(m[1]);
let total = 0;
for (const f of files) {
  const size = statSync(join(dist, f)).size;
  total += size;
  console.log(`  ${String(size).padStart(8)}  ${f}`);
}
console.log(`startup JavaScript: ${total} bytes in ${files.size} file(s), budget ${BUDGET_BYTES}`);
if (files.size === 0) {
  console.error("no scripts found in dist/index.html: run the build first");
  process.exit(1);
}
let failed = false;
if (total > BUDGET_BYTES) {
  console.error(`over budget by ${total - BUDGET_BYTES} bytes: something heavy is imported at startup (Mermaid? a language parser? MathJax?)`);
  failed = true;
}
const entry = /<script[^>]*\bsrc="\.\/(assets\/[^"]+\.js)"/.exec(html)?.[1];
if (entry) {
  const size = statSync(join(dist, entry)).size;
  const limit = ENTRY_BASELINE_BYTES + ENTRY_GROWTH_BYTES;
  console.log(`entry chunk: ${size} bytes (${size - ENTRY_BASELINE_BYTES >= 0 ? "+" : ""}${size - ENTRY_BASELINE_BYTES} since S13), limit ${limit}`);
  if (size > limit) {
    console.error(`the entry chunk grew by more than ${ENTRY_GROWTH_BYTES} bytes: load the new code lazily, or raise ENTRY_BASELINE_BYTES on purpose`);
    failed = true;
  }
}
const mathjax = readdirSync(join(dist, "assets")).filter((f) => /^mathjax-[\w-]+\.js$/.test(f));
if (mathjax.length !== 1) {
  console.error(`expected one lazily loaded mathjax-*.js chunk, found ${mathjax.length}`);
  failed = true;
}
for (const f of mathjax) {
  const size = statSync(join(dist, "assets", f)).size;
  console.log(`MathJax chunk: ${size} bytes, limit ${MATHJAX_BYTES}${files.has(`assets/${f}`) ? " (loaded at startup!)" : ""}`);
  if (size > MATHJAX_BYTES || files.has(`assets/${f}`)) failed = true;
}
if (failed) process.exit(1);
