// S14 end-to-end suite: GitHub alerts, Mermaid colours from the tokens, the zoom view, SVG and PNG export, and the
// outline's plain heading text, against the real release exe.
//
// In test mode the Save dialog of the export is replaced by `testHooks.nextExportPath`; the real dialog is a manual
// check on the release exe.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import { getRunDir, launchApp, sleep } from "./lib/app.mjs";

const apps = [];
const start = async (opts = {}) => {
  for (const old of apps) await old.close();
  const a = await launchApp(opts);
  apps.push(a);
  await a.waitFor(`document.visibilityState === 'visible'`);
  await a.waitFor(`!!(window.__mdtiger && window.__mdtiger.workspace)`);
  await a.waitFor(`window.__mdtiger.docs.length === ${opts.files?.length ?? 0}`);
  await a.focusWindow();
  return a;
};
after(async () => {
  for (const a of apps) await a.close();
});

let counter = 0;
function tempDoc(text, name = `doc${++counter}.md`) {
  const p = join(getRunDir(), "s14", name);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, text);
  return p;
}

const DOC = `#pane-rendered .rendered-doc`;
const waitRendered = (app) => app.waitFor(`!!document.querySelector('${DOC} > *')`, 15000);
const waitDiagram = async (app) => {
  await app.eval(`document.querySelector('${DOC} .mermaid-block').scrollIntoView()`);
  await app.waitFor(`document.querySelector('${DOC} .mermaid-block').dataset.state === 'done'`, 20000);
};

const ALERTS = ["NOTE", "TIP", "IMPORTANT", "WARNING", "CAUTION"];
const ALERT_DOC = `${ALERTS.map((t) => `> [!${t}]\n> Body of ${t.toLowerCase()}.\n`).join("\n")}\n> [!DANGER]\n> Not an alert.\n`;
const MERMAID_DOC = "# Diagrams\n\n```mermaid\nflowchart LR\n    A[Start] --> B{Big?}\n    B -->|Yes| C[Zoom]\n    B -->|No| D[Read]\n```\n";

describe("S14 rendering extras", () => {
  it("1. the five alerts render with their titles; another type stays a quote", async () => {
    const app = await start({ files: [tempDoc(ALERT_DOC)], settings: { theme: "light" } });
    await waitRendered(app);
    const r = await app.eval(`(() => {
      const alerts = [...document.querySelectorAll('${DOC} > .markdown-alert')];
      return {
        titles: alerts.map((a) => a.querySelector('.markdown-alert-title').textContent),
        types: alerts.map((a) => [...a.classList].find((c) => c.startsWith('markdown-alert-'))),
        icons: alerts.filter((a) => a.querySelector('.markdown-alert-title .markdown-alert-icon')).length,
        colours: new Set(alerts.map((a) => getComputedStyle(a).borderLeftColor)).size,
        quotes: document.querySelectorAll('${DOC} > blockquote').length,
        quoteText: document.querySelector('${DOC} > blockquote').textContent,
      };
    })()`);
    assert.deepEqual(r.titles, ["Note", "Tip", "Important", "Warning", "Caution"]);
    assert.deepEqual(r.types, ALERTS.map((t) => `markdown-alert-${t.toLowerCase()}`));
    assert.equal(r.icons, 5);
    assert.equal(r.colours, 5, "each alert has its own colour");
    assert.equal(r.quotes, 1);
    assert.match(r.quoteText, /\[!DANGER\]/);
  });

  it("2. diagram nodes take the accent colour, in light and dark", async () => {
    const app = await start({ files: [tempDoc(MERMAID_DOC)], settings: { theme: "light" } });
    await waitRendered(app);
    await waitDiagram(app);
    const colours = `(() => {
      const n = document.querySelector('${DOC} .mermaid-svg svg .node rect, ${DOC} .mermaid-svg svg .node polygon');
      const probe = document.createElement('div'); probe.style.color = 'var(--accent)'; document.body.append(probe);
      const accent = getComputedStyle(probe).color; probe.remove();
      return n ? { stroke: getComputedStyle(n).stroke, accent } : null;
    })()`;
    const light = await app.eval(colours);
    assert.ok(light, "a node shape");
    assert.equal(light.stroke, light.accent, "node border is the accent (light)");
    await app.eval(`window.__mdtiger.commands.run('theme.dark')`);
    await app.waitFor(`document.documentElement.dataset.theme === 'dark'`);
    await app.waitFor(`(() => { const c = ${colours}; return c && c.stroke === c.accent && c.stroke !== ${JSON.stringify(light.stroke)}; })()`, 20000);
  });

  it("3. Zoom opens the zoom view; zoom in changes the level; Esc closes it", async () => {
    const app = await start({ files: [tempDoc(MERMAID_DOC)], settings: { theme: "light" } });
    await waitRendered(app);
    await waitDiagram(app);
    await app.eval(`document.querySelector('${DOC} .mermaid-zoom').click()`);
    await app.waitFor(`!!document.getElementById('diagram-viewer')`);
    assert.equal(await app.eval(`!!document.querySelector('#diagram-viewer .dv-canvas svg')`), true);
    const level = () => app.eval(`parseInt(document.getElementById('dv-level').textContent, 10)`);
    const before = await level();
    await app.eval(`document.getElementById('dv-zoom-in').click()`);
    const after1 = await level();
    assert.ok(after1 > before, `zoomed in (${before}% -> ${after1}%)`);
    await app.key("Escape");
    await app.waitFor(`!document.getElementById('diagram-viewer')`);
  });

  it("4. SVG and PNG export write valid files", async () => {
    const app = await start({ files: [tempDoc(MERMAID_DOC, "export.md")], settings: { theme: "light" } });
    await waitRendered(app);
    await waitDiagram(app);
    const svgPath = join(getRunDir(), "s14", "out-diagram.svg");
    const pngPath = join(getRunDir(), "s14", "out-diagram.png");
    await app.eval(`window.__mdtiger.testHooks.nextExportPath = ${JSON.stringify(svgPath)}`);
    const openView = async () => {
      await app.eval(`document.querySelector('${DOC} .mermaid-zoom').click()`);
      await app.waitFor(`!!document.getElementById('dv-export-svg')`);
    };
    await openView();
    await app.eval(`document.getElementById('dv-export-svg').click()`);
    for (let i = 0; i < 100 && !existsSync(svgPath); i++) await sleep(100);
    const svg = readFileSync(svgPath, "utf8");
    assert.match(svg, /^<\?xml[^>]*>\s*<svg[^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
    assert.match(svg, /<text/, "labels are SVG text");
    assert.doesNotMatch(svg, /foreignObject/);
    await app.eval(`window.__mdtiger.testHooks.nextExportPath = ${JSON.stringify(pngPath)}`);
    await app.eval(`document.getElementById('dv-export-png').click()`);
    for (let i = 0; i < 100 && !existsSync(pngPath); i++) await sleep(100);
    const png = readFileSync(pngPath);
    assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    assert.ok(png.readUInt32BE(16) > 100, "PNG width");
    await app.waitFor(`document.getElementById('status').textContent.includes('Saved out-diagram.png')`);
  });

  it("5. the outline shows headings as plain text", async () => {
    const app = await start({ files: [tempDoc("# A **bold** `code` [link](http://x.y) &amp; more\n\n## Second _one_\n")], settings: { theme: "light" } });
    await waitRendered(app);
    await app.waitFor(`document.querySelectorAll('#outline-tree .ol-row').length === 2`);
    const labels = await app.eval(`[...document.querySelectorAll('#outline-tree .ol-label')].map((l) => l.textContent)`);
    assert.deepEqual(labels, ["A bold code link & more", "Second one"]);
  });
});
