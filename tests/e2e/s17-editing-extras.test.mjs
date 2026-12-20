// S17 end-to-end suite: table structure from the toolbar menu and the context menu, search across all open tabs,
// autosave, spell checking and "Show in folder", against the real release exe. The opener is a recorder in test mode,
// so "Show in folder" is checked by what it asked for; the real Explorer selection is a manual check.

import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import { getRunDir, launchApp, sleep } from "./lib/app.mjs";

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
function tmpDoc(name, text) {
  const p = join(getRunDir(), "s17", name);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, text);
  return p;
}

const ws = `window.__mdtiger.workspace`;
const view = `${ws}.active.view`;
const text = (app) => app.eval(`${view}.state.doc.toString()`);
/** Puts the caret after the first occurrence of `after` and focuses the editor. */
async function caretAfter(app, after) {
  await app.eval(`(() => { const v = ${view}; const i = v.state.doc.toString().indexOf(${JSON.stringify(after)}); v.dispatch({ selection: { anchor: i + ${after.length} } }); v.focus(); })()`);
  await sleep(150);
}
/** Opens the toolbar's table menu and clicks a row in it. */
async function tableMenu(app, rowId) {
  await app.click("#fmt-table");
  await app.waitFor(`!!document.getElementById(${JSON.stringify(rowId)})`);
  await app.click(`#${rowId}`);
  await sleep(150);
}

const TABLE = ["| Name | Qty |", "| :--- | --: |", "| apple | 1 |", "| pear | 22 |", ""].join("\n");

describe("S17 editing extras", () => {
  after(async () => {
    for (const a of apps) await a.close();
  });

  it("1. Table menu: row and column edits rewrite the table, one undo step each", async () => {
    const app = await start({ files: [tmpDoc("table.md", TABLE)] });
    await caretAfter(app, "| app");
    // Outside a table the structure rows are not in the menu; inside they are.
    await tableMenu(app, "fmt-table-rowBelow");
    assert.equal(await text(app), ["| Name  | Qty |", "| :---- | --: |", "| apple |   1 |", "|       |     |", "| pear  |  22 |", ""].join("\n"));
    await app.key("Ctrl+Z");
    assert.equal(await text(app), TABLE, "one undo step");
    await caretAfter(app, "| app");
    await tableMenu(app, "fmt-table-colRight");
    assert.match((await text(app)).split("\n")[0], /^\| Name {2}\| {5}\| Qty \|$/);
    // The cursor is in the new column: typing goes there.
    await app.type("New");
    assert.match((await text(app)).split("\n")[2], /^\| apple \| New +\|/);
    await caretAfter(app, "| pe");
    await tableMenu(app, "fmt-table-deleteRow");
    assert.ok(!(await text(app)).includes("pear"));
    await caretAfter(app, "| app");
    await tableMenu(app, "fmt-table-moveColRight");
    assert.match((await text(app)).split("\n")[0], /^\| +\| Name +\| Qty \|$/);
    await tableMenu(app, "fmt-table-alignCenter");
    assert.match((await text(app)).split("\n")[1], /\| :-+: \|/);
    // The alignment rows show the column's alignment now.
    await app.click("#fmt-table");
    await app.waitFor(`!!document.getElementById('fmt-table-alignCenter')`);
    assert.equal(await app.eval(`document.getElementById('fmt-table-alignCenter').classList.contains('fmt-current')`), true);
    assert.equal(await app.eval(`document.getElementById('fmt-table-moveColRight').disabled`), false);
    await app.key("Escape");
  });

  it("2. Context menu in a table: Insert row below and Delete column run as commands; the palette greys them outside a table", async () => {
    const app = await start({ files: [tmpDoc("table2.md", TABLE + "\nAfter the table.\n")] });
    await caretAfter(app, "| app");
    await app.key("Shift+F10");
    await app.waitFor(`!!document.getElementById('ctx-table-row-below')`);
    await app.click("#ctx-table-row-below");
    assert.equal((await text(app)).split("\n").length, TABLE.split("\n").length + 3);
    await caretAfter(app, "| Na");
    await app.key("Shift+F10");
    await app.waitFor(`!!document.getElementById('ctx-table-delete-col')`);
    await app.click("#ctx-table-delete-col");
    assert.ok(!(await text(app)).includes("Name"));
    await caretAfter(app, "After the");
    assert.equal(await app.eval(`window.__mdtiger.commands.isEnabled('table.rowBelow')`), false);
    assert.match(await app.eval(`window.__mdtiger.commands.get('table.rowBelow').whyDisabled()`), /cursor in a table/);
  });

  it("3. Ctrl+Shift+F lists the matches of every open tab; a row in another tab activates it with the match selected", async () => {
    const files = [tmpDoc("one.md", "# One\n\nA tiger here.\n"), tmpDoc("two.md", "# Two\n\nNo match.\n"), tmpDoc("three.md", "# Three\n\nTiger, tiger, burning bright.\n")];
    const app = await start({ files });
    await app.eval(`${ws}.activate(${ws}.docs[0].id)`);
    await sleep(200);
    await app.key("Ctrl+Shift+F");
    await app.waitFor(`!document.getElementById('find-bar').hidden && !document.getElementById('find-all-results').hidden`);
    assert.equal(await app.eval(`document.getElementById('find-all-tabs').getAttribute('aria-pressed')`), "true");
    await app.type("tiger");
    await app.waitFor(`document.getElementById('find-all-summary')?.textContent === '3 results in 2 tabs'`);
    const groups = await app.eval(`[...document.querySelectorAll('.find-all-group')].map((g) => g.querySelector('.find-all-title span').textContent + ':' + g.querySelectorAll('.find-all-row').length)`);
    assert.deepEqual(groups, ["one.md:1", "three.md:2"]);
    // Match case narrows it down.
    await app.click("#find-case");
    await app.waitFor(`document.getElementById('find-all-summary').textContent === '2 results in 2 tabs'`);
    await app.click("#find-case");
    await app.waitFor(`document.getElementById('find-all-summary').textContent === '3 results in 2 tabs'`);
    // Pick the second match of three.md.
    await app.eval(`document.querySelectorAll('.find-all-group')[1].querySelectorAll('.find-all-row')[1].click()`);
    await app.waitFor(`${ws}.active.title === 'three.md'`);
    await app.waitFor(`(() => { const s = ${view}.state; const r = s.selection.main; return s.sliceDoc(r.from, r.to) === 'tiger' && r.from === s.doc.toString().lastIndexOf('tiger'); })()`);
    // The list stays open, the picked row has the focus; Arrow Up goes to the row above.
    await app.waitFor(`document.activeElement?.classList.contains('find-all-row')`);
    await app.key("ArrowUp");
    await app.key("Enter");
    await app.waitFor(`${view}.state.selection.main.from === ${view}.state.doc.toString().indexOf('Tiger')`);
    // Editing another tab refreshes the list.
    await app.eval(`(() => { const d = ${ws}.docs.find((x) => x.title === 'two.md'); d.view.dispatch({ changes: { from: 0, insert: 'tiger ' } }); })()`);
    await app.waitFor(`document.getElementById('find-all-summary').textContent === '4 results in 3 tabs'`);
    await app.key("Escape");
    await app.waitFor(`document.getElementById('find-bar').hidden`);
  });

  it("4. Autosave: off by default; after a pause it writes the file; an untitled tab is never saved", async () => {
    const path = tmpDoc("auto.md", "Autosave me.\n");
    const app = await start({ files: [path] });
    assert.equal(await app.eval(`window.__mdtiger.settings.get('autosave')`), "off");
    await app.eval(`${view}.dispatch({ changes: { from: 0, insert: 'Edited. ' } })`);
    await sleep(1500);
    assert.equal(readFileSync(path, "utf8"), "Autosave me.\n", "off: nothing written");
    await app.eval(`window.__mdtiger.settings.set('autosave.delay', 1)`);
    await app.eval(`window.__mdtiger.settings.set('autosave', 'delay')`);
    await app.waitFor(`!${ws}.active.isDirty`, 5000);
    assert.equal(readFileSync(path, "utf8"), "Edited. Autosave me.\n");
    // A new, untitled tab stays unsaved (no Save As dialog appears).
    await app.key("Ctrl+N");
    await app.waitFor(`${ws}.docs.length === 2`);
    await app.eval(`${view}.dispatch({ changes: { from: 0, insert: 'untitled text' } })`);
    await sleep(2000);
    assert.equal(await app.eval(`${ws}.active.isDirty && ${ws}.active.path === null`), true);
    assert.equal(await app.eval(`!!document.getElementById('dialog')`), false);
    // Focus mode: leaving the tab saves it.
    await app.eval(`window.__mdtiger.settings.set('autosave', 'focus')`);
    await app.eval(`${ws}.activate(${ws}.docs[0].id)`);
    await app.eval(`${view}.dispatch({ changes: { from: 0, insert: 'Again. ' } })`);
    await sleep(1500);
    assert.equal(await app.eval(`${ws}.active.isDirty`), true, "focus mode does not save while the tab stays active");
    await app.eval(`${ws}.activate(${ws}.docs[1].id)`);
    await app.waitFor(`!${ws}.docs[0].isDirty`, 5000);
    assert.equal(readFileSync(path, "utf8"), "Again. Edited. Autosave me.\n");
    // Close without the untitled-tab prompt getting in the way of the next test.
    await app.eval(`${ws}.docs[1].view.dispatch({ changes: { from: 0, to: ${ws}.docs[1].view.state.doc.length, insert: '' } })`);
  });

  it("5. Spell checking: off by default; on, the editor is checked and inline code is not", async () => {
    const app = await start({ files: [tmpDoc("spell.md", "Some txet with `codde` in it.\n")] });
    assert.equal(await app.eval(`${view}.contentDOM.getAttribute('spellcheck')`), "false");
    await app.eval(`window.__mdtiger.settings.set('editor.spellcheck', true)`);
    await app.waitFor(`${view}.contentDOM.getAttribute('spellcheck') === 'true'`);
    assert.equal(await app.eval(`[...${view}.contentDOM.querySelectorAll('[spellcheck="false"]')].some((e) => e.textContent.includes('codde'))`), true);
    assert.equal(await app.eval(`${view}.contentDOM.getAttribute('autocorrect')`), "off");
    // The settings panel has the switch.
    await app.eval(`window.__mdtiger.commands.run('settings.open')`);
    await app.waitFor(`!!document.getElementById('set-spellcheck')`);
    assert.equal(await app.eval(`document.getElementById('set-spellcheck').checked`), true);
    await app.click("#set-spellcheck");
    await app.waitFor(`${view}.contentDOM.getAttribute('spellcheck') === 'false'`);
    await app.key("Escape");
  });

  it("6. Show in folder reveals the saved file (command) and the exported PDF (toast)", async () => {
    const path = tmpDoc("reveal.md", "# Reveal\n\nText.\n");
    const app = await start({ files: [path] });
    await app.eval(`window.__mdtiger.commands.run('file.showInFolder')`);
    await app.waitFor(`window.__mdtiger.opened.some((o) => o.kind === 'reveal')`);
    assert.deepEqual(await app.eval(`window.__mdtiger.opened.filter((o) => o.kind === 'reveal').map((o) => o.target)`), [path]);
    // An untitled document has no file to show.
    await app.key("Ctrl+N");
    await app.waitFor(`${ws}.docs.length === 2`);
    assert.equal(await app.eval(`window.__mdtiger.commands.isEnabled('file.showInFolder')`), false);
    await app.key("Ctrl+W");
    await app.waitFor(`${ws}.docs.length === 1`);
    // The PDF toast: Show in folder reveals the PDF itself, not only its folder.
    const pdf = join(getRunDir(), "s17", "reveal.pdf");
    rmSync(pdf, { force: true });
    await app.eval(`window.__mdtiger.testHooks.nextPdfPath = ${JSON.stringify(pdf)}`);
    await app.eval(`window.__mdtiger.commands.run('file.exportPdf')`);
    await app.waitFor(`document.getElementById('status').textContent.startsWith('Exported to')`, 60000);
    await app.eval(`[...document.querySelectorAll('#toast button')].find((b) => b.textContent === 'Show in folder').click()`);
    await app.waitFor(`window.__mdtiger.opened.filter((o) => o.kind === 'reveal').length === 2`);
    assert.equal(await app.eval(`window.__mdtiger.opened.filter((o) => o.kind === 'reveal')[1].target`), pdf);
  });
});
