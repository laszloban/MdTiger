// S06 end-to-end suite: the outline sidebar and heading folding, against the real release exe.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, describe, it } from "node:test";
import { fixture, getRunDir, launchApp, sleep } from "./lib/app.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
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
function tmpDoc(name, text) {
  const p = join(getRunDir(), "files", name);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, text);
  return p;
}

const view = `window.__mdtiger.workspace.active.view`;
const rendered = `window.__mdtiger.workspace.active.rendered`;
const pane = `document.querySelector('#pane-rendered .rendered-pane')`;
const outline = `window.__mdtiger.outline`;

const SHOWCASE = [
  "MdTiger spike showcase",
  "1. Code blocks (S2)",
  "2. Task lists (S5)",
  "3. Mermaid (S4)",
  "4. Tables",
  "4.1 Escaped pipes",
  "5. Links and images",
  "6. Other blocks",
  "6.1 Deeper heading",
  "6.1.1 Even deeper",
  "Level five",
  "Level six",
  "7. Setext heading below",
  "Setext level 2",
];

const rowTexts = (app) => app.eval(`${outline}.rowTexts()`);
/** The rows in the DOM: text, folded state, current. */
const domRows = (app) =>
  app.eval(`[...document.querySelectorAll('#outline-tree .ol-row')].map((r) => ({
    text: r.querySelector('.ol-label').textContent,
    index: +r.dataset.index,
    expanded: r.getAttribute('aria-expanded'),
    current: r.classList.contains('current'),
    dim: r.classList.contains('dim'),
  }))`);
const rowSelector = (text) => `#outline-tree .ol-row[title=${JSON.stringify(text)}]`;
const clickRow = (app, text) => app.click(rowSelector(text));
const clickChevron = (app, text) => app.click(`${rowSelector(text)} .ol-chev`);
const setMode = async (app, key, mode) => {
  await app.key(key);
  await app.waitFor(`document.getElementById('workarea').dataset.mode === ${JSON.stringify(mode)}`);
  await sleep(300);
};
/** Distance of a rendered heading's top from the top of the rendered pane. */
const renderedHeadingTop = (app, text) =>
  app.eval(`(() => {
    const h = [...document.querySelectorAll('#pane-rendered .rendered-doc > h1, #pane-rendered .rendered-doc > h2, #pane-rendered .rendered-doc > h3, #pane-rendered .rendered-doc > h4, #pane-rendered .rendered-doc > h5, #pane-rendered .rendered-doc > h6')].find((e) => e.textContent === ${JSON.stringify(text)});
    return Math.round(h.getBoundingClientRect().top - ${pane}.getBoundingClientRect().top);
  })()`);
/** Distance of a source line's top from the top of the editor. */
const sourceLineTop = (app, needle) =>
  app.eval(`(() => {
    const v = ${view};
    const at = v.state.doc.toString().indexOf(${JSON.stringify(needle)});
    return Math.round(v.lineBlockAt(at).top - v.scrollDOM.scrollTop);
  })()`);

function sectionsDoc(count, extra = "") {
  const parts = ["# Big manual\n"];
  for (let i = 1; i <= count; i++) parts.push(`## Section ${i}\n\nParagraph of section ${i}. ${"Lorem ipsum dolor sit amet. ".repeat(12)}\n\n### Part ${i}.1\n\nMore text in part ${i}.1.\n`);
  return parts.join("\n") + extra;
}

describe("S06 outline sidebar and heading folding", () => {
  after(async () => {
    for (const a of apps) await a.close();
  });

  it("1. the rows are the headings of showcase.md exactly as written, no numbers added", async () => {
    const app = await start({ files: [fixture("showcase.md")] });
    await app.waitFor(`document.querySelectorAll('#outline-tree .ol-row').length > 0`);
    assert.deepEqual(await rowTexts(app), SHOWCASE);
    const dom = await domRows(app);
    assert.deepEqual(
      dom.map((r) => r.text),
      SHOWCASE,
    );
    // Hierarchy: "4.1" is a child of "4. Tables" (indentation), not at the same depth.
    const pad = await app.eval(`Object.fromEntries([...document.querySelectorAll('#outline-tree .ol-row')].map((r) => [r.querySelector('.ol-label').textContent, parseInt(r.style.paddingLeft)]))`);
    assert.ok(pad["4.1 Escaped pipes"] > pad["4. Tables"]);
    assert.ok(pad["4. Tables"] > pad["MdTiger spike showcase"]);
    assert.equal(await app.eval(`document.getElementById('outline-empty').hidden`), true);
  });

  it("2. folding a node hides its children; Collapse all, Expand all and Expand to level work", async () => {
    const app = await start({ files: [fixture("showcase.md")] });
    await app.waitFor(`document.querySelectorAll('#outline-tree .ol-row').length > 0`);
    await clickChevron(app, "6. Other blocks");
    await app.waitFor(`${outline}.rowTexts().length === ${SHOWCASE.length - 4}`);
    assert.deepEqual(
      await rowTexts(app),
      SHOWCASE.filter((t) => !["6.1 Deeper heading", "6.1.1 Even deeper", "Level five", "Level six"].includes(t)),
    );
    const dom = await domRows(app);
    assert.equal(dom.find((r) => r.text === "6. Other blocks").expanded, "false");
    await clickChevron(app, "6. Other blocks");
    await app.waitFor(`${outline}.rowTexts().length === ${SHOWCASE.length}`);

    await app.click("#outline-collapse");
    await app.waitFor(`${outline}.rowTexts().length === 1`);
    assert.deepEqual(await rowTexts(app), ["MdTiger spike showcase"]);
    await app.click("#outline-expand");
    await app.waitFor(`${outline}.rowTexts().length === ${SHOWCASE.length}`);

    await app.eval(`(() => { const s = document.getElementById('outline-level'); s.value = '2'; s.dispatchEvent(new Event('change')); })()`);
    await app.waitFor(`${outline}.rowTexts().length === 9`);
    assert.deepEqual(await rowTexts(app), [
      "MdTiger spike showcase",
      "1. Code blocks (S2)",
      "2. Task lists (S5)",
      "3. Mermaid (S4)",
      "4. Tables",
      "5. Links and images",
      "6. Other blocks",
      "7. Setext heading below",
      "Setext level 2",
    ]);
    assert.equal(await app.eval(`document.getElementById('outline-level').value`), "", "the dropdown goes back to its label");
    await app.eval(`(() => { const s = document.getElementById('outline-level'); s.value = '1'; s.dispatchEvent(new Event('change')); })()`);
    await app.waitFor(`${outline}.rowTexts().length === 1`);
    await app.click("#outline-expand");
  });

  it("3. a click jumps to the heading in Rendered, Source and Split and highlights it", async () => {
    const app = await start({ files: [fixture("showcase.md")] });
    await app.waitFor(`document.querySelectorAll('#outline-tree .ol-row').length > 0`);

    // Rendered; the last heading too (the document has room below its end).
    await setMode(app, "Ctrl+1", "rendered");
    await clickRow(app, "4. Tables");
    await sleep(300);
    let top = await renderedHeadingTop(app, "4. Tables");
    assert.ok(top >= 0 && top <= 24, `heading at the top of the rendered view (${top} px)`);
    assert.equal(await app.eval(`document.querySelectorAll('#pane-rendered .flash').length`), 1, "the heading is highlighted");
    assert.equal(await app.eval(`document.querySelector('#pane-rendered .flash').textContent`), "4. Tables");
    // The room under the document is one pane height: even the last heading reaches the top.
    await clickRow(app, "Setext level 2");
    await sleep(300);
    top = await renderedHeadingTop(app, "Setext level 2");
    assert.ok(top >= -4 && top <= 40, `the last heading reaches the top of the rendered view (${top} px)`);

    // Source
    await setMode(app, "Ctrl+2", "source");
    await clickRow(app, "3. Mermaid (S4)");
    await sleep(500);
    let line = await sourceLineTop(app, "## 3. Mermaid (S4)");
    assert.ok(line >= 0 && line <= 24, `heading line at the top of the editor (${line} px)`);
    assert.equal(await app.eval(`document.querySelectorAll('.cm-flash-line').length`), 1);
    await clickRow(app, "Setext level 2");
    await sleep(500);
    line = await sourceLineTop(app, "Setext level 2");
    assert.ok(line >= 0 && line <= 24, `the last heading line reaches the top of the editor (${line} px)`);

    // Split: both sides move
    await setMode(app, "Ctrl+3", "split");
    await clickRow(app, "5. Links and images");
    await sleep(900);
    line = await sourceLineTop(app, "## 5. Links and images");
    top = await renderedHeadingTop(app, "5. Links and images");
    assert.ok(line >= 0 && line <= 24, `source side (${line} px)`);
    assert.ok(top >= -4 && top <= 40, `rendered side (${top} px)`);
    assert.ok((await app.eval(`document.querySelectorAll('.cm-flash-line').length`)) === 1 && (await app.eval(`document.querySelectorAll('#pane-rendered .flash').length`)) === 1);
    // The narrower rendered pane of Split: the last heading reaches the top there too.
    await clickRow(app, "Setext level 2");
    await sleep(900);
    top = await renderedHeadingTop(app, "Setext level 2");
    assert.ok(top >= -4 && top <= 40, `the last heading reaches the top of the rendered side of Split (${top} px)`);
    // The highlight goes away by itself.
    await sleep(1700);
    assert.equal(await app.eval(`document.querySelectorAll('.cm-flash-line, #pane-rendered .flash').length`), 0);
  });

  it("4. scrolling the document moves the highlighted row, and keeps it in view", async () => {
    const file = tmpDoc("many.md", sectionsDoc(150));
    const app = await start({ files: [file] });
    await app.waitFor(`${outline}.rowTexts().length === 301`);
    await setMode(app, "Ctrl+1", "rendered");
    const treeRect = `document.getElementById('outline-tree').getBoundingClientRect()`;
    const rowInView = `(() => { const r = document.querySelector('#outline-tree .ol-row.current'); if (!r) return null; const b = r.getBoundingClientRect(), t = ${treeRect}; return { text: r.title, inside: b.top >= t.top - 1 && b.bottom <= t.bottom + 1 }; })()`;
    for (const n of [3, 60, 140, 20]) {
      await app.eval(`(() => { const h = [...document.querySelectorAll('#pane-rendered .rendered-doc > h2')].find((e) => e.textContent === 'Section ${n}'); ${pane}.scrollTop += h.getBoundingClientRect().top - ${pane}.getBoundingClientRect().top + 6; })()`);
      await app.waitFor(`(() => { const r = ${rowInView}; return r && r.text === 'Section ${n}' && r.inside; })()`, 5000);
    }
    // The same in Source mode.
    await setMode(app, "Ctrl+2", "source");
    await app.eval(`(() => { const v = ${view}; const i = v.state.doc.toString().indexOf('## Section 100'); v.scrollDOM.scrollTop = v.lineBlockAt(i).top + 4; })()`);
    await app.waitFor(`(() => { const r = ${rowInView}; return r && r.text === 'Section 100' && r.inside; })()`, 5000);
    // The row of a heading inside a folded node is shown by its visible ancestor.
    await app.eval(`(() => { const v = ${view}; const i = v.state.doc.toString().indexOf('### Part 100.1'); v.scrollDOM.scrollTop = v.lineBlockAt(i).top + 4; })()`);
    await app.waitFor(`(() => { const r = ${rowInView}; return r && r.text === 'Part 100.1'; })()`, 5000);
    await clickChevron(app, "Section 100");
    await app.waitFor(`(() => { const r = ${rowInView}; return r && r.text === 'Section 100'; })()`, 5000);
  });

  it("4b. the highlighted row follows the cursor when it moves, and the scroll when that moves last", async () => {
    const file = tmpDoc("many-cursor.md", sectionsDoc(150));
    const app = await start({ files: [file] });
    await app.waitFor(`${outline}.rowTexts().length === 301`);
    await setMode(app, "Ctrl+2", "source");
    const currentTitle = `(document.querySelector('#outline-tree .ol-row.current') || {}).title`;
    // The cursor goes to a section far below the visible lines (no scrolling): that section is highlighted.
    await app.eval(`(() => { const v = ${view}; const i = v.state.doc.toString().indexOf('More text in part 70.1'); v.dispatch({ selection: { anchor: i } }); })()`);
    await app.waitFor(`${currentTitle} === 'Part 70.1'`, 5000);
    // The cursor moves into another section (as a click or the arrow keys do): the row follows.
    await app.eval(`(() => { const v = ${view}; const i = v.state.doc.toString().indexOf('Paragraph of section 71.'); v.dispatch({ selection: { anchor: i } }); })()`);
    await app.waitFor(`${currentTitle} === 'Section 71'`, 5000);
    // Then the wheel: the first visible line decides again.
    await sleep(500);
    await app.eval(`(() => { const v = ${view}; const i = v.state.doc.toString().indexOf('## Section 20\\n'); v.scrollDOM.scrollTop = v.lineBlockAt(i).top + 4; })()`);
    await app.waitFor(`${currentTitle} === 'Section 20'`, 5000);
  });

  it("4c. typing mid-line in Split moves neither the rendered pane, nor the editor, nor the outline", async () => {
    const file = tmpDoc("typing-split.md", sectionsDoc(150));
    const app = await start({ files: [file] });
    await app.waitFor(`${outline}.rowTexts().length === 301`);
    await setMode(app, "Ctrl+3", "split");
    // Put the caret after the first word of a paragraph in the middle of the document and let everything settle.
    await app.eval(`(() => { const v = ${view}; const i = v.state.doc.toString().indexOf('Paragraph of section 70.'); v.scrollDOM.scrollTop = v.lineBlockAt(i).top - 420; })()`);
    await app.eval(`(() => { const v = ${view}; const i = v.state.doc.toString().indexOf('Paragraph of section 70.') + 9; v.dispatch({ selection: { anchor: i } }); v.focus(); })()`);
    await sleep(1200);
    const tops = () => app.eval(`({ rendered: ${pane}.scrollTop, editor: ${view}.scrollDOM.scrollTop, outline: document.getElementById('outline-tree').scrollTop, current: (document.querySelector('#outline-tree .ol-row.current') || {}).title })`);
    const start0 = await tops();
    const seen = [];
    for (let i = 0; i < 20; i++) {
      await app.type("x");
      await sleep(300);
      seen.push(await tops());
    }
    await sleep(600);
    seen.push(await tops());
    assert.ok(seen.every((x) => x.current === start0.current), `the highlighted row stays ${start0.current}: ${JSON.stringify(seen.map((x) => x.current))}`);
    for (const k of ["rendered", "editor", "outline"]) {
      const vals = seen.map((s) => s[k]);
      assert.ok(vals.every((v) => Math.abs(v - start0[k]) < 1), `${k} scrollTop stays ${start0[k]} while typing: ${JSON.stringify(vals)}`);
    }
    assert.ok((await app.eval(`${view}.state.doc.toString().includes('Paragraphxxxxxxxxxxxxxxxxxxxx of section 70.')`)), "the characters went into the line");
  });

  it("4d. scrolling that follows typing (the panes keeping in step) does not flip the highlighted row", async () => {
    const file = tmpDoc("typing-split2.md", sectionsDoc(150));
    const app = await start({ files: [file] });
    await app.waitFor(`${outline}.rowTexts().length === 301`);
    await setMode(app, "Ctrl+3", "split");
    await app.eval(`(() => { const v = ${view}; const i = v.state.doc.toString().indexOf('Paragraph of section 70.'); v.scrollDOM.scrollTop = v.lineBlockAt(i).top - 420; })()`);
    await app.eval(`(() => { const v = ${view}; const i = v.state.doc.toString().indexOf('Paragraph of section 70.') + 9; v.dispatch({ selection: { anchor: i } }); v.focus(); })()`);
    await sleep(1200);
    const currentTitle = `(document.querySelector('#outline-tree .ol-row.current') || {}).title`;
    const before = await app.eval(currentTitle);
    for (let i = 0; i < 6; i++) {
      await app.type("x");
      await sleep(400); // past the short window after the key press
      // A programmatic scroll of the rendered pane, as the Split sync does after an edit.
      await app.eval(`(() => { ${pane}.scrollTop += 3; })()`);
      await sleep(150);
      assert.equal(await app.eval(currentTitle), before, `the highlighted row stays after keystroke ${i + 1}`);
    }
  });

  it("5. the fold state survives edits; a new heading appears and the others keep their state", async () => {
    const file = tmpDoc("edits.md", "# Guide\n\n## Install\n\n### Windows\n\ntext\n\n## Usage\n\n### Basics\n\nmore\n\n# Other\n\n## Extra\n");
    const app = await start({ files: [file] });
    await app.waitFor(`${outline}.rowTexts().length === 7`);
    await clickChevron(app, "Install");
    await clickChevron(app, "Other");
    await app.waitFor(`${outline}.rowTexts().length === 5`);
    assert.deepEqual(await rowTexts(app), ["Guide", "Install", "Usage", "Basics", "Other"]);
    const before = await app.eval(`({ ...${outline}.stats })`);

    // A new paragraph elsewhere: nothing is rebuilt, nothing changes.
    await app.eval(`(() => { const v = ${view}; v.dispatch({ changes: { from: v.state.doc.length, insert: '\\nA new paragraph.\\n' } }); })()`);
    await sleep(500);
    assert.deepEqual(await rowTexts(app), ["Guide", "Install", "Usage", "Basics", "Other"]);
    let stats = await app.eval(`({ ...${outline}.stats })`);
    assert.equal(stats.rebuilds, before.rebuilds, "no rebuild for a paragraph");
    assert.ok(stats.offsetOnly > before.offsetOnly, "the offsets were refreshed");

    // A new heading shows up; Install and Other stay folded, the new node starts expanded.
    await app.eval(`(() => { const v = ${view}; const i = v.state.doc.toString().indexOf('## Usage'); v.dispatch({ changes: { from: i, insert: '## Brand new\\n\\n### Child\\n\\n' } }); })()`);
    await app.waitFor(`${outline}.rowTexts().includes('Brand new')`, 3000);
    assert.deepEqual(await rowTexts(app), ["Guide", "Install", "Brand new", "Child", "Usage", "Basics", "Other"]);
    const dom = await domRows(app);
    assert.equal(dom.find((r) => r.text === "Install").expanded, "false");
    assert.equal(dom.find((r) => r.text === "Other").expanded, "false");
    assert.equal(dom.find((r) => r.text === "Brand new").expanded, "true");
    stats = await app.eval(`({ ...${outline}.stats })`);
    assert.equal(stats.rebuilds, before.rebuilds + 1);

    // Renaming a heading loses the state of that node only.
    await app.eval(`(() => { const v = ${view}; const i = v.state.doc.toString().indexOf('## Install'); v.dispatch({ changes: { from: i + 3, to: i + 10, insert: 'Setup' } }); })()`);
    await app.waitFor(`${outline}.rowTexts().includes('Setup')`, 3000);
    const dom2 = await domRows(app);
    assert.equal(dom2.find((r) => r.text === "Setup").expanded, "true", "the renamed node starts expanded");
    assert.equal(dom2.find((r) => r.text === "Other").expanded, "false", "the other node keeps its state");
  });

  it("5b. the fold state belongs to the tab and survives tab switches and a killed renderer", async () => {
    const a = tmpDoc("tab-a.md", "# A\n\n## A1\n\n### A11\n\n## A2\n");
    const b = tmpDoc("tab-b.md", "# B\n\n## B1\n\n### B11\n");
    const app = await start({ files: [a, b] });
    const ids = await app.eval(`window.__mdtiger.docs.map((d) => d.id)`);
    await app.eval(`window.__mdtiger.workspace.activate(${JSON.stringify(ids[0])})`);
    await app.waitFor(`${outline}.rowTexts().length === 4`);
    await clickChevron(app, "A1");
    await app.waitFor(`${outline}.rowTexts().length === 3`);
    await app.eval(`window.__mdtiger.workspace.activate(${JSON.stringify(ids[1])})`);
    await app.waitFor(`${outline}.rowTexts().length === 3 && ${outline}.rowTexts()[0] === 'B'`);
    await app.eval(`window.__mdtiger.workspace.activate(${JSON.stringify(ids[0])})`);
    await app.waitFor(`${outline}.rowTexts().length === 3 && ${outline}.rowTexts()[0] === 'A'`);
    assert.deepEqual(await rowTexts(app), ["A", "A1", "A2"]);
    await sleep(500);
    for (const pid of app.rendererPids()) {
      try {
        process.kill(pid);
      } catch {
        /* gone */
      }
    }
    const t0 = Date.now();
    let ok = false;
    while (Date.now() - t0 < 15000 && !ok) {
      try {
        await app.connect(500);
        ok = (await app.eval(`window.__mdtiger && window.__mdtiger.docs.length === 2 && ${outline}.rowTexts().length === 3`)) === true;
      } catch {
        await sleep(150);
      }
    }
    assert.ok(ok, "the tabs and the folded outline are back");
    assert.deepEqual(await rowTexts(app), ["A", "A1", "A2"]);
  });

  it("6. the filter shows matches with their ancestors; Escape restores", async () => {
    const file = tmpDoc("filter.md", "# Guide\n\n## Install\n\n### Windows install\n\n## Usage\n\n# Other\n\n## Café\n");
    const app = await start({ files: [file] });
    await app.waitFor(`${outline}.rowTexts().length === 6`);
    await app.click("#outline-filter");
    await app.type("install");
    await app.waitFor(`${outline}.rowTexts().length === 3`);
    assert.deepEqual(await rowTexts(app), ["Guide", "Install", "Windows install"]);
    const dom = await domRows(app);
    assert.deepEqual(
      dom.map((r) => [r.text, r.dim]),
      [
        ["Guide", true],
        ["Install", false],
        ["Windows install", false],
      ],
      "the ancestor is shown dimmed",
    );
    await app.key("Escape");
    await app.waitFor(`${outline}.rowTexts().length === 6`);
    assert.equal(await app.eval(`document.getElementById('outline-filter').value`), "");
    // Accent-sensitive.
    await app.type("cafe");
    await app.waitFor(`${outline}.rowTexts().length === 0`);
    assert.equal(await app.eval(`document.getElementById('outline-empty').textContent`), "No matching headings");
    await app.key("Escape");
    await app.type("café");
    await app.waitFor(`${outline}.rowTexts().length === 2`);
    await app.key("Escape");
    await app.waitFor(`${outline}.rowTexts().length === 6`);
  });

  it("6b. the keyboard: Up/Down move, Left/Right fold and unfold, Enter jumps", async () => {
    const app = await start({ files: [fixture("showcase.md")] });
    await app.waitFor(`${outline}.rowTexts().length === ${SHOWCASE.length}`);
    await setMode(app, "Ctrl+1", "rendered");
    await app.eval(`document.getElementById('outline-tree').focus()`);
    const focused = () => app.eval(`document.querySelector('#outline-tree .ol-row.focused')?.title ?? null`);
    assert.equal(await focused(), "MdTiger spike showcase");
    await app.key("ArrowDown");
    await app.key("ArrowDown");
    assert.equal(await focused(), "2. Task lists (S5)");
    await app.key("ArrowDown");
    await app.key("ArrowDown");
    assert.equal(await focused(), "4. Tables");
    await app.key("ArrowLeft"); // fold
    await app.waitFor(`${outline}.rowTexts().length === ${SHOWCASE.length - 1}`);
    await app.key("ArrowRight"); // unfold
    await app.waitFor(`${outline}.rowTexts().length === ${SHOWCASE.length}`);
    await app.key("ArrowRight"); // into the first child
    assert.equal(await focused(), "4.1 Escaped pipes");
    await app.key("ArrowLeft"); // to the parent
    assert.equal(await focused(), "4. Tables");
    await app.key("Enter");
    await sleep(300);
    const top = await renderedHeadingTop(app, "4. Tables");
    assert.ok(top >= 0 && top <= 24, `Enter jumped (${top} px)`);
  });

  it("7. Ctrl+Shift+O hides and shows the outline; a dragged width survives a restart", async () => {
    const file = fixture("showcase.md");
    let app = await start({ files: [file] });
    const shown = () => app.eval(`(() => { const o = document.getElementById('outline'); return !o.hidden && o.getBoundingClientRect().width > 0; })()`);
    const pressed = () => app.eval(`document.getElementById('outline-toggle').getAttribute('aria-pressed')`);
    assert.equal(await shown(), true);
    assert.equal(await pressed(), "true");
    await app.key("Ctrl+Shift+O");
    await app.waitFor(`document.getElementById('outline').hidden`);
    assert.equal(await shown(), false);
    assert.equal(await pressed(), "false");
    await app.key("Ctrl+Shift+O");
    await app.waitFor(`!document.getElementById('outline').hidden`);
    assert.equal(await pressed(), "true");
    assert.deepEqual(await rowTexts(app), SHOWCASE);
    // The toolbar button does the same.
    await app.click("#outline-toggle");
    await app.waitFor(`document.getElementById('outline').hidden`);
    await app.click("#outline-toggle");
    await app.waitFor(`!document.getElementById('outline').hidden`);

    // Width: drag the edge.
    const width = () => app.eval(`Math.round(document.getElementById('outline').getBoundingClientRect().width)`);
    const w0 = await width();
    assert.equal(w0, 260);
    const edge = await app.eval(`(() => { const r = document.getElementById('outline-resizer').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + 100 }; })()`);
    await app.dragPoints(edge.x, edge.y, edge.x + 90, edge.y);
    await app.waitFor(`Math.abs(document.getElementById('outline').getBoundingClientRect().width - 350) <= 4`);
    const w1 = await width();
    // Limits: at least 160 px, at most half of the window.
    const edge2 = await app.eval(`(() => { const r = document.getElementById('outline-resizer').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + 100 }; })()`);
    await app.dragPoints(edge2.x, edge2.y, 5, edge2.y);
    await app.waitFor(`Math.round(document.getElementById('outline').getBoundingClientRect().width) === 160`);
    const edge3 = await app.eval(`(() => { const r = document.getElementById('outline-resizer').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + 100 }; })()`);
    await app.dragPoints(edge3.x, edge3.y, edge3.x + 5000, edge3.y);
    const max = await app.eval(`Math.floor(window.innerWidth / 2)`);
    await app.waitFor(`Math.abs(document.getElementById('outline').getBoundingClientRect().width - ${max}) <= 2`);
    // Back to a width we can compare after the restart.
    const edge4 = await app.eval(`(() => { const r = document.getElementById('outline-resizer').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + 100 }; })()`);
    await app.dragPoints(edge4.x, edge4.y, w1, edge4.y);
    await app.waitFor(`Math.abs(document.getElementById('outline').getBoundingClientRect().width - ${w1}) <= 4`);
    const saved = await width();
    const settingsFile = join(app.profile, "settings.json");
    await app.waitFor(`window.__mdtiger.settings.get('outline.width') === ${saved}`);
    // Hide it too, to see both settings come back.
    await app.key("Ctrl+Shift+O");
    await app.waitFor(`document.getElementById('outline').hidden`);
    const t0 = Date.now();
    while (Date.now() - t0 < 5000) {
      try {
        const s = JSON.parse(readFileSync(settingsFile, "utf8"));
        if (s["outline.width"] === saved && s["outline.visible"] === false) break;
      } catch {
        /* not written yet */
      }
      await sleep(100);
    }
    const profile = app.profile;
    app = await start({ files: [file], profile });
    assert.equal(await app.eval(`document.getElementById('outline').hidden`), true, "still hidden");
    await app.key("Ctrl+Shift+O");
    await app.waitFor(`!document.getElementById('outline').hidden`);
    assert.ok(Math.abs((await width()) - saved) <= 1, `width ${await width()} vs ${saved}`);
  });

  it("8. section folding in Source and in Rendered mode; an outline click into a folded section unfolds it", async () => {
    const app = await start({ files: [fixture("showcase.md")] });
    await app.waitFor(`${outline}.rowTexts().length === ${SHOWCASE.length}`);

    // ---- Source: the fold gutter, a placeholder, and a click on the outline
    await setMode(app, "Ctrl+2", "source");
    const gutter = await app.eval(`(() => {
      const els = [...document.querySelectorAll('.cm-foldGutter .cm-gutterElement')].filter((e) => e.querySelector('span'));
      const v = ${view};
      const line = v.state.doc.line(12); // "## 1. Code blocks (S2)"
      const c = v.coordsAtPos(line.from);
      const target = els.find((e) => { const r = e.getBoundingClientRect(); const mid = r.top + r.height / 2; return mid >= c.top - 1 && mid <= c.bottom + 1; });
      if (!target) return { markers: els.length };
      const r = target.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, markers: els.length, text: line.text };
    })()`);
    assert.ok(gutter.x, `a fold marker on the heading line (${JSON.stringify(gutter)})`);
    assert.equal(gutter.text, "## 1. Code blocks (S2)");
    await app.clickAt(gutter.x, gutter.y);
    await app.waitFor(`document.querySelectorAll('.cm-foldPlaceholder').length === 1`);
    assert.equal(await app.eval(`${view}.state.doc.length > 0 && !document.querySelector('.cm-content').textContent.includes('Get-ChildItem')`), true, "the section's text is hidden");
    await app.eval(`window.__mdtiger.commands.run('unfold.all')`);
    await app.waitFor(`document.querySelectorAll('.cm-foldPlaceholder').length === 0`);

    // The commands act on the caret's section: fold the "6. Other blocks" section, jump into it from the outline.
    await app.eval(`(() => { const v = ${view}; const i = v.state.doc.toString().indexOf('Raw HTML details block'); v.focus(); v.dispatch({ selection: { anchor: i } }); })()`);
    await app.eval(`window.__mdtiger.commands.run('fold.section')`);
    await app.waitFor(`document.querySelectorAll('.cm-foldPlaceholder').length === 1`);
    assert.equal(await app.eval(`document.querySelector('.cm-content').textContent.includes('Raw HTML details block')`), false);
    await clickRow(app, "Level five"); // inside the folded section
    await app.waitFor(`document.querySelectorAll('.cm-foldPlaceholder').length === 0`);
    await sleep(500);
    const line = await sourceLineTop(app, "##### Level five");
    assert.ok(line >= 0 && line <= 24, `the unfolded heading is at the top (${line} px)`);

    // ---- Rendered: the chevron left of a heading
    await setMode(app, "Ctrl+1", "rendered");
    const chev = await app.eval(`(() => {
      const h = [...document.querySelectorAll('#pane-rendered .rendered-doc > h2')].find((e) => e.textContent === '6. Other blocks');
      h.scrollIntoView({ block: 'center' });
      const r = h.getBoundingClientRect();
      return { x: r.left - 18, y: r.top + r.height / 2 };
    })()`);
    await sleep(300);
    const chev2 = await app.eval(`(() => {
      const h = [...document.querySelectorAll('#pane-rendered .rendered-doc > h2')].find((e) => e.textContent === '6. Other blocks');
      const r = h.getBoundingClientRect();
      return { x: r.left - 18, y: r.top + r.height / 2 };
    })()`);
    assert.ok(chev.x > 0);
    await app.moveTo(chev2.x, chev2.y);
    await app.clickAt(chev2.x, chev2.y);
    await app.waitFor(`document.querySelectorAll('#pane-rendered .rendered-doc > .folded').length === 1`);
    const hidden = await app.eval(`[...document.querySelectorAll('#pane-rendered .rendered-doc > .fold-hidden')].map((e) => e.textContent.trim().slice(0, 20))`);
    assert.ok(hidden.length >= 6, `the section's blocks are collapsed (${hidden.length})`);
    assert.equal(await app.eval(`[...document.querySelectorAll('#pane-rendered .rendered-doc > .fold-hidden')].every((e) => e.getBoundingClientRect().height === 0)`), true);
    // The same fold shows in Source (one state).
    await setMode(app, "Ctrl+2", "source");
    assert.equal(await app.eval(`document.querySelectorAll('.cm-foldPlaceholder').length`), 1);
    await setMode(app, "Ctrl+1", "rendered");
    // An outline click into the folded section opens it.
    await clickRow(app, "6.1.1 Even deeper");
    await app.waitFor(`document.querySelectorAll('#pane-rendered .rendered-doc > .folded, #pane-rendered .rendered-doc > .fold-hidden').length === 0`);
    await sleep(300);
    const top = await renderedHeadingTop(app, "6.1.1 Even deeper");
    assert.ok(top >= 0 && top <= 24, `the target heading is at the top (${top} px)`);

    // Commands in Rendered mode act on the heading at the top of the view; folding all and unfolding all.
    await app.eval(`window.__mdtiger.commands.run('fold.section')`);
    await app.waitFor(`document.querySelectorAll('#pane-rendered .rendered-doc > .folded').length === 1`);
    assert.equal(await app.eval(`document.querySelector('#pane-rendered .rendered-doc > .folded').textContent`), "6.1.1 Even deeper");
    await app.eval(`window.__mdtiger.commands.run('unfold.all')`);
    await app.waitFor(`document.querySelectorAll('#pane-rendered .rendered-doc > .folded').length === 0`);
    await app.eval(`window.__mdtiger.commands.run('fold.all')`);
    // The H1's section holds the whole document: one folded heading, every other block collapsed.
    await app.waitFor(`document.querySelectorAll('#pane-rendered .rendered-doc > .folded').length === 1 && document.querySelectorAll('#pane-rendered .rendered-doc > .fold-hidden').length >= 20`);
    await app.eval(`window.__mdtiger.commands.run('unfold.all')`);
    await app.waitFor(`document.querySelectorAll('#pane-rendered .rendered-doc > .folded, #pane-rendered .rendered-doc > .fold-hidden').length === 0`);
  });

  it("8b. the fold commands have no default shortcut", async () => {
    const app = await start({ files: [fixture("showcase.md")] });
    const info = await app.eval(`['fold.section', 'unfold.section', 'fold.all', 'unfold.all'].map((id) => { const c = window.__mdtiger.commands.get(id); return c ? [c.shortcut ?? null, c.altShortcuts ?? null] : 'missing'; })`);
    assert.deepEqual(info, [
      [null, null],
      [null, null],
      [null, null],
      [null, null],
    ]);
    // CodeMirror's own fold keymap is not installed: nothing in the editor's keymap folds.
    assert.equal(await app.eval(`window.__mdtiger.commands.list().filter((c) => /^fold|^unfold/.test(c.id) && (c.shortcut || c.altShortcuts?.length)).length`), 0);
  });

  it("9. the 2 MB document: typing p90 < 50 ms with the outline visible", async () => {
    if (!existsSync(join(ROOT, "tests", "fixtures", "big.md"))) execFileSync("node", [join(ROOT, "tools", "make-big.mjs")], { stdio: "ignore" });
    const app = await start({ files: [fixture("big.md")] });
    await app.key("Ctrl+3");
    await app.waitFor(`document.getElementById('workarea').dataset.mode === 'split'`);
    await app.waitFor(`${rendered}.upToDate`, 60000);
    const t0 = Date.now();
    await app.waitFor(`${outline}.rowTexts().length > 1000`, 30000);
    console.log(`      outline of the 2 MB document: ${Date.now() - t0} ms after the render, ${await app.eval(`${outline}.rowTexts().length`)} headings, ${await app.eval(`document.querySelectorAll('#outline-tree .ol-row').length`)} rows in the DOM`);
    assert.ok((await app.eval(`document.querySelectorAll('#outline-tree .ol-row').length`)) < 80, "only the rows in view are in the DOM");
    assert.equal(await app.eval(`document.getElementById('outline').hidden`), false);
    await app.eval(`(() => {
      const v = ${view};
      const t = v.state.doc.toString();
      let at = t.indexOf('This document exercises', Math.floor(t.length / 2));
      v.focus();
      v.dispatch({ selection: { anchor: at }, effects: v.constructor.scrollIntoView(at, { y: 'center' }) });
    })()`);
    await sleep(1500);
    const before = await app.eval(`({ ...${outline}.stats })`);
    await app.eval(`(() => {
      window.__lat = [];
      new PerformanceObserver((l) => { for (const e of l.getEntries()) if (e.name === 'keydown') window.__lat.push(e.duration); }).observe({ type: 'event', durationThreshold: 16 });
    })()`);
    const len = await app.eval(`${view}.state.doc.length`);
    for (let i = 0; i < 200; i++) {
      await app.type("a");
      await sleep(25);
    }
    assert.equal(await app.eval(`${view}.state.doc.length`), len + 200);
    await sleep(600);
    const all = [...(await app.eval(`window.__lat`)).sort((a, b) => a - b)];
    while (all.length < 200) all.unshift(0);
    const p90 = all[Math.floor(200 * 0.9)];
    const after = await app.eval(`({ ...${outline}.stats })`);
    console.log(`      typing latency with the outline: p90 ${p90} ms, max ${all[199]} ms; outline ${JSON.stringify(before)} -> ${JSON.stringify(after)}`);
    assert.ok(p90 < 50, `p90 ${p90} ms`);
    assert.equal(after.rebuilds, before.rebuilds, "typing in a paragraph never rebuilds the outline");
  });
});
