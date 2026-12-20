// Takes the README screenshots from the release exe: docs/sample.md in the light and dark theme.
//
//   node tools/screenshots.mjs        writes docs/images/mdtiger-light.png and mdtiger-dark.png
//
// Windows only: the page is captured through the WebView2 debugging port. Build first: npx tauri build --no-bundle.
// The window must not be covered (the layout depends on the window size), and no other MdTiger may be running.

import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { ROOT, launchApp, sleep } from "../tests/e2e/lib/app.mjs";

const out = join(ROOT, "docs", "images");
const sample = join(ROOT, "docs", "sample.md");
mkdirSync(out, { recursive: true });

for (const theme of ["light", "dark"]) {
  const app = await launchApp({ files: [sample], settings: { theme, "defaultApp.ask": false } });
  try {
    await app.waitFor(`document.documentElement.dataset.theme === '${theme}'`);
    await app.waitFor(`document.querySelectorAll('#tabs .tab').length === 1`);
    await app.waitFor(`!!document.querySelector('#rendered-pane h1, .rendered h1, [data-from] h1')`, 15000).catch(() => {});
    // Diagrams are drawn lazily: give them a moment.
    await app.waitFor(`document.querySelectorAll('svg[id^="mermaid"], .mermaid svg').length > 0`, 8000).catch(() => {});
    await sleep(800);
    console.log(await app.screenshot(join(out, `mdtiger-${theme}.png`)));
  } finally {
    await app.close();
  }
}
