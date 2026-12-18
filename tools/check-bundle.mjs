// Fails if the JavaScript that loads at startup grows beyond its budget (S10, NFR-01). "At startup" = the entry script of
// dist/index.html plus the chunks it preloads; lazily loaded chunks (Mermaid, code-language parsers, ...) are not counted.
// The budget is the size when S10 was written plus 15 %. Raise it only on purpose: change BUDGET_BYTES and say why in the step notes.
// Usage: node tools/check-bundle.mjs   (after `vite build`; also run by `npm run check:ci`)
import { readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** Static startup JavaScript at S10: 819,587 bytes (entry 460 kB + 3 shared chunks); times 1.15 is 942,525, rounded down to 940,000. */
export const BUDGET_BYTES = 940_000;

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
if (total > BUDGET_BYTES) {
  console.error(`over budget by ${total - BUDGET_BYTES} bytes: something heavy is imported at startup (Mermaid? a language parser?)`);
  process.exit(1);
}
