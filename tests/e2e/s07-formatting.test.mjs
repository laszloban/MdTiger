// S07 end-to-end suite: formatting buttons, shortcuts, table picker, standardize and the overflow menu,
// against the real release exe.

import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, describe, it } from "node:test";
import { fixture, getRunDir, launchApp, sleep } from "./lib/app.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const apps = [];
// One app at a time (single instance): starting a test's app ends the previous one.
const start = async (opts) => {
  for (const old of apps) await old.close();
  const a = await launchApp({ settings: { defaultMode: "source" }, ...opts });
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
const text = (app) => app.eval(`${view}.state.doc.toString()`);
const selected = (app) => app.eval(`(() => { const s = ${view}.state; const r = s.selection.main; return s.sliceDoc(r.from, r.to); })()`);
/** Replaces the document and the selection (positions found by text), and focuses the editor. */
async function setDoc(app, body, { select, caretAfter } = {}) {
  await app.eval(`(() => {
    const v = ${view};
    const body = ${JSON.stringify(body)};
    const sel = ${JSON.stringify(select ?? null)};
    const after = ${JSON.stringify(caretAfter ?? null)};
    let anchor = body.length, head = body.length;
    if (sel !== null) { anchor = body.indexOf(sel); head = anchor + sel.length; }
    else if (after !== null) { anchor = head = body.indexOf(after) + after.length; }
    v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: body }, selection: { anchor, head } });
    v.focus();
  })()`);
  await sleep(150);
}
const pressed = (app, id) => app.eval(`document.getElementById(${JSON.stringify(id)}).getAttribute('aria-pressed')`);
const disabled = (app, id) => app.eval(`document.getElementById(${JSON.stringify(id)}).disabled`);
const mode = (app, key, name) =>
  app
    .key(key)
    .then(() => app.waitFor(`document.getElementById('workarea').dataset.mode === ${JSON.stringify(name)}`))
    .then(() => sleep(200));

describe("S07 formatting toolbar and table tools", () => {
  after(async () => {
    for (const a of apps) await a.close();
  });

  it("1. Bold button wraps, toggles back, and is one undo step; the editor keeps focus and selection", async () => {
    const app = await start({ files: [fixture("plain.md")] });
    await setDoc(app, "alpha beta gamma", { select: "beta" });
    await app.click("#fmt-bold");
    assert.equal(await text(app), "alpha **beta** gamma");
    assert.equal(await selected(app), "beta", "the word stays selected");
    assert.equal(await app.eval(`document.activeElement.closest('.cm-content') !== null`), true, "focus stays in the editor");
    await app.click("#fmt-bold");
    assert.equal(await text(app), "alpha beta gamma");
    // One undo step: the first click, then Ctrl+Z.
    await app.click("#fmt-bold");
    assert.equal(await text(app), "alpha **beta** gamma");
    await app.key("Ctrl+Z");
    assert.equal(await text(app), "alpha beta gamma");
  });

  it("2. Ctrl+B, Ctrl+I, Ctrl+Shift+8, Ctrl+Shift+7, Ctrl+Enter work with real key events", async () => {
    const app = await start({ files: [fixture("plain.md")] });
    await setDoc(app, "alpha beta gamma", { select: "beta" });
    await app.key("Ctrl+B");
    assert.equal(await text(app), "alpha **beta** gamma");
    await app.key("Ctrl+B");
    await app.key("Ctrl+I");
    assert.equal(await text(app), "alpha *beta* gamma");
    await app.key("Ctrl+I");

    await setDoc(app, "one\ntwo", { select: "one\ntwo" });
    await app.key("Ctrl+Shift+8");
    assert.equal(await text(app), "- one\n- two");
    await app.key("Ctrl+Shift+8");
    assert.equal(await text(app), "one\ntwo");
    await app.key("Ctrl+Shift+7");
    assert.equal(await text(app), "1. one\n2. two");

    await setDoc(app, "- [ ] task", { caretAfter: "task" });
    await app.key("Ctrl+Enter");
    assert.equal(await text(app), "- [x] task");
    await app.key("Ctrl+Enter");
    assert.equal(await text(app), "- [ ] task");
    // Ctrl+Enter no longer inserts a blank line (CodeMirror's own binding is removed) and does nothing on a plain line.
    await setDoc(app, "plain", { caretAfter: "plain" });
    await app.key("Ctrl+Enter");
    assert.equal(await text(app), "plain");
  });

  it("2b. the other shortcuts: strike, code, code block, link, headings, task list, quote", async () => {
    const app = await start({ files: [fixture("plain.md")] });
    const run = async (body, opts, combo, expected) => {
      await setDoc(app, body, opts);
      await app.key(combo);
      assert.equal(await text(app), expected, combo);
    };
    await run("a word b", { select: "word" }, "Ctrl+Shift+X", "a ~~word~~ b");
    await run("a word b", { select: "word" }, "Ctrl+Shift+C", "a `word` b");
    await run("a word b", { select: "word" }, "Ctrl+K", "a [word](url) b");
    await run("line", { caretAfter: "line" }, "Ctrl+Shift+K", "```\nline\n```");
    await run("title", { caretAfter: "title" }, "Ctrl+Shift+1", "# title");
    await run("title", { caretAfter: "title" }, "Ctrl+Shift+3", "### title");
    await run("# title", { caretAfter: "title" }, "Ctrl+Shift+0", "title");
    await run("item", { caretAfter: "item" }, "Ctrl+Shift+9", "- [ ] item");
    await run("said", { caretAfter: "said" }, "Ctrl+Shift+Q", "> said");
    // Ctrl+Shift+K inside a block removes the fences again.
    await run("```\nline\n```", { caretAfter: "line" }, "Ctrl+Shift+K", "line");
  });

  it("3. Bold button shows pressed while the cursor is inside bold text", async () => {
    const app = await start({ files: [fixture("plain.md")] });
    await setDoc(app, "plain **bold** text", { caretAfter: "**bol" });
    await app.waitFor(`document.getElementById('fmt-bold').getAttribute('aria-pressed') === 'true'`);
    assert.equal(await pressed(app, "fmt-italic"), "false");
    await setDoc(app, "plain **bold** text", { caretAfter: "plain" });
    await app.waitFor(`document.getElementById('fmt-bold').getAttribute('aria-pressed') === 'false'`);
    await setDoc(app, "- item", { caretAfter: "item" });
    await app.waitFor(`document.getElementById('fmt-bullet').getAttribute('aria-pressed') === 'true'`);
    await setDoc(app, "## head", { caretAfter: "head" });
    await app.waitFor(`document.getElementById('fmt-heading').querySelector('.fmt-level').textContent === '2'`);
  });

  it("4. Rendered mode: buttons disabled with the tooltip; Split mode: enabled, and the rendered side updates", async () => {
    const app = await start({ files: [fixture("plain.md")] });
    await mode(app, "Ctrl+1", "rendered");
    for (const id of ["fmt-bold", "fmt-heading", "fmt-table", "fmt-bullet", "fmt-rule"]) {
      assert.equal(await disabled(app, id), true, id);
      assert.equal(await app.eval(`document.getElementById(${JSON.stringify(id)}).title`), "Switch to Source or Split to edit");
    }
    // The mode switch stays at the left, ahead of the formatting group, and the active mode is highlighted.
    assert.equal(await app.eval(`document.getElementById('mode-rendered').getAttribute('aria-pressed')`), "true");
    assert.equal(
      await app.eval(`!!(document.getElementById('mode-switch').compareDocumentPosition(document.getElementById('format-bar')) & Node.DOCUMENT_POSITION_FOLLOWING)`),
      true,
    );
    // Ctrl+B in Rendered mode changes nothing.
    const before = await text(app);
    await app.key("Ctrl+B");
    assert.equal(await text(app), before);

    await mode(app, "Ctrl+3", "split");
    assert.equal(await disabled(app, "fmt-bold"), false);
    await setDoc(app, "alpha beta gamma", { select: "beta" });
    await app.click("#fmt-bold");
    await app.waitFor(`[...document.querySelectorAll('#pane-rendered .rendered-doc strong')].some((e) => e.textContent === 'beta')`, 8000);
    assert.equal(await app.eval(`document.getElementById('mode-split').getAttribute('aria-pressed')`), "true");
  });

  it("5. A 3 x 4 table from the picker renders as 3 columns and 4 rows (header + 3)", async () => {
    const app = await start({ files: [fixture("plain.md")] });
    await setDoc(app, "");
    await app.click("#fmt-table");
    await app.waitFor(`document.querySelector('.tp-cell[data-cols="3"][data-rows="4"]')`);
    await app.click('.tp-cell[data-cols="3"][data-rows="4"]');
    assert.equal(await text(app), ["|     |     |     |", "| --- | --- | --- |", "|     |     |     |", "|     |     |     |", "|     |     |     |"].join("\n"));
    assert.equal(await app.eval(`${view}.state.selection.main.head`), 2, "cursor in the first header cell");
    assert.equal(await app.eval(`document.activeElement.closest('.cm-content') !== null`), true);
    await mode(app, "Ctrl+1", "rendered");
    await app.waitFor(`document.querySelector('#pane-rendered .rendered-doc table')`);
    assert.equal(await app.eval(`document.querySelectorAll('#pane-rendered .rendered-doc table th').length`), 3);
    assert.equal(await app.eval(`document.querySelectorAll('#pane-rendered .rendered-doc table tr').length`), 4);
    // Custom size.
    await mode(app, "Ctrl+2", "source");
    await setDoc(app, "text");
    await app.click("#fmt-table");
    await app.waitFor(`document.getElementById('tp-custom-cols')`);
    await app.eval(`(() => { document.getElementById('tp-custom-cols').value = '2'; document.getElementById('tp-custom-rows').value = '2'; })()`);
    await app.click("#tp-custom-insert");
    assert.equal(await text(app), "text\n\n|     |     |\n| --- | --- |\n|     |     |");
  });

  it("6. Standardize all tables turns tables.md into tables.standard.md; a second run changes nothing", async () => {
    const path = fixture("tables.md");
    const app = await start({ files: [path] });
    await app.click("#fmt-table");
    await app.waitFor(`document.getElementById('fmt-standardize-all')`);
    await app.click("#fmt-standardize-all");
    await app.waitFor(`${view}.state.doc.toString().includes('| Left        | Center | Right |')`);
    await app.key("Ctrl+S");
    await app.waitFor(`!window.__mdtiger.workspace.active.isDirty`);
    const expected = readFileSync(join(ROOT, "tests", "fixtures", "tables.standard.md"), "utf8");
    assert.equal(readFileSync(path, "utf8"), expected);
    // Second run: no change, no dirty marker.
    await app.click("#fmt-table");
    await app.waitFor(`document.getElementById('fmt-standardize-all')`);
    await app.click("#fmt-standardize-all");
    await sleep(300);
    assert.equal(await app.eval(`window.__mdtiger.workspace.active.isDirty`), false);
    assert.equal(await text(app), expected);
  });

  it("6b. Standardize table acts on the table under the cursor only", async () => {
    const app = await start({ files: [fixture("plain.md")] });
    await setDoc(app, "|a|b|\n|-|-|\n|1|2|\n\ntext\n\n|c|d|\n|-|-|\n|3|4|", { caretAfter: "|1|" });
    await app.click("#fmt-table");
    await app.waitFor(`document.getElementById('fmt-standardize')`);
    await app.click("#fmt-standardize");
    assert.equal(await text(app), "| a   | b   |\n| --- | --- |\n| 1   | 2   |\n\ntext\n\n|c|d|\n|-|-|\n|3|4|");
  });

  it("8. Inside code, formatting is disabled (buttons and shortcuts) except the matching code toggle (S07-11)", async () => {
    const app = await start({ files: [fixture("plain.md")] });
    const OFF = ["fmt-bold", "fmt-italic", "fmt-strike", "fmt-link", "fmt-heading", "fmt-bullet", "fmt-numbered", "fmt-task", "fmt-quote", "fmt-table", "fmt-rule"];
    // Fenced block.
    const fenced = "intro\n\n```\ncode here\n```\n\noutro";
    await setDoc(app, fenced, { caretAfter: "code he" });
    await app.waitFor(`document.getElementById('fmt-bold').disabled === true`);
    for (const id of [...OFF, "fmt-code"]) assert.equal(await disabled(app, id), true, `${id} in a fence`);
    assert.equal(await disabled(app, "fmt-codeblock"), false, "Code block stays on");
    assert.equal(await pressed(app, "fmt-codeblock"), "true");
    for (const combo of ["Ctrl+B", "Ctrl+I", "Ctrl+Shift+X", "Ctrl+K", "Ctrl+Shift+8", "Ctrl+Shift+Q", "Ctrl+Shift+1", "Ctrl+Shift+C"]) {
      await app.key(combo);
      assert.equal(await text(app), fenced, `${combo} in a fence changes nothing`);
    }
    // A disabled shortcut is swallowed: the editor does not insert anything either.
    // The Code block toggle works there and turns the block back into text.
    await app.click("#fmt-codeblock");
    assert.equal(await text(app), "intro\n\ncode here\n\noutro");
    await app.waitFor(`document.getElementById('fmt-bold').disabled === false`);
    // Inline code.
    await setDoc(app, "a `code` b", { caretAfter: "`co" });
    await app.waitFor(`document.getElementById('fmt-bold').disabled === true`);
    for (const id of [...OFF, "fmt-codeblock"]) assert.equal(await disabled(app, id), true, `${id} in inline code`);
    assert.equal(await disabled(app, "fmt-code"), false);
    await app.key("Ctrl+B");
    assert.equal(await text(app), "a `code` b");
    await app.click("#fmt-code");
    assert.equal(await text(app), "a code b");
    // Normal text, and right next to a span: enabled.
    await setDoc(app, "a `code` b", { caretAfter: "`code` " });
    await app.waitFor(`document.getElementById('fmt-bold').disabled === false`);
    for (const id of [...OFF, "fmt-code", "fmt-codeblock"]) assert.equal(await disabled(app, id), false, `${id} in text`);
  });

  it("8b. Bold over several blocks wraps each one and toggles back (S07-10)", async () => {
    const app = await start({ files: [fixture("plain.md")] });
    await setDoc(app, "- one\n- two\n\n> three\n\nfour", { select: "- one\n- two\n\n> three\n\nfour" });
    await app.click("#fmt-bold");
    assert.equal(await text(app), "- **one**\n- **two**\n\n> **three**\n\n**four**");
    await app.key("Ctrl+B");
    assert.equal(await text(app), "- one\n- two\n\n> three\n\nfour");
  });

  it("7. Narrow window (640 px, the window minimum): buttons that don't fit move into the … menu and work from there", async () => {
    const app = await start({ files: [fixture("plain.md")] });
    await app.cdp("Emulation.setDeviceMetricsOverride", { width: 640, height: 700, deviceScaleFactor: 1, mobile: false });
    try {
      await app.waitFor(`document.getElementById('fmt-more') && !document.getElementById('fmt-more').hidden`, 5000);
      const info = await app.eval(`(() => {
        const bar = document.getElementById('format-bar');
        const hidden = [...bar.querySelectorAll('.fmt-button')].filter((b) => b.id !== 'fmt-more' && b.classList.contains('fmt-hidden')).map((b) => b.id);
        const visible = [...bar.querySelectorAll('.fmt-button')].filter((b) => b.id !== 'fmt-more' && !b.classList.contains('fmt-hidden'));
        const barRect = bar.getBoundingClientRect();
        return { hidden, shown: visible.length, fits: visible.every((b) => b.getBoundingClientRect().right <= barRect.right + 1), toolbarH: document.getElementById('toolbar').getBoundingClientRect().height };
      })()`);
      assert.ok(info.hidden.length > 0, "something is hidden");
      assert.ok(info.fits, "visible buttons stay inside the bar");
      assert.ok(info.toolbarH < 50, "the toolbar did not wrap to a second row");
      // The right-most buttons go first: the rule is always among the hidden ones.
      assert.ok(info.hidden.includes("fmt-rule"));
      await setDoc(app, "abc", { caretAfter: "abc" });
      await app.click("#fmt-more");
      await app.waitFor(`document.getElementById('fmt-more-rule')`);
      await app.click("#fmt-more-rule");
      assert.equal(await text(app), "abc\n\n---");
      // A hidden dropdown is reachable too: the table picker sits in the menu.
      await app.click("#fmt-more");
      await app.waitFor(`document.querySelector('#fmt-more-menu .tp-cell')`);
      await app.click('#fmt-more-menu .tp-cell[data-cols="2"][data-rows="2"]');
      assert.match(await text(app), /\|     \|     \|\n\| --- \| --- \|\n\|     \|     \|$/);
    } finally {
      await app.cdp("Emulation.clearDeviceMetricsOverride");
    }
    // Wide again: everything is back in the bar.
    await app.waitFor(`document.getElementById('fmt-more').hidden`, 5000);
  });
});
