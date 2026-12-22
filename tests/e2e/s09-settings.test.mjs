// S09 end-to-end suite: command palette, settings panel, shortcut customisation, window state, recent files,
// session reopen, the default-app banner, code block language hints, the own context menu and About,
// against the real release exe.
//
// These tests use the real keyboard and mouse (through the debugging port): leave the machine alone while they run.

import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import { fixture, launchApp, newProfileDir, setClipboard, sleep } from "./lib/app.mjs";

const apps = [];
// One app at a time (single instance): starting a test's app ends the previous one.
const start = async (opts = {}) => {
  for (const old of apps) await old.close();
  const a = await launchApp(opts);
  apps.push(a);
  await a.waitFor(`document.visibilityState === 'visible'`);
  await a.waitFor(`!!(window.__mdtiger && window.__mdtiger.workspace)`);
  await a.focusWindow();
  return a;
};

const sel = (id) => `[id=${JSON.stringify(id)}]`;
const E = (app, js) => app.eval(js);
const ws = `window.__mdtiger.workspace`;
const text = (app) => E(app, `${ws}.active.text`);
const setMode = (app, mode) => E(app, `${ws}.setMode(${ws}.active, ${JSON.stringify(mode)})`);
const select = (app, anchor, head) =>
  E(app, `(() => { const v = ${ws}.active.view; v.dispatch({ selection: { anchor: ${anchor}, head: ${head} } }); v.focus(); })()`);
const press = (app, selector) => E(app, `document.querySelector(${JSON.stringify(selector)}).click()`);
const exists = (app, selector) => E(app, `!!document.querySelector(${JSON.stringify(selector)})`);
const fileIn = (app, name) => join(app.profile, name);
const readJson = (path) => {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return undefined;
  }
};
/** Polls a JSON file in the profile until `pred(content)` holds. */
const waitJson = async (app, name, pred, what, ms = 8000) => {
  const deadline = Date.now() + ms;
  let last;
  while (Date.now() < deadline) {
    last = readJson(fileIn(app, name));
    if (last !== undefined && pred(last)) return last;
    await sleep(100);
  }
  assert.fail(`${name} never became: ${what} (last: ${JSON.stringify(last)})`);
};
/** A copy of a fixture under its own name, so several tabs can have distinct files. */
const copyAs = (fixtureName, as) => {
  const src = fixture(fixtureName);
  const dst = join(dirname(src), as);
  copyFileSync(src, dst);
  return dst;
};
/** Dispatches a synthetic contextmenu event and says whether the page cancelled it (so no built-in menu would show). */
const contextmenuPrevented = (app, selector) =>
  E(
    app,
    `(() => { const el = document.querySelector(${JSON.stringify(selector)}); const r = el.getBoundingClientRect();
      const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 3, clientY: r.top + 3, button: 2 });
      el.dispatchEvent(ev); document.getElementById('context-menu')?.remove(); return ev.defaultPrevented; })()`,
  );
const rightClick = async (app, x, y, modifiers = 0) => {
  await app.focusWindow();
  await app.cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, modifiers });
  await app.cdp("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "right", buttons: 2, clickCount: 1, modifiers });
  await app.cdp("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "right", buttons: 0, clickCount: 1, modifiers });
};
const centerOf = (app, selector) =>
  E(app, `(() => { const e = document.querySelector(${JSON.stringify(selector)}); e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.left + Math.min(r.width / 2, 40), y: r.top + r.height / 2 }; })()`);

describe("S09 settings, palette and integration", () => {
  after(async () => {
    for (const a of apps) await a.close();
  });

  it("1. the palette lists the commands with their shortcuts; `bold` finds Bold first and Enter runs it", async () => {
    const app = await start({ files: [fixture("plain.md")] });
    await app.waitFor(`!!${ws}.active`);
    await setMode(app, "source");
    await select(app, 0, 7);
    await app.key("Ctrl+Shift+P");
    await app.waitFor(`!!document.getElementById('palette-input') && document.activeElement.id === 'palette-input'`);
    const rows = await E(app, `document.querySelectorAll('.palette-item').length`);
    assert.ok(rows > 40, `all commands are listed (${rows})`);
    const bold = await E(app, `(() => { const r = document.querySelector('.palette-item[data-command="format.bold"]'); return r && { label: r.querySelector('.palette-label').textContent, shortcut: r.querySelector('.palette-shortcut')?.textContent, disabled: r.classList.contains('disabled') }; })()`);
    assert.deepEqual(bold, { label: "Bold", shortcut: "Ctrl+B", disabled: false });
    await app.type("bold");
    await app.waitFor(`document.querySelector('.palette-item')?.dataset.command === 'format.bold'`);
    assert.equal(await E(app, `document.querySelector('.palette-item[aria-selected="true"]').dataset.command`), "format.bold");
    await app.key("Enter");
    await app.waitFor(`!document.getElementById('palette')`);
    await app.waitFor(`${ws}.active.text.startsWith('**')`);
    assert.ok((await text(app)).startsWith('**# Plain**'), await text(app));
    // Focus is back in the editor.
    assert.ok(await E(app, `document.activeElement.closest('.cm-editor') !== null`));
  });

  it("1b. Up/Down move, Escape closes and returns the focus, F1 opens it too; greyed commands show why", async () => {
    const app = await start({ files: [fixture("plain.md")] });
    await app.waitFor(`!!${ws}.active`);
    // Rendered mode: formatting is unavailable and the palette says why.
    await app.key("F1");
    await app.waitFor(`!!document.getElementById('palette')`);
    const row = await E(app, `(() => { const r = document.querySelector('.palette-item[data-command="format.bold"]'); return { off: r.classList.contains('disabled'), why: r.querySelector('.palette-reason')?.textContent }; })()`);
    assert.equal(row.off, true);
    assert.match(row.why, /Source, Split or Live/);
    await app.key("ArrowDown");
    assert.equal(await E(app, `document.querySelector('.palette-item[aria-selected="true"]').id`), "palette-item-1");
    await app.key("ArrowUp");
    assert.equal(await E(app, `document.querySelector('.palette-item[aria-selected="true"]').id`), "palette-item-0");
    // Enter on a greyed entry does nothing and keeps the palette open.
    await app.type("bold");
    await app.waitFor(`document.querySelector('.palette-item')?.dataset.command === 'format.bold'`);
    await app.key("Enter");
    await sleep(200);
    assert.ok(await exists(app, "#palette"));
    await app.key("Escape");
    await app.waitFor(`!document.getElementById('palette')`);
    assert.ok(await E(app, `document.activeElement.closest('.rendered-pane') !== null || document.activeElement === document.body`));
    // Recently used commands come first.
    await app.key("Ctrl+Shift+P");
    await app.waitFor(`!!document.getElementById('palette')`);
    await app.type("split");
    await app.waitFor(`document.querySelector('.palette-item')?.dataset.command === 'view.split'`);
    await app.key("Enter");
    await app.waitFor(`${ws}.active.mode === 'split'`);
    await app.key("Ctrl+Shift+P");
    await app.waitFor(`!!document.getElementById('palette')`);
    assert.equal(await E(app, `document.querySelector('.palette-item').dataset.command`), "view.split");
    await app.key("Escape");
  });

  it("2. Ctrl+, opens the settings panel; theme and font size apply live and reach settings.json", async () => {
    const app = await start({ files: [fixture("plain.md")] });
    await app.waitFor(`!!${ws}.active`);
    await app.key("Ctrl+,");
    await app.waitFor(`!!document.getElementById('settings')`);
    for (const id of ["set-theme", "set-style", "set-font-body", "set-font-mono", "set-font-size", "set-content-width", "set-width-mode", "set-zoom"]) {
      assert.ok(await exists(app, sel(id)), `Appearance has #${id}`);
    }
    await E(app, `(() => { const s = document.getElementById('set-theme'); s.value = 'dark'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await app.waitFor(`document.documentElement.dataset.theme === 'dark'`);
    await E(app, `(() => { const i = document.getElementById('set-font-size'); i.value = '20'; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await app.waitFor(`getComputedStyle(document.querySelector('.rendered-doc')).fontSize === '20px'`);
    await E(app, `(() => { const s = document.getElementById('set-width-mode'); s.value = 'full'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await app.waitFor(`document.querySelector('.rendered-pane').dataset.widthMode === 'full'`);
    await E(app, `(() => { const i = document.getElementById('set-zoom'); i.value = '150'; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await app.waitFor(`window.__mdtiger.settings.get('zoom') === 150`);
    const saved = await waitJson(app, "settings.json", (s) => s.theme === "dark" && s["font.size"] === 20 && s["content.widthMode"] === "full", "theme dark, font.size 20, width full");
    assert.equal(saved.zoom, 150);
    // The panel follows later changes of a setting (Escape closes it, focus goes back).
    await app.key("Escape");
    await app.waitFor(`!document.getElementById('settings')`);
    // Settings → Editor and Files hold their controls.
    await app.key("Ctrl+,");
    await app.waitFor(`!!document.getElementById('settings')`);
    await press(app, "#settings-nav-editor");
    for (const id of ["set-default-mode", "set-line-numbers", "set-code-wrap"]) assert.ok(await exists(app, sel(id)), id);
    await press(app, "#settings-nav-files");
    for (const id of ["set-session-reopen", "set-recent-max"]) assert.ok(await exists(app, sel(id)), id);
    await press(app, "#settings-nav-system");
    for (const id of ["set-default-ask", "set-open-settings", "set-open-styles", "set-open-logs"]) assert.ok(await exists(app, sel(id)), id);
    // Line numbers apply to the open tab at once.
    await press(app, "#settings-nav-editor");
    await E(app, `(() => { const c = document.getElementById('set-line-numbers'); c.checked = true; c.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await app.waitFor(`!!${ws}.active.view.dom.querySelector('.cm-lineNumbers')`);
    // Open settings file / styles folder / logs go through the opener.
    await press(app, "#settings-nav-system");
    await press(app, "#set-open-settings");
    await app.waitFor(`window.__mdtiger.opened.some((o) => o.kind === 'path' && /settings\\.json$/.test(o.target))`);
    await press(app, "#set-open-logs");
    await app.waitFor(`window.__mdtiger.opened.some((o) => o.kind === 'path' && /logs$/.test(o.target))`);
  });

  it("3. rebinding Bold: the new key works, the old one does not; a conflict is reported; reset restores it", async () => {
    const app = await start({ files: [fixture("plain.md")] });
    await app.waitFor(`!!${ws}.active`);
    await setMode(app, "source");
    await select(app, 2, 6);
    await app.key("Ctrl+,");
    await app.waitFor(`!!document.getElementById('settings')`);
    await press(app, "#settings-nav-keys");
    await E(app, `(() => { const f = document.getElementById('keys-filter'); f.value = 'bold'; f.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    const cell = `[id="key-cell-format.bold"]`;
    await app.waitFor(`document.querySelector('${cell}')?.textContent === 'Ctrl+B'`);
    // A conflict first: Ctrl+I belongs to Italic.
    await app.click(cell);
    await app.waitFor(`document.querySelector('${cell}').classList.contains('recording')`);
    await app.key("Ctrl+I");
    await app.waitFor(`/Already used by Italic/.test(document.querySelector('.key-row[data-command="format.bold"] .key-message')?.textContent ?? '')`);
    // Enter does not save a conflicting shortcut.
    await app.key("Enter");
    await sleep(150);
    assert.deepEqual(await E(app, `window.__mdtiger.settings.get('keys')`), {});
    // A refused combination (Ctrl+Alt is AltGr) gets a hint.
    await app.key("Ctrl+Alt+B");
    await app.waitFor(`/AltGr/.test(document.querySelector('.key-message')?.textContent ?? '')`);
    // The real one: Ctrl+Shift+B, kept with Enter.
    await app.key("Ctrl+Shift+B");
    await app.waitFor(`document.querySelector('${cell}').textContent === 'Ctrl+Shift+B' && /Press Enter/.test(document.querySelector('.key-message')?.textContent ?? '')`);
    await app.key("Enter");
    await app.waitFor(`!document.querySelector('${cell}').classList.contains('recording')`);
    assert.deepEqual(await E(app, `window.__mdtiger.settings.get('keys')`), { "format.bold": "Mod-Shift-b" });
    await waitJson(app, "settings.json", (s) => s.keys?.["format.bold"] === "Mod-Shift-b", "keys.format.bold saved");
    // The first Escape of a recording only cancels it; with none running it closes the panel.
    await app.key("Escape");
    await app.waitFor(`!document.getElementById('settings')`);
    const before = await text(app);
    await app.key("Ctrl+B");
    await sleep(200);
    assert.equal(await text(app), before, "Ctrl+B no longer bolds");
    await app.key("Ctrl+Shift+B");
    await app.waitFor(`${ws}.active.text !== ${JSON.stringify(before)}`);
    assert.match(await text(app), /\*\*.+\*\*/);
    // Reset restores Ctrl+B.
    await E(app, `${ws}.active.view.dispatch({ changes: { from: 0, to: ${ws}.active.view.state.doc.length, insert: 'one two three' }, selection: { anchor: 4, head: 7 } })`);
    await app.key("Ctrl+,");
    await app.waitFor(`!!document.getElementById('settings')`);
    await press(app, "#settings-nav-keys");
    await E(app, `(() => { const f = document.getElementById('keys-filter'); f.value = 'bold'; f.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await app.waitFor(`!!document.querySelector('.key-row[data-command="format.bold"] .key-reset')`);
    await press(app, '.key-row[data-command="format.bold"] .key-reset');
    await app.waitFor(`document.querySelector('${cell}').textContent === 'Ctrl+B'`);
    assert.deepEqual(await E(app, `window.__mdtiger.settings.get('keys')`), {});
    await app.key("Escape");
    await app.waitFor(`!document.getElementById('settings')`);
    await app.key("Ctrl+B");
    await app.waitFor(`${ws}.active.text === 'one **two** three'`);
  });

  it("3b. the width cycle has no default shortcut and can be bound; a typed-character binding (Alt+0) is recorded as such", async () => {
    const app = await start({ files: [fixture("plain.md")] });
    await app.waitFor(`!!${ws}.active`);
    assert.equal(await E(app, `window.__mdtiger.commands.shortcutOf('view.width.cycle') ?? null`), null);
    await app.key("Ctrl+,");
    await app.waitFor(`!!document.getElementById('settings')`);
    await press(app, "#settings-nav-keys");
    await E(app, `(() => { const f = document.getElementById('keys-filter'); f.value = 'cycle rendered'; f.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    const cell = `[id="key-cell-view.width.cycle"]`;
    await app.waitFor(`document.querySelector('${cell}')?.textContent === 'Not set'`);
    await app.click(cell);
    await app.key("Alt+W");
    await app.key("Enter");
    await app.waitFor(`window.__mdtiger.settings.get('keys')['view.width.cycle'] === 'Alt-w'`);
    // The Hungarian 0 key (code Backquote, types "0") with Alt is recorded as Alt-@0, and the layout's other keys never offer Ctrl+Alt.
    await E(app, `(() => { const f = document.getElementById('keys-filter'); f.value = 'paragraph'; f.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await app.waitFor(`document.querySelector('[id="key-cell-format.paragraph"]')?.textContent === 'Alt+0'`);
    await app.click(`[id="key-cell-format.paragraph"]`);
    await app.cdp("Input.dispatchKeyEvent", { type: "keyDown", modifiers: 1, key: "0", code: "Backquote", windowsVirtualKeyCode: 48 });
    await app.cdp("Input.dispatchKeyEvent", { type: "keyUp", modifiers: 1, key: "0", code: "Backquote", windowsVirtualKeyCode: 48 });
    await app.waitFor(`/Press Enter/.test(document.querySelector('.key-message')?.textContent ?? '')`);
    assert.equal(await E(app, `document.querySelector('[id="key-cell-format.paragraph"]').textContent`), "Alt+0");
    await app.key("Escape");
    await app.key("Escape");
    await app.waitFor(`!document.getElementById('settings')`);
    await app.key("Alt+W");
    await app.waitFor(`document.querySelector('.rendered-pane').dataset.widthMode === 'tables'`);
  });

  it("4. editing settings.json on disk applies without a restart; a half-typed file changes nothing and is not renamed", async () => {
    const app = await start({ files: [fixture("plain.md")] });
    await app.waitFor(`!!${ws}.active`);
    await E(app, `window.__mdtiger.settings.set('zoom', 110)`);
    await waitJson(app, "settings.json", (s) => s.zoom === 110, "zoom saved");
    await sleep(1300);
    const path = fileIn(app, "settings.json");
    writeFileSync(path, JSON.stringify({ theme: "dark", zoom: 125, keys: { "format.bold": "Mod-Shift-b" } }));
    await app.waitFor(`document.documentElement.dataset.theme === 'dark' && window.__mdtiger.settings.get('zoom') === 125`, 6000);
    assert.equal(await E(app, `window.__mdtiger.commands.shortcutOf('format.bold')`), "Mod-Shift-b");
    // Broken JSON: the app keeps what it has, the file stays where it is.
    writeFileSync(path, `{ "theme": "li`);
    await sleep(2500);
    assert.equal(await E(app, `window.__mdtiger.settings.get('theme')`), "dark");
    assert.ok(existsSync(path), "settings.json is still there");
    assert.ok(!existsSync(path + ".bad"), "and was not renamed");
    // An invalid value falls back for that key only, and nothing is rewritten.
    writeFileSync(path, JSON.stringify({ theme: "light", zoom: 999 }));
    await app.waitFor(`document.documentElement.dataset.theme === 'light'`, 6000);
    assert.equal(await E(app, `window.__mdtiger.settings.get('zoom')`), 100);
    assert.equal(readJson(path).zoom, 999, "the file keeps what the user wrote");
    assert.equal(await E(app, `window.__mdtiger.commands.shortcutOf('format.bold')`), "Mod-b");
  });

  it("5. recent files: the app menu lists them, newest first; a missing one is greyed and removed when clicked", async () => {
    const a = copyAs("plain.md", "recent-a.md");
    const b = copyAs("rich.md", "recent-b.md");
    const c = copyAs("tables.md", "recent-c.md");
    let app = await start({ files: [a, b, c], settings: { "session.reopen": false } });
    await app.waitFor(`${ws}.docs.length === 3`);
    const st = await waitJson(app, "state.json", (s) => s.recent?.length === 3, "three recent files");
    assert.deepEqual(st.recent, [c, b, a]);
    app = await start({ profile: app.profile });
    await sleep(800);
    assert.equal(await E(app, `${ws}.docs.length`), 0, "session.reopen is off: nothing reopens");
    rmSync(b);
    await press(app, "#app-menu-button");
    await app.waitFor(`!!document.getElementById('app-menu-recent-2')`);
    const items = await E(app, `[...document.querySelectorAll('#app-menu [id^="app-menu-recent-"]')].map((e) => e.querySelector('.menu-label').textContent + (e.classList.contains('menu-missing') ? ' (missing)' : ''))`);
    assert.deepEqual(items, ["recent-c.md", "recent-b.md (missing)", "recent-a.md", "Clear list"]);
    await press(app, "#app-menu-recent-1");
    await app.waitFor(`window.__mdtiger.state.recent.length === 2`);
    assert.match(await E(app, `document.getElementById('status').textContent`), /not found/i);
    assert.equal(await E(app, `${ws}.docs.length`), 0);
    // A good one opens in a tab.
    await press(app, "#app-menu-button");
    await app.waitFor(`!!document.getElementById('app-menu-recent-0')`);
    await press(app, "#app-menu-recent-0");
    await app.waitFor(`${ws}.docs.length === 1 && ${ws}.active.path === ${JSON.stringify(c)}`);
    // Clear list.
    await press(app, "#app-menu-button");
    await app.waitFor(`!!document.getElementById('app-menu-recent-clear')`);
    await press(app, "#app-menu-recent-clear");
    await app.waitFor(`window.__mdtiger.state.recent.length === 0`);
    await waitJson(app, "state.json", (s) => s.recent.length === 0, "recent cleared");
  });

  it("6. session reopen: the same tabs, order, active tab and modes; files that are gone are skipped; file arguments win", async () => {
    const a = copyAs("plain.md", "sess-a.md");
    const b = copyAs("rich.md", "sess-b.md");
    const c = copyAs("tables.md", "sess-c.md");
    let app = await start({ files: [a, b, c] });
    await app.waitFor(`${ws}.docs.length === 3`);
    await E(app, `(() => { const w = ${ws}; w.setMode(w.docs[0], 'split'); w.setMode(w.docs[1], 'source'); w.setMode(w.docs[2], 'rendered'); w.activate(w.docs[1].id); })()`);
    await waitJson(app, "state.json", (s) => s.session?.tabs?.length === 3 && s.session.tabs[0].mode === "split" && s.session.tabs[1].mode === "source" && s.session.active === s.session.tabs[1].id, "session saved");
    app = await start({ profile: app.profile });
    await app.waitFor(`${ws}.docs.length === 3`);
    await E(app, `${ws}.restored`);
    const got = await E(app, `${ws}.snapshot().map((d) => ({ path: d.path, mode: d.mode, active: d.active }))`);
    assert.deepEqual(got, [
      { path: a, mode: "split", active: false },
      { path: b, mode: "source", active: true },
      { path: c, mode: "rendered", active: false },
    ]);
    // The window showed the active tab: its editor is there.
    assert.ok(await E(app, `!!document.querySelector('#pane-source .cm-editor')`));
    await waitJson(app, "state.json", (s) => s.session?.tabs?.length === 3, "session still stored");

    // A file that no longer exists is skipped without a word.
    rmSync(c);
    app = await start({ profile: app.profile });
    await app.waitFor(`${ws}.docs.length === 2`);
    await E(app, `${ws}.restored`);
    assert.deepEqual(await E(app, `${ws}.snapshot().map((d) => d.path)`), [a, b]);
    assert.equal(await E(app, `document.getElementById('status').textContent`), "");
    assert.match(app.log(), /session: skipping .*sess-c\.md/);

    // With a file argument only that file opens.
    const d = copyAs("linked.md", "sess-d.md");
    app = await start({ profile: app.profile, files: [d] });
    await app.waitFor(`${ws}.docs.length === 1`);
    await sleep(500);
    assert.deepEqual(await E(app, `${ws}.snapshot().map((x) => x.path)`), [d]);
  });

  it("6b. defaultMode `last` opens new tabs in the mode used last; Ctrl+N still never opens in Rendered", async () => {
    const a = copyAs("plain.md", "last-a.md");
    const b = copyAs("rich.md", "last-b.md");
    const app = await start({ files: [a], settings: { defaultMode: "last", "session.reopen": false } });
    await app.waitFor(`${ws}.docs.length === 1`);
    assert.equal(await E(app, `${ws}.active.mode`), "rendered");
    await E(app, `${ws}.setMode(${ws}.active, 'source')`);
    await E(app, `${ws}.open(${JSON.stringify(b)}).then(() => true)`);
    await app.waitFor(`${ws}.docs.length === 2`);
    assert.equal(await E(app, `${ws}.active.mode`), "source");
    await E(app, `${ws}.setMode(${ws}.active, 'rendered')`);
    await app.key("Ctrl+N");
    await app.waitFor(`${ws}.docs.length === 3`);
    assert.equal(await E(app, `${ws}.active.mode`), "split", "a new empty document opens in Split when the last mode is Rendered");
    await waitJson(app, "state.json", (s) => s.lastMode === "rendered", "lastMode saved");
    // Restart: the last mode is remembered.
    const again = await start({ profile: app.profile, files: [a] });
    await again.waitFor(`${ws}.docs.length === 1`);
    assert.equal(await E(again, `${ws}.active.mode`), "rendered");
  });

  it("7. window state: bounds and maximised state come back after a restart; an off-screen position is corrected", async () => {
    let app = await start({ files: [fixture("plain.md")] });
    const invoke = (cmd, args = {}) => E(app, `window.__TAURI_INTERNALS__.invoke(${JSON.stringify(cmd)}, ${JSON.stringify(args)})`);
    await invoke("test_set_window", { x: 60, y: 50, width: 1000, height: 700, maximized: false });
    await waitJson(app, "window.json", (w) => w.width === 1000 && w.height === 700 && w.x === 60 && w.y === 50 && w.maximized === false, "bounds saved");
    app = await start({ profile: app.profile, files: [fixture("plain.md")] });
    const got = await E(app, `window.__TAURI_INTERNALS__.invoke('test_get_window')`);
    assert.deepEqual(got, { x: 60, y: 50, width: 1000, height: 700, maximized: false });
    // Maximised: remembered together with the normal bounds.
    await E(app, `window.__TAURI_INTERNALS__.invoke('test_set_window', { x: 60, y: 50, width: 1000, height: 700, maximized: true })`);
    await waitJson(app, "window.json", (w) => w.maximized === true && w.width === 1000, "maximised saved");
    app = await start({ profile: app.profile, files: [fixture("plain.md")] });
    const max = await E(app, `window.__TAURI_INTERNALS__.invoke('test_get_window')`);
    assert.equal(max.maximized, true);
    // A saved position that no monitor shows is replaced by the centre of the primary monitor.
    await app.close();
    writeFileSync(fileIn(app, "window.json"), JSON.stringify({ x: -30000, y: -30000, width: 900, height: 600, maximized: false }));
    app = await start({ profile: app.profile, files: [fixture("plain.md")] });
    const fixed = await E(app, `window.__TAURI_INTERNALS__.invoke('test_get_window')`);
    assert.ok(fixed.x > -400 && fixed.y > -100, `moved onto a monitor: ${JSON.stringify(fixed)}`);
    assert.equal(fixed.width, 900);
  });

  it("8. default-app banner: shown when MdTiger is not the default; Not now hides it; Don't ask again persists", async () => {
    let app = await start({ files: [fixture("plain.md")], env: { MDTIGER_TEST_DEFAULT_APP: "0" } });
    await app.waitFor(`!!${ws}.active`);
    assert.ok(!(await exists(app, "#app-banner")), "not at once: the check waits 3 s");
    await app.waitFor(`!!document.getElementById('app-banner')`, 8000);
    assert.match(await E(app, `document.getElementById('app-banner-text').textContent`), /default app for Markdown/);
    for (const id of ["default-make", "default-later", "default-never"]) assert.ok(await exists(app, sel(id)), id);
    await press(app, "#default-later");
    await app.waitFor(`!document.getElementById('app-banner')`);
    assert.equal(await E(app, `window.__mdtiger.settings.get('defaultApp.ask')`), true);
    // Make default… hides it and says what to pick.
    app = await start({ profile: app.profile, files: [fixture("plain.md")], env: { MDTIGER_TEST_DEFAULT_APP: "0" } });
    await app.waitFor(`!!document.getElementById('app-banner')`, 8000);
    await press(app, "#default-make");
    await app.waitFor(`!document.getElementById('app-banner') && /choose MdTiger/.test(document.getElementById('toast')?.textContent ?? '')`);
    await app.waitForLog(/Default apps page is not opened/);
    // Don't ask again.
    app = await start({ profile: app.profile, files: [fixture("plain.md")], env: { MDTIGER_TEST_DEFAULT_APP: "0" } });
    await app.waitFor(`!!document.getElementById('app-banner')`, 8000);
    await press(app, "#default-never");
    await app.waitFor(`!document.getElementById('app-banner')`);
    await waitJson(app, "settings.json", (s) => s["defaultApp.ask"] === false, "ask=false saved");
    app = await start({ profile: app.profile, files: [fixture("plain.md")], env: { MDTIGER_TEST_DEFAULT_APP: "0" } });
    await app.waitFor(`!!${ws}.active`);
    await sleep(4500);
    assert.ok(!(await exists(app, "#app-banner")), "stays away after Don't ask again");
    // Is the default: no banner either.
    app = await start({ files: [fixture("plain.md")], env: { MDTIGER_TEST_DEFAULT_APP: "1" } });
    await app.waitFor(`!!${ws}.active`);
    await sleep(4500);
    assert.ok(!(await exists(app, "#app-banner")));
  });

  it("9. fence language hints: `cs` offers C#, Enter inserts csharp, the block highlights; unknown tags are marked", async () => {
    const app = await start({ files: [fixture("plain.md")] });
    await app.waitFor(`!!${ws}.active`);
    await setMode(app, "source");
    await E(app, `(() => { const v = ${ws}.active.view; v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: 'Intro\\n\\n' }, selection: { anchor: 7 } }); v.focus(); })()`);
    await app.type("```");
    await app.waitFor(`!!document.querySelector('.cm-tooltip-autocomplete')`);
    assert.ok((await E(app, `document.querySelectorAll('.cm-tooltip-autocomplete li').length`)) > 20, "the full list opens straight after the fence");
    await app.type("cs");
    await app.waitFor(`document.querySelector('.cm-tooltip-autocomplete li')?.textContent.startsWith('csharp')`);
    const first = await E(app, `document.querySelector('.cm-tooltip-autocomplete li').textContent`);
    assert.match(first, /csharp.*C#.*also.*cs/);
    await app.key("Enter");
    await app.waitFor(`${ws}.active.text.endsWith('\`\`\`csharp')`);
    assert.ok(!(await exists(app, ".cm-tooltip-autocomplete")));
    // Finish the block and look at it in Split.
    await E(app, `(() => { const v = ${ws}.active.view; const n = v.state.doc.length; v.dispatch({ changes: { from: n, insert: '\\nint x = 1;\\n\`\`\`\\n' } }); })()`);
    await setMode(app, "split");
    await app.waitFor(`!!document.querySelector('.rendered-doc .code-block[data-lang="csharp"][data-hl="done"] code span[class^="tok-"]')`, 10000);
    assert.ok(!(await exists(app, ".cm-unknown-lang")), "csharp is known");

    // Unknown tag: dotted underline with the tooltip; mermaid and known tags are fine.
    await E(app, `(() => { const v = ${ws}.active.view; v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: '\`\`\`klingon\\nx\\n\`\`\`\\n\\n\`\`\`mermaid\\ngraph TD\\nA-->B\\n\`\`\`\\n\\n\`\`\`js\\n1\\n\`\`\`\\n' } }); })()`);
    await app.waitFor(`document.querySelectorAll('.cm-unknown-lang').length === 1`);
    assert.equal(await E(app, `document.querySelector('.cm-unknown-lang').textContent`), "klingon");
    assert.equal(await E(app, `document.querySelector('.cm-unknown-lang').title`), "Unknown language: no highlighting");
    assert.equal(await E(app, `getComputedStyle(document.querySelector('.cm-unknown-lang')).textDecorationStyle`), "dotted");
  });

  it("9b. the Code block command opens the list right away; Escape closes it and Ctrl+Space opens it again", async () => {
    const app = await start({ files: [fixture("plain.md")] });
    await app.waitFor(`!!${ws}.active`);
    await setMode(app, "source");
    await E(app, `(() => { const v = ${ws}.active.view; v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: '' } }); v.focus(); })()`);
    await app.key("Ctrl+Shift+K");
    await app.waitFor(`${ws}.active.text === '\`\`\`\\n\`\`\`' || ${ws}.active.text.startsWith('\`\`\`')`);
    await app.waitFor(`!!document.querySelector('.cm-tooltip-autocomplete')`);
    await app.key("Escape");
    await app.waitFor(`!document.querySelector('.cm-tooltip-autocomplete')`);
    await app.key("Ctrl+Space");
    await app.waitFor(`!!document.querySelector('.cm-tooltip-autocomplete')`);
    await app.type("pow");
    await app.waitFor(`document.querySelector('.cm-tooltip-autocomplete li')?.textContent.startsWith('powershell')`);
    await app.key("Tab");
    await app.waitFor(`${ws}.active.text.startsWith('\`\`\`powershell')`);
    // Tab with no list open still indents/outdents as before (it must not be swallowed or move the focus).
    assert.ok(await E(app, `document.activeElement.closest('.cm-editor') !== null`));
  });

  it("10. context menu: no built-in menu anywhere; link in Rendered; table in Source; Escape returns the focus", async () => {
    const rich = copyAs("rich.md", "ctx-rich.md");
    const app = await start({ files: [rich] });
    await app.waitFor(`!!document.querySelector('.rendered-doc a[href^="https://example.com"]')`);
    // Every spot cancels the built-in menu.
    for (const s of ["#toolbar", "#tabs", "#status", ".rendered-doc p", "#app-menu-button", ".rendered-doc"]) assert.equal(await contextmenuPrevented(app, s), true, `${s} is cancelled`);
    // A right-click on a link in Rendered shows the own menu.
    const link = `.rendered-doc a[href^="https://example.com"]`;
    const p = await centerOf(app, link);
    await rightClick(app, p.x, p.y);
    await app.waitFor(`!!document.getElementById('context-menu')`);
    const labels = await E(app, `[...document.querySelectorAll('#context-menu .ctx-item')].map((b) => b.querySelector('.menu-label').textContent)`);
    assert.deepEqual(labels, ["Open link", "Copy link address", "Select all"]);
    await press(app, "#ctx-link-open");
    await app.waitFor(`window.__mdtiger.opened.some((o) => o.kind === 'url' && o.target === 'https://example.com/page?x=1')`);
    assert.ok(!(await exists(app, "#context-menu")), "the menu closes after a choice");
    await rightClick(app, p.x, p.y);
    await app.waitFor(`!!document.getElementById('context-menu')`);
    await press(app, "#ctx-link-copy");
    await app.waitFor(`!document.getElementById('context-menu')`);
    await sleep(300);
    assert.equal(app.clipboard().text, "https://example.com/page?x=1");
    // A local link copies the absolute path.
    const local = `.rendered-doc a[href="report.pdf"]`;
    const lp = await centerOf(app, local);
    await rightClick(app, lp.x, lp.y);
    await app.waitFor(`!!document.getElementById('ctx-link-copy')`);
    await press(app, "#ctx-link-copy");
    await sleep(300);
    assert.equal(app.clipboard().text, join(dirname(rich), "report.pdf"));
    // Selected text in Rendered: Copy appears.
    await E(app, `(() => { const r = document.createRange(); r.selectNodeContents(document.querySelector('.rendered-doc h1')); const s = getSelection(); s.removeAllRanges(); s.addRange(r); })()`);
    const hp = await centerOf(app, ".rendered-doc h1");
    await rightClick(app, hp.x, hp.y);
    await app.waitFor(`!!document.getElementById('context-menu')`);
    assert.deepEqual(await E(app, `[...document.querySelectorAll('#context-menu .ctx-item')].map((b) => b.querySelector('.menu-label').textContent)`), ["Copy", "Select all"]);
    await app.key("Escape");
    await app.waitFor(`!document.getElementById('context-menu')`);
    // Code block: Copy code.
    const cp = await centerOf(app, ".rendered-doc .code-block pre");
    await rightClick(app, cp.x, cp.y);
    await app.waitFor(`!!document.getElementById('ctx-code-copy')`);
    await press(app, "#ctx-code-copy");
    await sleep(300);
    assert.match(app.clipboard().text, /^function demo\(\) \{/);
  });

  it("10b. context menu in Source: editor entries, Standardize table inside a table, Paste, cursor moves to the click, Escape returns the focus", async () => {
    const t = copyAs("tables.md", "ctx-tables.md");
    const app = await start({ files: [t] });
    await app.waitFor(`!!${ws}.active`);
    await setMode(app, "source");
    await app.waitFor(`!!document.querySelector('.cm-line')`);
    // Right-click a line of the first table: the cursor goes there, the menu offers Standardize table.
    const pos = await E(app, `${ws}.active.text.indexOf('| longer cell')`);
    const at = await E(app, `(() => { const v = ${ws}.active.view; v.dispatch({ selection: { anchor: 0 } }); const c = v.coordsAtPos(${pos} + 4); return { x: c.left + 2, y: (c.top + c.bottom) / 2 }; })()`);
    const before = await text(app);
    await rightClick(app, at.x, at.y);
    await app.waitFor(`!!document.getElementById('context-menu')`);
    assert.equal(await E(app, `${ws}.active.view.state.selection.main.head`) > pos, true, "the cursor moved to the click");
    const labels = await E(app, `[...document.querySelectorAll('#context-menu .ctx-item')].map((b) => b.querySelector('.menu-label').textContent + (b.disabled ? ' (off)' : ''))`);
    // S17 added the row and column edits before Standardize table.
    assert.deepEqual(labels, ["Cut (off)", "Copy (off)", "Paste", "Select all", "Insert row below", "Insert column right", "Delete row", "Delete column", "Standardize table"]);
    // Escape closes it and the focus is in the editor again.
    await app.key("Escape");
    await app.waitFor(`!document.getElementById('context-menu')`);
    assert.ok(await E(app, `document.activeElement.closest('.cm-editor') !== null`));
    // Keyboard: Shift+F10 opens it at the cursor; Down + Enter chooses.
    await app.key("Shift+F10");
    await app.waitFor(`!!document.getElementById('context-menu')`);
    // The enabled entries are Paste, Select all, the four table edits and Standardize table: the seventh is the last.
    for (let i = 0; i < 7; i++) await app.key("ArrowDown");
    assert.equal(await E(app, `document.querySelector("#context-menu .ctx-item.active")?.id`), "ctx-standardize-table");
    await app.key("Enter");
    await app.waitFor(`${ws}.active.text !== ${JSON.stringify(before)}`);
    assert.ok(!(await exists(app, "#context-menu")));
    // Undo puts the table back: Standardize table was one transaction on the source.
    await app.key("Ctrl+Z");
    await app.waitFor(`${ws}.active.text === ${JSON.stringify(before)}`);
    // Select all and Paste from the menu.
    setClipboard("PASTED");
    await select(app, 0, 0);
    const lp = await E(app, `(() => { const c = ${ws}.active.view.coordsAtPos(0); return { x: c.left + 40, y: (c.top + c.bottom) / 2 }; })()`);
    await rightClick(app, lp.x, lp.y);
    await app.waitFor(`!!document.getElementById('context-menu')`);
    await press(app, "#ctx-paste");
    await app.waitFor(`${ws}.active.text.includes('PASTED')`, 4000);
    // Select all.
    const lp2 = await E(app, `(() => { const c = ${ws}.active.view.coordsAtPos(5); return { x: c.left + 2, y: (c.top + c.bottom) / 2 }; })()`);
    await rightClick(app, lp2.x, lp2.y);
    await app.waitFor(`!!document.getElementById('ctx-select-all')`);
    await press(app, "#ctx-select-all");
    await app.waitFor(`${ws}.active.view.state.selection.main.to === ${ws}.active.view.state.doc.length && ${ws}.active.view.state.selection.main.from === 0`);
    // A right click inside the selection keeps it.
    await rightClick(app, lp2.x, lp2.y);
    await app.waitFor(`!!document.getElementById('context-menu')`);
    assert.equal(await E(app, `${ws}.active.view.state.selection.main.from`), 0);
    assert.deepEqual(await E(app, `[...document.querySelectorAll('#context-menu .ctx-item')].map((b) => b.querySelector('.menu-label').textContent + (b.disabled ? ' (off)' : ''))`).then((l) => l.slice(0, 2)), ["Cut", "Copy"]);
    await app.key("Escape");
  });

  it("10c. the context menu also serves text fields, and it is closed by scrolling or a click elsewhere", async () => {
    const app = await start({ files: [fixture("plain.md")] });
    await app.waitFor(`!!${ws}.active`);
    await app.key("Ctrl+Shift+P");
    await app.waitFor(`!!document.getElementById('palette-input')`);
    await app.type("abc");
    const p = await centerOf(app, "#palette-input");
    await rightClick(app, p.x, p.y);
    await app.waitFor(`!!document.getElementById('context-menu')`);
    assert.deepEqual(await E(app, `[...document.querySelectorAll('#context-menu .ctx-item')].map((b) => b.querySelector('.menu-label').textContent)`), ["Cut", "Copy", "Paste", "Select all"]);
    await press(app, "#ctx-select-all");
    await app.waitFor(`document.getElementById('palette-input').selectionStart === 0 && document.getElementById('palette-input').selectionEnd === 3`);
    await app.key("Escape"); // closes the palette (no menu is open any more)
    await app.waitFor(`!document.getElementById('palette')`);
    // A click elsewhere closes an open menu.
    const hp = await centerOf(app, ".rendered-doc h1");
    await rightClick(app, hp.x, hp.y);
    await app.waitFor(`!!document.getElementById('context-menu')`);
    await app.click("#status");
    await app.waitFor(`!document.getElementById('context-menu')`);
  });

  it("11. About: version, licence, repository link, WebView2 version, log folder", async () => {
    const app = await start({ files: [fixture("plain.md")] });
    await app.waitFor(`!!${ws}.active`);
    await press(app, "#app-menu-button");
    await app.waitFor(`!!document.getElementById('app-menu-app.about')`);
    await press(app, "[id='app-menu-app.about']");
    await app.waitFor(`!!document.getElementById('about')`);
    assert.match(await E(app, `document.getElementById('about-version').textContent`), /^Version \d+\.\d+\.\d+/);
    assert.match(await E(app, `document.getElementById('about-license').textContent`), /MIT/);
    assert.match(await E(app, `document.getElementById('about-webview').textContent`), /WebView2 \d+\./);
    assert.ok(await E(app, `document.querySelector('#about img').naturalWidth > 0`));
    await press(app, "#about-repo");
    await app.waitFor(`window.__mdtiger.opened.some((o) => o.kind === 'url' && o.target === 'https://github.com/laszloban/MdTiger')`);
    await press(app, "#about-logs");
    await app.waitFor(`window.__mdtiger.opened.some((o) => o.kind === 'path' && /logs$/.test(o.target))`);
    await app.key("Escape");
    await app.waitFor(`!document.getElementById('about')`);
  });

  it("12. the app menu holds Settings, Command palette and the recent list; the palette finds the S08 commands with no shortcut", async () => {
    const app = await start({ files: [fixture("plain.md")] });
    await app.waitFor(`!!${ws}.active`);
    await press(app, "#app-menu-button");
    await app.waitFor(`!!document.getElementById('app-menu-settings.open')`);
    assert.equal(await E(app, `document.querySelector("[id='app-menu-settings.open'] .menu-shortcut").textContent`), "Ctrl+,");
    assert.equal(await E(app, `document.querySelector("[id='app-menu-palette.open'] .menu-shortcut").textContent`), "Ctrl+Shift+P");
    await app.key("Escape");
    await app.key("Ctrl+Shift+P");
    await app.waitFor(`!!document.getElementById('palette-input')`);
    await app.type("cycle rendered");
    await app.waitFor(`document.querySelector('.palette-item')?.dataset.command === 'view.width.cycle'`);
    assert.equal(await E(app, `document.querySelector('.palette-item .palette-shortcut')`), null);
    await app.key("Escape");
  });
  // ---------------------------------------------------------------- verification follow-ups (2026-12-02)

  it("13. context-menu Paste works in Source, in Split and in text fields, as one undo step", async () => {
    const t = copyAs("plain.md", "paste-doc.md");
    const app = await start({ files: [t] });
    await app.waitFor(`!!${ws}.active`);
    for (const mode of ["source", "split"]) {
      await setMode(app, mode);
      await E(app, `(() => { const v = ${ws}.active.view; v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: 'alpha beta\\n' }, selection: { anchor: 5 } }); v.focus(); })()`);
      setClipboard(`PASTED-${mode}`);
      const at = await E(app, `(() => { const c = ${ws}.active.view.coordsAtPos(5); return { x: c.left + 1, y: (c.top + c.bottom) / 2 }; })()`);
      await rightClick(app, at.x, at.y);
      await app.waitFor(`!!document.getElementById('ctx-paste') && !document.getElementById('ctx-paste').disabled`);
      await press(app, "#ctx-paste");
      await app.waitFor(`${ws}.active.text.includes('PASTED-${mode}')`, 4000);
      assert.equal(await text(app), `alphaPASTED-${mode} beta\n`);
      assert.equal(await E(app, `document.getElementById('status').textContent.includes('Paste is not available')`), false);
      // One undo step takes it away again.
      await app.key("Ctrl+Z");
      await app.waitFor(`${ws}.active.text === 'alpha beta\\n'`);
    }
    // Text fields: the palette input and the shortcut filter in Settings.
    setClipboard("fieldtext");
    await app.key("Ctrl+Shift+P");
    await app.waitFor(`!!document.getElementById('palette-input')`);
    let p = await centerOf(app, "#palette-input");
    await rightClick(app, p.x, p.y);
    await app.waitFor(`!!document.getElementById('ctx-paste')`);
    await press(app, "#ctx-paste");
    await app.waitFor(`document.getElementById('palette-input').value === 'fieldtext'`, 4000);
    await app.key("Escape");
    await app.waitFor(`!document.getElementById('palette')`);
    await app.key("Ctrl+,");
    await app.waitFor(`!!document.getElementById('settings')`);
    await press(app, "#settings-nav-keys");
    p = await centerOf(app, "#keys-filter");
    await rightClick(app, p.x, p.y);
    await app.waitFor(`!!document.getElementById('ctx-paste')`);
    await press(app, "#ctx-paste");
    await app.waitFor(`document.getElementById('keys-filter').value === 'fieldtext'`, 4000);
    await app.key("Escape");
  });

  it("13b. the same, in the shell as the user runs it: test mode OFF, real mouse clicks on the menu item, nothing replaced", async () => {
    // Test mode registers its own list of shell commands: a command missing from the normal list (clipboard_text once was)
    // passes every other test and fails here with "Command clipboard_text not found".
    const t = copyAs("plain.md", "paste-real.md");
    for (const old of apps) await old.close();
    const app = await launchApp({ files: [t], env: { MDTIGER_TEST: "0" } });
    apps.push(app);
    await app.waitFor(`document.visibilityState === 'visible' && !!document.querySelector('.cm-content')`);
    await app.focusWindow();
    const click = async (x, y) => {
      await app.cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
      await app.cdp("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 });
      await app.cdp("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 1 });
    };
    const pasteVia = async (x, y, check) => {
      await rightClick(app, x, y);
      await app.waitFor(`!!document.getElementById('ctx-paste')`);
      const p = await E(app, `(() => { const r = document.getElementById('ctx-paste').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      await click(p.x, p.y);
      await app.waitFor(check, 4000);
      assert.equal(await E(app, `(document.getElementById('status')?.textContent ?? '').includes('Paste is not available')`), false);
    };
    for (const [key, mode] of [["Ctrl+2", "source"], ["Ctrl+3", "split"]]) {
      await app.key(key);
      await sleep(500);
      setClipboard(`REAL-${mode}`);
      const at = await E(app, `(() => { const r = document.querySelector('.cm-content').getBoundingClientRect(); return { x: r.left + 140, y: r.top + 50 }; })()`);
      await pasteVia(at.x, at.y, `document.querySelector('.cm-content').textContent.includes('REAL-${mode}')`);
    }
    // A text field: the command palette's input.
    setClipboard("realfield");
    await app.key("Ctrl+Shift+P");
    await app.waitFor(`!!document.getElementById('palette-input')`);
    const f = await centerOf(app, "#palette-input");
    await pasteVia(f.x, f.y, `document.getElementById('palette-input').value === 'realfield'`);
  });

  it("14. the context menu stays open in Split when the source is right-clicked far from the top", async () => {
    const t = copyAs("plain.md", "split-menu.md");
    const app = await start({ files: [t] });
    await app.waitFor(`!!${ws}.active`);
    const lines = Array.from({ length: 300 }, (_, i) => `Line ${i} of the long document`).join("\\n\\n");
    await E(app, `(() => { const v = ${ws}.active.view; v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: ${JSON.stringify("")} + '${lines}' } }); })()`);
    await setMode(app, "split");
    await app.waitFor(`document.querySelectorAll('.rendered-doc p').length > 100`);
    await E(app, `(() => { const v = ${ws}.active.view; v.scrollDOM.scrollTop = v.scrollDOM.scrollHeight / 2; })()`);
    await sleep(600);
    const at = await E(app, `(() => { const v = ${ws}.active.view; const r = v.scrollDOM.getBoundingClientRect(); const pos = v.posAtCoords({ x: r.left + 80, y: r.top + r.height / 2 }); const c = v.coordsAtPos(pos); return { x: c.left + 4, y: (c.top + c.bottom) / 2 }; })()`);
    const renderedTop = await E(app, `document.querySelector('.rendered-pane').scrollTop`);
    await rightClick(app, at.x, at.y);
    await app.waitFor(`!!document.getElementById('context-menu')`);
    await sleep(900); // the Split sync runs after the click: the menu must survive it
    assert.ok(await exists(app, "#context-menu"), "the menu is still open");
    // Scrolling the pane the menu belongs to does close it.
    await E(app, `${ws}.active.view.scrollDOM.dispatchEvent(new Event('scroll'))`);
    await app.waitFor(`!document.getElementById('context-menu')`);
    void renderedTop;
  });

  const TEMPLATE = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "docs", "examples", "default-template.css");
  for (const style of ["github", "custom:default-template"]) {
    it(`15. every Appearance control changes the rendered output live (${style})`, async () => {
      const profile = newProfileDir();
      mkdirSync(join(profile, "styles"), { recursive: true });
      copyFileSync(TEMPLATE, join(profile, "styles", "default-template.css"));
      const app = await start({ profile, files: [fixture("plain.md")], settings: { style } });
      await app.waitFor(`!!${ws}.active && !!document.querySelector('.rendered-doc p')`);
      await app.waitFor(`window.__mdtiger.appearance.current() === ${JSON.stringify(style)}`);
      const set = (k, v) => E(app, `window.__mdtiger.settings.set(${JSON.stringify(k)}, ${JSON.stringify(v)})`);
      const css = (selector, prop) => E(app, `getComputedStyle(document.querySelector(${JSON.stringify(selector)})).${prop}`);
      const docWidth = () => E(app, `document.querySelector('.rendered-doc').getBoundingClientRect().width`);

      // Theme
      await set("theme", "light");
      await app.waitFor(`document.documentElement.dataset.theme === 'light'`);
      const bg0 = await css("body", "backgroundColor");
      await set("theme", "dark");
      await app.waitFor(`document.documentElement.dataset.theme === 'dark'`);
      assert.notEqual(await css("body", "backgroundColor"), bg0);
      await set("theme", "light");
      await app.waitFor(`document.documentElement.dataset.theme === 'light'`);

      // Style: the other one is applied and back
      const other = style === "github" ? "compact" : "github";
      const h1a = await css(".rendered-doc h1", "fontSize");
      await set("style", other);
      await app.waitFor(`window.__mdtiger.appearance.current() === ${JSON.stringify(other)}`);
      await app.waitFor(`document.documentElement.dataset.custom === undefined`);
      await set("style", style);
      await app.waitFor(`window.__mdtiger.appearance.current() === ${JSON.stringify(style)}`);
      assert.equal(await css(".rendered-doc h1", "fontSize"), h1a);

      // Body font
      await set("font.body", "Courier New");
      await app.waitFor(`/Courier New/.test(getComputedStyle(document.querySelector('.rendered-doc p')).fontFamily)`);
      assert.match(await css(".rendered-doc h1", "fontFamily"), /Courier New/);
      await set("font.body", "");
      await app.waitFor(`!/Courier New/.test(getComputedStyle(document.querySelector('.rendered-doc p')).fontFamily)`);

      // Monospace font (inline code in the paragraph)
      await set("font.mono", "Lucida Console");
      await app.waitFor(`/Lucida Console/.test(getComputedStyle(document.querySelector('.rendered-doc p code')).fontFamily)`);
      await set("font.mono", "Cascadia Mono, Consolas");

      // Font size
      const size0 = parseFloat(await css(".rendered-doc p", "fontSize"));
      await set("font.size", 24);
      await app.waitFor(`parseFloat(getComputedStyle(document.querySelector('.rendered-doc p')).fontSize) > ${size0 * 1.4}`);
      assert.ok(Math.abs(parseFloat(await css(".rendered-doc p", "fontSize")) - (size0 * 24) / 16) < 0.6);
      await set("font.size", 16);
      await app.waitFor(`Math.abs(parseFloat(getComputedStyle(document.querySelector('.rendered-doc p')).fontSize) - ${size0}) < 0.1`);

      // Content width
      const w0 = await docWidth();
      await set("content.width", 520);
      await app.waitFor(`Math.abs(document.querySelector('.rendered-doc').getBoundingClientRect().width - 520) < 2`);
      await set("content.width", 800);
      await app.waitFor(`Math.abs(document.querySelector('.rendered-doc').getBoundingClientRect().width - ${w0}) < 2`);

      // Width mode: full width fills the pane
      await set("content.widthMode", "full");
      await app.waitFor(`document.querySelector('.rendered-doc').getBoundingClientRect().width > ${w0 + 100}`);
      await set("content.widthMode", "fixed");
      await app.waitFor(`Math.abs(document.querySelector('.rendered-doc').getBoundingClientRect().width - ${w0}) < 2`);

      // Zoom: text and column scale
      await set("zoom", 150);
      await app.waitFor(`Math.abs(parseFloat(getComputedStyle(document.querySelector('.rendered-doc p')).fontSize) - ${size0 * 1.5}) < 0.6`);
      assert.ok((await docWidth()) > w0 * 1.3 || (await docWidth()) >= 1000, "the column scales with the zoom");
      await set("zoom", 100);
      await app.waitFor(`Math.abs(parseFloat(getComputedStyle(document.querySelector('.rendered-doc p')).fontSize) - ${size0}) < 0.1`);
    });
  }

  it("17. the text cursor follows the theme: light in the dark theme, in the editor and in text fields", async () => {
    const app = await start({ files: [fixture("plain.md")] });
    await app.waitFor(`!!${ws}.active`);
    await setMode(app, "source");
    await E(app, `${ws}.active.view.focus()`);
    const lum = (c) => {
      const m = /rgba?\((\d+), (\d+), (\d+)/.exec(c);
      return (Number(m[1]) + Number(m[2]) + Number(m[3])) / 3;
    };
    const editorCaret = () => E(app, `getComputedStyle(document.querySelector('.cm-cursor')).borderLeftColor`);
    for (const [theme, dark] of [["dark", true], ["light", false]]) {
      await E(app, `window.__mdtiger.settings.set('theme', '${theme}')`);
      await app.waitFor(`document.documentElement.dataset.theme === '${theme}'`);
      await app.waitFor(`!!document.querySelector('.cm-cursor')`);
      const c = lum(await editorCaret());
      assert.ok(dark ? c > 200 : c < 80, `${theme}: editor caret ${c}`);
      const field = lum(await E(app, `(() => { const i = document.body.appendChild(document.createElement('input')); const c = getComputedStyle(i).caretColor; i.remove(); return c; })()`));
      assert.ok(dark ? field > 200 : field < 80, `${theme}: input caret ${field}`);
    }
  });

  it("16. tooltips and hints that name a shortcut follow a rebinding", async () => {
    const app = await start({ files: [fixture("plain.md")] });
    await app.waitFor(`!!${ws}.active`);
    assert.equal(await E(app, `document.getElementById('mode-split').title`), "Split (Ctrl+3)");
    assert.equal(await E(app, `document.getElementById('panel-tab-outline').title`), "Outline (Ctrl+Shift+O)");
    await E(app, `window.__mdtiger.settings.set('keys', { 'view.split': 'Alt-s', 'outline.toggle': null, 'format.bold': 'Mod-Shift-b' })`);
    await app.waitFor(`document.getElementById('mode-split').title === 'Split (Alt+S)'`);
    assert.equal(await E(app, `document.getElementById('panel-tab-outline').title`), "Outline");
    await setMode(app, "source");
    await app.waitFor(`document.getElementById('fmt-bold').title === 'Bold (Ctrl+Shift+B)'`);
    await E(app, `window.__mdtiger.settings.set('keys', {})`);
    await app.waitFor(`document.getElementById('mode-split').title === 'Split (Ctrl+3)' && document.getElementById('fmt-bold').title === 'Bold (Ctrl+B)'`);
  });
});
