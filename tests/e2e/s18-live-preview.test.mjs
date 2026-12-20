// S18 end-to-end suite: the Live mode (FR-EDIT-04) against the real release exe (Windows, WebView2 over CDP, like every
// e2e suite). Live is the source editor drawn rendered in place: the line or block under the cursor shows its Markdown.

import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import { fixture, launchApp, sleep } from "./lib/app.mjs";

const apps = [];
// One app at a time (single instance): starting a test's app ends the previous one.
const start = async (opts) => {
  for (const old of apps) await old.close();
  const a = await launchApp({ ...opts, settings: { defaultMode: "source", ...(opts?.settings ?? {}) } });
  apps.push(a);
  await a.waitFor(`document.visibilityState === 'visible'`);
  await a.waitFor(`window.__mdtiger && window.__mdtiger.docs.length === ${opts?.files?.length ?? 0}`);
  await a.focusWindow();
  return a;
};
const E = (app, js) => app.eval(js);
const ws = `window.__mdtiger.workspace`;
const view = `${ws}.active.view`;
const text = (app) => E(app, `${view}.state.doc.toString()`);
const lines = (app) => E(app, `[...${view}.contentDOM.querySelectorAll('.cm-line')].map((l) => l.textContent)`);
/** Whether the page has fetched the live-preview chunk (resource timing). */
const liveFetched = (app) => E(app, `performance.getEntriesByType('resource').some((r) => /\\/livePreview-[\\w-]+\\.js$/.test(r.name))`);
const cursorAt = (app, pos) => E(app, `(() => { const v = ${view}; v.focus(); v.dispatch({ selection: { anchor: ${pos} }, scrollIntoView: true }); return true; })()`);
const indexOf = (app, s) => E(app, `${view}.state.doc.toString().indexOf(${JSON.stringify(s)})`);
const errorDialogs = (app) => E(app, `document.querySelectorAll('dialog[open], .dialog-overlay, #dialog').length`);

describe("S18 live preview", () => {
  after(async () => {
    for (const a of apps) await a.close();
  });

  it("1. Ctrl+4 and the Live button switch to Live; the button stays pressed; the chunk loads only then", async () => {
    const app = await start({ files: [fixture("live.md")] });
    await sleep(800);
    assert.equal(await liveFetched(app), false, "not loaded at startup");
    await app.key("Ctrl+4");
    await app.waitFor(`${ws}.active.mode === 'live'`);
    await app.waitFor(`${view}.dom.classList.contains('lp-on')`);
    assert.equal(await E(app, `document.getElementById('mode-live').getAttribute('aria-pressed')`), "true");
    assert.equal(await E(app, `document.getElementById('mode-source').getAttribute('aria-pressed')`), "false");
    assert.equal(await liveFetched(app), true);
    // Source again: the decorations are gone, the text is untouched.
    const before = await text(app);
    await app.click("#mode-source");
    await app.waitFor(`!${view}.dom.classList.contains('lp-on')`);
    assert.equal(await text(app), before);
    await app.click("#mode-live");
    await app.waitFor(`${view}.dom.classList.contains('lp-on')`);
    assert.equal(await E(app, `${ws}.active.mode`), "live");
  });

  it("2. headings, emphasis, links, tasks, the table, code, Mermaid and math are drawn rendered", async () => {
    const app = await start({ files: [fixture("live.md")] });
    await app.key("Ctrl+4");
    await app.waitFor(`${view}.dom.classList.contains('lp-on')`);
    await cursorAt(app, await indexOf(app, "The end."));
    await E(app, `${view}.scrollDOM.scrollTop = 0`);
    await sleep(300);
    const l = await lines(app);
    assert.equal(l[0], "Live preview", "no # on the heading");
    assert.ok(l.some((x) => x.startsWith("A paragraph with bold, italic, struck and inline code, a link to GitHub")), l.join("|"));
    assert.equal(await E(app, `${view}.contentDOM.querySelectorAll('input.lp-task').length`), 2);
    // Blocks: scroll through so CodeMirror draws them.
    for (let i = 0; i < 6; i++) {
      await E(app, `${view}.scrollDOM.scrollTop += 500`);
      await sleep(250);
    }
    await app.waitFor(`!!${view}.contentDOM.querySelector('.lp-block table')`);
    assert.ok(await E(app, `!!${view}.contentDOM.querySelector('.lp-block .code-block .copy-btn')`));
    await app.waitFor(`!!${view}.contentDOM.querySelector('.lp-block .mermaid-block[data-state="done"] svg')`, 20000);
    await app.waitFor(`!!${view}.contentDOM.querySelector('.lp-math svg, .lp-block .math-display[data-state="done"] svg')`, 20000);
    assert.equal(await errorDialogs(app), 0);
  });

  it("3. clicking the table shows its Markdown; typing edits the source; Ctrl+Z undoes; leaving draws it again", async () => {
    const app = await start({ files: [fixture("live.md")] });
    await app.key("Ctrl+4");
    await app.waitFor(`${view}.dom.classList.contains('lp-on')`);
    await cursorAt(app, await indexOf(app, "## Table"));
    await app.waitFor(`!!${view}.contentDOM.querySelector('.lp-block table')`);
    const original = await text(app);
    await app.click(".lp-block table tbody tr td");
    await app.waitFor(`[...${view}.contentDOM.querySelectorAll('.cm-line.lp-raw')].length === 4`);
    assert.match(await E(app, `${view}.state.doc.lineAt(${view}.state.selection.main.head).text`), /apple/);
    await app.type("green ");
    assert.ok((await text(app)).includes("| green apple |"));
    await app.key("Ctrl+Z");
    assert.equal(await text(app), original);
    // Down out of the table: it is drawn again.
    for (let i = 0; i < 4; i++) await app.key("ArrowDown");
    await app.waitFor(`!!${view}.contentDOM.querySelector('.lp-block table')`);
  });

  it("4. a checkbox click ticks the task in the source, as one undo step", async () => {
    const app = await start({ files: [fixture("live.md")] });
    await app.key("Ctrl+4");
    await app.waitFor(`${view}.contentDOM.querySelectorAll('input.lp-task').length === 2`);
    await cursorAt(app, await indexOf(app, "The end."));
    const original = await text(app);
    await app.click("input.lp-task");
    assert.ok((await text(app)).includes("- [x] An open task"));
    await app.key("Ctrl+Z");
    assert.equal(await text(app), original);
  });

  it("5. Find reaches text inside a drawn table; the outline jumps; formatting works", async () => {
    const app = await start({ files: [fixture("live.md")] });
    await app.key("Ctrl+4");
    await app.waitFor(`${view}.dom.classList.contains('lp-on')`);
    await app.key("Ctrl+F");
    await app.type("ripe");
    await app.key("Enter");
    await sleep(300);
    assert.match(await E(app, `${view}.state.doc.lineAt(${view}.state.selection.main.head).text`), /ripe/);
    await app.waitFor(`[...${view}.contentDOM.querySelectorAll('.cm-line.lp-raw')].some((l) => l.textContent.includes('ripe'))`);
    await app.key("Escape");
    // Outline: a click on "Code" puts that heading at the top of the Live editor.
    await app.click(`#outline-tree .ol-row[title="Code"]`);
    await sleep(300);
    const top = await E(app, `${view}.lineBlockAtHeight(${view}.scrollDOM.scrollTop + 12).from`);
    assert.equal(top, await indexOf(app, "## Code"));
    // Formatting: Ctrl+B wraps a word.
    const at = await indexOf(app, "The end.");
    await E(app, `(() => { const v = ${view}; v.focus(); v.dispatch({ selection: { anchor: ${at + 4}, head: ${at + 7} } }); })()`);
    assert.equal(await E(app, `document.getElementById('fmt-bold').disabled`), false);
    await app.key("Ctrl+B");
    assert.ok((await text(app)).includes("The **end**."));
  });
});
