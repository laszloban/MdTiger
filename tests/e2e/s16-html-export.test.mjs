// S16 end-to-end suite: Export to HTML (FR-EXPORT-02), line numbers in code blocks (FR-CODE-06) and the copy button for
// inline code (FR-CODE-07), against the real release exe (Windows, WebView2 over CDP, like every e2e suite).
//
// In test mode the Save dialog is replaced by `testHooks.nextHtmlPath`; the real dialog, Open and Show in folder are a
// manual check on the release exe.

import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { fixture, getRunDir, launchApp, sleep } from "./lib/app.mjs";

const apps = [];
// One app at a time (single instance): starting a test's app ends the previous one.
const start = async (opts) => {
  for (const old of apps) await old.close();
  const a = await launchApp(opts);
  apps.push(a);
  await a.waitFor(`document.visibilityState === 'visible'`);
  await a.waitFor(`window.__mdtiger && window.__mdtiger.docs.length === ${opts?.files?.length ?? 0}`);
  await a.focusWindow();
  return a;
};

const ws = `window.__mdtiger.workspace`;
const status = (app) => app.eval(`document.getElementById('status').textContent`);
const outDir = () => {
  const d = join(getRunDir(), "s16", "out");
  mkdirSync(d, { recursive: true });
  return d;
};

/** Runs Export to HTML into `file` through the test hook and waits for the status hint; returns the file's text. */
async function exportHtml(app, file) {
  rmSync(file, { force: true });
  await app.eval(`window.__mdtiger.layout.setStatus('')`);
  await app.eval(`window.__mdtiger.testHooks.nextHtmlPath = ${JSON.stringify(file)}`);
  await app.eval(`window.__mdtiger.commands.run('file.exportHtml')`);
  await app.waitFor(`/^(Exported to|Cannot export)/.test(document.getElementById('status').textContent)`, 60000);
  return readFileSync(file, "utf8");
}

/** The center of the first element matching `sel`, scrolled into view. */
const centerOf = (app, sel) =>
  app.eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);

describe("S16 HTML export and code extras", () => {
  after(async () => {
    for (const a of apps) await a.close();
  });

  it("1. exports a self-contained file: images as data URIs, highlighted code, styles, no scripts", async () => {
    fixture("images/tiger.svg");
    fixture("images/dot.png");
    const path = fixture("rich.md");
    const app = await start({ files: [path], settings: { theme: "light" } });
    await app.waitFor(`${ws}.active && ${ws}.active.text.length > 0`);
    const file = join(outDir(), "rich.html");
    const html = await exportHtml(app, file);
    assert.match(await status(app), /^Exported to rich\.html/);
    assert.ok(html.startsWith("<!DOCTYPE html>"));
    assert.doesNotMatch(html, /<script/i, "no script element");
    assert.doesNotMatch(html, /\son[a-z]+=/i, "no event handler attributes");
    assert.match(html, /http-equiv="Content-Security-Policy" content="default-src 'none'/);
    assert.match(html, /src="data:image\/svg\+xml;base64,/);
    assert.match(html, /src="data:image\/png;base64,/);
    assert.doesNotMatch(html, /asset\.localhost|asset:\/\//, "no app-only URLs");
    assert.match(html, /class="tok-keyword"/, "code is highlighted");
    assert.match(html, /:root\[data-theme="light"\]/, "the colour tokens are in the file");
    assert.match(html, /<html[^>]+data-theme="light"/);
    assert.doesNotMatch(html, /data-from=|<button/i, "no source offsets or buttons");
    assert.match(html, /<title>Rich content<\/title>/);
  });

  it("2. math and Mermaid are the SVG the view made; the MathJax and Mermaid code is not in the file", async () => {
    const path = fixture("math.md");
    const app = await start({ files: [path] });
    await app.waitFor(`${ws}.active && ${ws}.active.text.length > 0`);
    // A diagram at the end, so the export has to render it although it is far below the viewport.
    await app.eval(`(() => { const v = ${ws}.active.view; v.dispatch({ changes: { from: v.state.doc.length, insert: '\\n\\n\`\`\`mermaid\\nflowchart LR\\n  A --> B\\n\`\`\`\\n' } }); return true; })()`);
    const html = await exportHtml(app, join(outDir(), "math.html"));
    assert.match(await status(app), /^Exported to math\.html/);
    assert.ok((html.match(/class="math-(inline|display)[^"]*"/g) ?? []).length > 3, "formulas are in the file");
    assert.match(html, /class="math-inline[^"]*"[^>]*>[\s\S]{0,400}?<svg/, "inline math is an SVG");
    assert.match(html, /class="mermaid-svg"><svg/);
    assert.doesNotMatch(html, /MathJax\s*=|mermaid\.initialize/i);
    assert.doesNotMatch(html, /<script/i);
  });

  it("3. the dark theme goes into the file; the window keeps its theme", async () => {
    const path = fixture("rich.md");
    const app = await start({ files: [path], settings: { theme: "dark" } });
    await app.waitFor(`${ws}.active && ${ws}.active.text.length > 0`);
    const html = await exportHtml(app, join(outDir(), "dark.html"));
    assert.match(html, /<html[^>]+data-theme="dark"/);
    assert.match(html, /:root\[data-theme="dark"\]/);
    assert.equal(await app.eval(`document.documentElement.dataset.theme`), "dark");
  });

  it("4. line numbers: off by default, shown by the setting, never copied", async () => {
    const path = fixture("rich.md");
    const app = await start({ files: [path] });
    await app.waitFor(`document.querySelector('.code-block pre[data-n]')`);
    const gutter = `getComputedStyle(document.querySelector('.code-block pre'), '::before')`;
    assert.equal(await app.eval(`${gutter}.content`), "none", "off by default");
    await app.eval(`window.__mdtiger.settings.set('code.lineNumbers', true)`);
    await app.waitFor(`document.documentElement.classList.contains('code-lineNumbers')`);
    assert.notEqual(await app.eval(`${gutter}.content`), "none", "numbers shown");
    assert.equal(await app.eval(`document.querySelector('.code-block pre').dataset.n`), "1\n2\n3\n4");
    // The copy button copies the code only.
    const btn = await centerOf(app, ".code-block .copy-btn");
    await app.moveTo(btn.x, btn.y);
    await app.click(".code-block .copy-btn");
    await sleep(300);
    assert.equal(app.clipboard().text, "function demo() {\n    const answer = 42;\n    return answer;\n}");
    // Wrapping hides them (they would not line up).
    await app.eval(`window.__mdtiger.settings.set('code.wrap', true)`);
    await app.waitFor(`${gutter}.content === 'none'`);
  });

  it("5. hovering inline code shows a copy button that copies the span's text", async () => {
    const path = fixture("rich.md");
    const app = await start({ files: [path] });
    await app.eval(`(() => { const v = ${ws}.active.view; v.dispatch({ changes: { from: 0, insert: 'Run \`npm ci --prefer-offline\` first.\\n\\n' } }); return true; })()`);
    await app.waitFor(`document.querySelector('.rendered-doc p code')`);
    const c = await centerOf(app, ".rendered-doc p code");
    await app.moveTo(c.x, c.y);
    await app.waitFor(`document.querySelector('.inline-copy') && !document.querySelector('.inline-copy').hidden`, 5000);
    const r = await app.eval(`(() => { const b = document.querySelector('.inline-copy').getBoundingClientRect(); const s = document.querySelector('.rendered-doc p code').getBoundingClientRect(); return { above: b.bottom <= s.top + 1, x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
    assert.ok(r.above, "the button does not cover the span");
    await app.clickAt(r.x, r.y);
    await app.waitFor(`document.querySelector('.inline-copy').textContent === 'Copied'`, 3000);
    assert.equal(app.clipboard().text, "npm ci --prefer-offline");
    // Code-block code gets no inline button.
    const b = await centerOf(app, ".code-block pre code");
    await app.moveTo(b.x, b.y);
    await sleep(400);
    assert.equal(await app.eval(`document.querySelector('.inline-copy').hidden`), true);
  });
});
