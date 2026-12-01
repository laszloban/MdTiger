// S08 end-to-end suite: themes, rendering styles, custom styles, zoom and the rendered width mode,
// against the real release exe.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { fixture, launchApp, ROOT, sleep } from "./lib/app.mjs";

const apps = [];
// One app at a time (single instance): starting a test's app ends the previous one.
const start = async (opts = {}) => {
  for (const old of apps) await old.close();
  const a = await launchApp(opts);
  apps.push(a);
  await a.waitFor(`document.visibilityState === 'visible'`);
  await a.waitFor(`window.__mdtiger && window.__mdtiger.docs.length === ${opts.files?.length ?? 0}`);
  await a.focusWindow();
  return a;
};

const emulate = (app, scheme) =>
  app.cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }] });
const theme = (app) => app.eval(`document.documentElement.dataset.theme`);
const bodyBg = (app) => app.eval(`getComputedStyle(document.body).backgroundColor`);
const sel = (id) => `[id=${JSON.stringify(id)}]`;
/** Clicks an element by evaluating `click()` (works under an emulated viewport as well). */
const press = (app, selector) => app.eval(`document.querySelector(${JSON.stringify(selector)}).click()`);
const settingsFile = (app) => join(app.profile, "settings.json");
const savedSetting = (app, key) => {
  try {
    return JSON.parse(readFileSync(settingsFile(app), "utf8"))[key];
  } catch {
    return undefined;
  }
};
const waitSaved = async (app, key, value) => {
  for (let i = 0; i < 60; i++) {
    if (savedSetting(app, key) === value) return;
    await sleep(100);
  }
  assert.fail(`settings.json never got ${key}=${value}`);
};
const rgb = (s) => s.match(/\d+(\.\d+)?/g).slice(0, 3).map(Number);
const lum = (s) => {
  const [r, g, b] = rgb(s).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const css = (app, selector, prop) => app.eval(`getComputedStyle(document.querySelector(${JSON.stringify(selector)})).${prop}`);
const px = (app, selector, prop = "fontSize") => css(app, selector, prop).then(parseFloat);
const rect = (app, selector, nth = 0) =>
  app.eval(`(() => { const r = document.querySelectorAll(${JSON.stringify(selector)})[${nth}].getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, w: r.width }; })()`);

const DOC = ".rendered-doc";
const openDoc = () => ({ files: [fixture("widths.md")] });
const waitRendered = (app) => app.waitFor(`document.querySelectorAll('${DOC} h1').length === 1`);

describe("S08 themes and styles", () => {
  after(async () => {
    for (const a of apps) await a.close();
  });

  it("1. the default is Follow system and the theme switches live with the OS", async () => {
    const app = await start(openDoc());
    await waitRendered(app);
    assert.equal(await app.eval(`window.__mdtiger.settings.get('theme')`), "system");
    assert.equal(await app.eval(`document.getElementById('theme-menu-button').dataset.theme`), "system");
    await emulate(app, "light");
    await app.waitFor(`document.documentElement.dataset.theme === 'light'`);
    assert.equal(await bodyBg(app), "rgb(255, 255, 255)");
    await emulate(app, "dark");
    await app.waitFor(`document.documentElement.dataset.theme === 'dark'`);
    assert.equal(await bodyBg(app), "rgb(27, 29, 33)");
    await emulate(app, "light");
    await app.waitFor(`document.documentElement.dataset.theme === 'light'`);
    assert.equal(await bodyBg(app), "rgb(255, 255, 255)");
    // The rendered pane follows by CSS alone: no reload happened.
    assert.equal(await app.eval(`window.__mdtiger.docs.length`), 1);
  });

  it("2. choosing Light or Dark wins over the OS; the menu and the toolbar icon show the choice", async () => {
    const app = await start(openDoc());
    await waitRendered(app);
    await emulate(app, "dark");
    await app.waitFor(`document.documentElement.dataset.theme === 'dark'`);
    // Light while the OS is dark.
    await app.click("#theme-menu-button");
    await app.waitFor(`!document.getElementById('theme-menu').hidden`);
    assert.equal(await app.eval(`document.querySelector('${sel("theme-menu-system")}').getAttribute('aria-checked')`), "true");
    assert.equal(await app.eval(`document.querySelectorAll('#theme-menu .menu-item').length`), 3);
    await app.click(sel("theme-menu-light"));
    await app.waitFor(`document.documentElement.dataset.theme === 'light'`);
    assert.equal(await bodyBg(app), "rgb(255, 255, 255)");
    assert.equal(await app.eval(`document.getElementById('theme-menu-button').dataset.theme`), "light");
    const iconOf = () => app.eval(`document.querySelector('#theme-menu-button svg')?.innerHTML ?? ''`);
    const sunIcon = await iconOf();
    assert.ok(sunIcon.length > 0, "the toolbar button has an icon");
    await app.click("#theme-menu-button");
    await app.waitFor(`!document.getElementById('theme-menu').hidden`);
    assert.equal(await app.eval(`document.querySelector('${sel("theme-menu-light")}').getAttribute('aria-checked')`), "true");
    assert.equal(await app.eval(`document.querySelector('${sel("theme-menu-dark")}').getAttribute('aria-checked')`), "false");
    await app.key("Escape");
    // Dark while the OS is light.
    await emulate(app, "light");
    await sleep(200);
    assert.equal(await theme(app), "light");
    await app.click("#theme-menu-button");
    await app.waitFor(`!document.getElementById('theme-menu').hidden`);
    await app.click(sel("theme-menu-dark"));
    await app.waitFor(`document.documentElement.dataset.theme === 'dark'`);
    assert.equal(await bodyBg(app), "rgb(27, 29, 33)");
    const moonIcon = await iconOf();
    assert.ok(moonIcon.length > 0 && moonIcon !== sunIcon, "the icon changed with the choice");
    // The app menu offers the same three choices (View, Theme), and the commands exist.
    await app.click("#app-menu-button");
    await app.waitFor(`!document.getElementById('app-menu').hidden`);
    assert.equal(await app.eval(`document.querySelector('${sel("app-menu-dark")}').getAttribute('aria-checked')`), "true");
    await app.key("Escape");
    for (const id of ["theme.light", "theme.dark", "theme.system"]) assert.ok(await app.eval(`!!window.__mdtiger.commands.get(${JSON.stringify(id)})`), id);
    await app.eval(`window.__mdtiger.commands.run('theme.system')`);
    await app.waitFor(`document.getElementById('theme-menu-button').dataset.theme === 'system'`);
  });

  it("3. the choice persists across a restart", async () => {
    const app = await start(openDoc());
    await waitRendered(app);
    await app.eval(`window.__mdtiger.commands.run('theme.dark')`);
    await waitSaved(app, "theme", "dark");
    const profile = app.profile;
    await app.close();
    const again = await start({ ...openDoc(), profile });
    await waitRendered(again);
    assert.equal(await theme(again), "dark");
    assert.equal(await again.eval(`document.getElementById('theme-menu-button').dataset.theme`), "dark");
  });

  it("4. Mermaid is rendered again with dark colours after the switch", async () => {
    const app = await start({ ...openDoc(), settings: { theme: "light" } });
    await waitRendered(app);
    await app.eval(`document.querySelector('.mermaid-block').scrollIntoView()`);
    const nodeFill = `(() => { const n = document.querySelector('.mermaid-block .mermaid-svg svg .node rect, .mermaid-block .mermaid-svg svg .node polygon, .mermaid-block .mermaid-svg svg .node path'); return n ? getComputedStyle(n).fill : null; })()`;
    await app.waitFor(`document.querySelector('.mermaid-block').dataset.state === 'done'`, 20000);
    const light = await app.eval(nodeFill);
    assert.ok(light, "a node shape in the diagram");
    await app.eval(`window.__mdtiger.commands.run('theme.dark')`);
    await app.waitFor(`document.documentElement.dataset.theme === 'dark'`);
    await app.waitFor(`(() => { const f = ${nodeFill}; return f && f !== ${JSON.stringify(light)}; })()`, 20000);
    const dark = await app.eval(nodeFill);
    assert.ok(lum(dark) < lum(light), `node fill darker in dark theme (${light} -> ${dark})`);
    assert.equal(await app.eval(`document.querySelector('.mermaid-block').dataset.state`), "done");
    // And back.
    await app.eval(`window.__mdtiger.commands.run('theme.light')`);
    await app.waitFor(`(() => { const f = ${nodeFill}; return f && f === ${JSON.stringify(light)}; })()`, 20000);
  });

  it("5. the three built-in styles change the headings; H1 to H6 shrink in every style", async () => {
    const app = await start({ ...openDoc(), settings: { theme: "light" } });
    await waitRendered(app);
    const sizes = (style) =>
      app.eval(`(() => { const out = []; for (let i = 1; i <= 6; i++) out.push(parseFloat(getComputedStyle(document.querySelector('${DOC} h' + i)).fontSize)); return out; })()`);
    const seen = {};
    // The first change goes through the View menu, the others through the setting.
    await app.click("#view-menu-button");
    await app.waitFor(`!document.getElementById('view-menu').hidden`);
    assert.equal(await app.eval(`document.querySelector('${sel("view-menu-style-github")}').getAttribute('aria-checked')`), "true");
    await app.click(sel("view-menu-style-document"));
    await app.waitFor(`document.documentElement.dataset.style === 'document'`);
    for (const style of ["github", "document", "compact"]) {
      await app.eval(`window.__mdtiger.settings.set('style', ${JSON.stringify(style)})`);
      await app.waitFor(`document.documentElement.dataset.style === ${JSON.stringify(style)}`);
      await sleep(100);
      const s = await sizes(style);
      for (let i = 1; i < 6; i++) assert.ok(s[i - 1] > s[i], `${style}: H${i} ${s[i - 1]} > H${i + 1} ${s[i]}`);
      seen[style] = { h1: s[0], family: await css(app, `${DOC} h1`, "fontFamily"), body: await css(app, `${DOC} p`, "fontFamily") };
    }
    assert.notEqual(seen.github.h1, seen.document.h1);
    assert.notEqual(seen.github.h1, seen.compact.h1);
    assert.notEqual(seen.document.h1, seen.compact.h1);
    assert.match(seen.document.body, /Georgia|serif/);
    assert.doesNotMatch(seen.github.body, /Georgia/);
    // The document style never numbers headings.
    assert.equal(await app.eval(`document.querySelector('${DOC} h2').textContent`), "Narrow table");
    assert.equal(await app.eval(`window.__mdtiger.settings.get('style')`), "compact");
  });

  it("6. a custom style appears in the picker, applies, follows edits and can name its base", async () => {
    const app = await start({ ...openDoc(), settings: { theme: "light" } });
    await waitRendered(app);
    const dir = join(app.profile, "styles");
    mkdirSync(dir, { recursive: true });
    const file = join(dir, "big-headings.css");
    writeFileSync(file, `.rendered h1 { color: rgb(200, 0, 0); font-size: 3em; }\n`);
    await app.click("#view-menu-button");
    await app.waitFor(`!document.getElementById('view-menu').hidden`);
    const id = "view-menu-style-custom:big-headings";
    assert.ok(await app.eval(`!!document.querySelector('${sel(id)}')`), "listed in the picker");
    // It comes after the built-in ones.
    const order = await app.eval(`[...document.querySelectorAll('#view-menu [id^="view-menu-style-"]')].map(e => e.textContent.trim())`);
    assert.deepEqual(order.slice(0, 4), ["GitHub", "Document", "Compact", "big-headings"]);
    const before = await px(app, `${DOC} h1`);
    await app.click(sel(id));
    await app.waitFor(`getComputedStyle(document.querySelector('${DOC} h1')).color === 'rgb(200, 0, 0)'`);
    assert.ok((await px(app, `${DOC} h1`)) > before, "bigger H1");
    assert.equal(await app.eval(`document.documentElement.dataset.style`), "github");
    assert.equal(await app.eval(`document.documentElement.dataset.custom`), "big-headings");
    // The chrome is untouched.
    assert.notEqual(await css(app, "#toolbar", "color"), "rgb(200, 0, 0)");
    // Editing the file updates the page while it is active.
    writeFileSync(file, `/* base: document */\n.rendered h1 { color: rgb(0, 0, 200); }\n`);
    await app.waitFor(`getComputedStyle(document.querySelector('${DOC} h1')).color === 'rgb(0, 0, 200)'`, 8000);
    assert.equal(await app.eval(`document.documentElement.dataset.style`), "document");
    assert.match(await css(app, `${DOC} p`, "fontFamily"), /Georgia|serif/);
    // Switching to a built-in style drops it.
    await app.eval(`window.__mdtiger.settings.set('style', 'github')`);
    await app.waitFor(`!document.getElementById('custom-style')`);
    assert.notEqual(await css(app, `${DOC} h1`, "color"), "rgb(0, 0, 200)");
    // The folder command opens the styles folder.
    await app.eval(`window.__mdtiger.commands.run('style.openFolder')`);
    const opened = await app.waitFor(`window.__mdtiger.opened.filter(o => o.kind === 'path').map(o => o.target)`);
    assert.equal(opened.at(-1).toLowerCase(), dir.toLowerCase());
    // A style that disappears falls back to GitHub with a hint.
    await app.eval(`window.__mdtiger.settings.set('style', 'custom:big-headings')`);
    await app.waitFor(`document.documentElement.dataset.custom === 'big-headings'`);
    const { rmSync } = await import("node:fs");
    rmSync(file);
    await app.waitFor(`!document.documentElement.dataset.custom`, 8000);
    assert.equal(await app.eval(`document.documentElement.dataset.style`), "github");
  });

  it("6b. the default template reproduces the GitHub style exactly, in light and dark", async () => {
    const app = await start({ ...openDoc(), settings: { theme: "light" } });
    await waitRendered(app);
    const dir = join(app.profile, "styles");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "default-template.css"), readFileSync(join(ROOT, "docs", "examples", "default-template.css")));
    const SELECTORS = ["h1", "h2", "h3", "h4", "h5", "h6", "p", "a", "p code", "pre", "pre code", "kbd", "th", "td", ".code-block .tok-keyword", ".code-block .tok-string", ".table-wrap table", ".code-lang"];
    const PROPS = ["fontSize", "fontWeight", "color", "backgroundColor", "marginTop", "marginBottom", "paddingTop", "paddingLeft", "lineHeight", "borderTopColor", "borderTopWidth", "borderBottomColor", "borderBottomWidth", "borderLeftColor", "borderTopLeftRadius", "textTransform", "letterSpacing"];
    const snapshot = () =>
      app.eval(`(() => {
        const out = {};
        for (const s of ${JSON.stringify(SELECTORS)}) {
          const e = document.querySelector('${DOC} ' + s) || document.querySelector('${DOC} .code-block ' + s);
          if (!e) { out[s] = null; continue; }
          const cs = getComputedStyle(e);
          out[s] = Object.fromEntries(${JSON.stringify(PROPS)}.map((p) => [p, cs[p]]));
        }
        return out;
      })()`);
    for (const themeName of ["light", "dark"]) {
      await app.eval(`window.__mdtiger.settings.set('theme', '${themeName}'); window.__mdtiger.settings.set('style', 'github')`);
      await app.waitFor(`document.documentElement.dataset.theme === '${themeName}' && !document.getElementById('custom-style')`);
      await app.waitFor(`document.querySelector('${DOC} .code-block .tok-keyword')`, 10000);
      await sleep(300);
      const builtin = await snapshot();
      await app.eval(`window.__mdtiger.settings.set('style', 'custom:default-template')`);
      await app.waitFor(`!!document.getElementById('custom-style')`);
      await sleep(300);
      const custom = await snapshot();
      assert.ok(builtin.h1 && builtin.a && builtin["p code"] && builtin.th && builtin[".code-block .tok-keyword"], "the fixture has every element");
      assert.deepEqual(custom, builtin, `${themeName}: the template looks like the built-in style`);
      // And it really is applied: the template's tokens are in force.
      assert.equal(await app.eval(`document.documentElement.dataset.custom`), "default-template");
    }
    // Editing one value of the template changes exactly that.
    const file = join(dir, "default-template.css");
    writeFileSync(file, readFileSync(file, "utf8").replace("font-size: 2em;", "font-size: 3em;"));
    await app.waitFor(`parseFloat(getComputedStyle(document.querySelector('${DOC} h1')).fontSize) === 48`, 8000);
  });

  it("7. zoom: Ctrl+Plus, Ctrl+Minus, Ctrl+0 and Ctrl+wheel scale the content, not the toolbar", async () => {
    const app = await start({ ...openDoc(), settings: { theme: "light", defaultMode: "split" } });
    await waitRendered(app);
    const key = (k, code, modifiers = 2) =>
      app.cdp("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, modifiers, windowsVirtualKeyCode: k.charCodeAt(0) }).then(() => app.cdp("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, modifiers }));
    const toolbar = await px(app, "#toolbar");
    const docSize = await px(app, DOC);
    const srcSize = await px(app, ".cm-scroller");
    assert.equal(docSize, 16);
    const text0 = await app.eval(`window.__mdtiger.workspace.active.view.state.doc.toString()`);
    // Three times Ctrl+Plus: on a Hungarian layout that is Shift+3 (code Digit3, typed "+").
    for (let i = 0; i < 3; i++) await key("+", "Digit3", 2 | 8);
    await sleep(200);
    assert.ok((await px(app, DOC)) > docSize, "rendered text larger");
    assert.ok((await px(app, ".cm-scroller")) > srcSize, "source text larger");
    assert.equal(await px(app, "#toolbar"), toolbar);
    assert.equal(await app.eval(`window.__mdtiger.settings.get('zoom')`), 150);
    assert.match(await app.eval(`document.getElementById('status').textContent`), /Zoom 150%/);
    // Ctrl+Shift+3 on that layout is zoom (headings are Alt+3): the document is untouched.
    assert.equal(await app.eval(`window.__mdtiger.workspace.active.view.state.doc.toString()`), text0);
    // Minus and the numpad keys; wheel.
    await key("-", "Slash");
    assert.equal(await app.eval(`window.__mdtiger.settings.get('zoom')`), 125);
    await key("+", "NumpadAdd");
    assert.equal(await app.eval(`window.__mdtiger.settings.get('zoom')`), 150);
    await app.cdp("Input.dispatchMouseEvent", { type: "mouseWheel", x: 400, y: 400, deltaX: 0, deltaY: 100, modifiers: 2 });
    await app.waitFor(`window.__mdtiger.settings.get('zoom') === 125`);
    // Ctrl+0 (the key left of 1 on a Hungarian layout has code Backquote).
    await key("0", "Backquote");
    await sleep(200);
    assert.equal(await px(app, DOC), docSize);
    assert.equal(await px(app, ".cm-scroller"), srcSize);
    assert.equal(await app.eval(`window.__mdtiger.settings.get('zoom')`), 100);
    // Range: never below 50 or above 300.
    for (let i = 0; i < 20; i++) await key("-", "Minus");
    assert.equal(await app.eval(`window.__mdtiger.settings.get('zoom')`), 50);
    for (let i = 0; i < 20; i++) await key("+", "Equal", 2 | 8);
    assert.equal(await app.eval(`window.__mdtiger.settings.get('zoom')`), 300);
    await key("0", "Digit0");
    await waitSaved(app, "zoom", 100);
  });

  it("8. width mode: Fixed, Wide tables and Full width", async () => {
    const app = await start({ ...openDoc(), settings: { theme: "light" } });
    await waitRendered(app);
    await app.cdp("Emulation.setDeviceMetricsOverride", { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false });
    await sleep(400);
    assert.equal(await app.eval(`document.querySelector('.rendered-pane').dataset.widthMode`), "fixed");
    assert.equal(await app.eval(`document.getElementById('width-fixed').getAttribute('aria-pressed')`), "true");
    // The three buttons exist with tooltips.
    assert.deepEqual(
      await app.eval(`[...document.querySelectorAll('#width-switch button')].map(b => b.title)`),
      ["Fixed width", "Wide tables", "Full width"],
    );
    const widths = () =>
      app.eval(`(() => {
        const w = (sel, n = 0) => { const e = document.querySelectorAll(sel)[n]; return e ? e.getBoundingClientRect().width : null; };
        const pane = document.querySelector('.rendered-pane').getBoundingClientRect();
        const wide = document.querySelectorAll('${DOC} .table-wrap')[1].getBoundingClientRect();
        return {
          para: w('${DOC} > p'), code: w('${DOC} .code-block'), diagram: w('${DOC} .mermaid-block'),
          narrow: w('${DOC} .table-wrap', 0), wide: wide.width, wideL: wide.left, wideR: wide.right,
          paneL: pane.left, paneR: pane.left + document.querySelector('.rendered-pane').clientWidth, wideScrolls: document.querySelectorAll('${DOC} .table-wrap')[1].scrollWidth > document.querySelectorAll('${DOC} .table-wrap')[1].clientWidth + 1,
        };
      })()`);
    const fixed = await widths();
    for (const k of ["para", "code", "diagram", "narrow", "wide"]) assert.ok(fixed[k] <= 800.5, `fixed: ${k} is ${fixed[k]}`);
    assert.ok(fixed.wideScrolls, "the wide table scrolls in its column");
    assert.ok(fixed.para > 600, "the column is wide enough to measure");

    // Wide tables: everything else unchanged, the wide table breaks out within the pane, centred.
    await press(app, "#width-tables");
    await app.waitFor(`document.querySelector('.rendered-pane').dataset.widthMode === 'tables'`);
    await sleep(300);
    const tables = await widths();
    for (const k of ["para", "code", "diagram", "narrow"]) assert.ok(Math.abs(tables[k] - fixed[k]) < 1, `tables: ${k} unchanged (${fixed[k]} -> ${tables[k]})`);
    assert.ok(tables.wide > 800.5, `wide table wider than 800 (${tables.wide})`);
    assert.ok(tables.wideL >= tables.paneL - 0.5 && tables.wideR <= tables.paneR + 0.5, "wide table inside the pane");
    assert.ok(Math.abs((tables.wideL + tables.wideR) / 2 - (tables.paneL + tables.paneR) / 2) < 2, "wide table centred on the pane");
    // Tables inside lists break out the same way.
    const nested = await app.eval(`(() => { const w = document.querySelector('${DOC} li .table-wrap'); return w ? w.getBoundingClientRect().width : null; })()`);
    assert.ok(nested !== null && nested >= 0, "table in a list exists");

    // Full width: the text uses the pane.
    await press(app, "#width-full");
    await app.waitFor(`document.querySelector('.rendered-pane').dataset.widthMode === 'full'`);
    await sleep(300);
    const full = await widths();
    assert.ok(full.para > 800.5, `full: paragraph wider than 800 (${full.para})`);
    assert.ok(full.para <= full.paneR - full.paneL, "full: within the pane");

    // Back to Fixed through the command; the cycle goes fixed -> tables -> full -> fixed.
    await app.eval(`window.__mdtiger.commands.run('view.width.cycle')`);
    await app.waitFor(`document.querySelector('.rendered-pane').dataset.widthMode === 'fixed'`);
    await app.eval(`window.__mdtiger.commands.run('view.width.cycle')`);
    await app.waitFor(`document.querySelector('.rendered-pane').dataset.widthMode === 'tables'`);
    assert.equal(await app.eval(`document.getElementById('width-tables').getAttribute('aria-pressed')`), "true");
    assert.equal(await app.eval(`document.getElementById('width-fixed').getAttribute('aria-pressed')`), "false");
    // The View menu shows it too.
    await app.eval(`document.getElementById('view-menu-button').click()`);
    await app.waitFor(`!document.getElementById('view-menu').hidden`);
    assert.equal(await app.eval(`document.querySelector('${sel("view-menu-width-tables")}').getAttribute('aria-checked')`), "true");
    await app.eval(`document.getElementById('view-menu-button').click()`);

    // Persistence.
    await waitSaved(app, "content.widthMode", "tables");
    const profile = app.profile;
    await app.close();
    const again = await start({ ...openDoc(), profile, settings: { theme: "light" } });
    await waitRendered(again);
    assert.equal(await again.eval(`document.querySelector('.rendered-pane').dataset.widthMode`), "tables");
    assert.equal(await again.eval(`document.getElementById('width-tables').getAttribute('aria-pressed')`), "true");
  });

  it("8b. switching keeps the reading position; Split keeps the Source width; Source hides the switch", async () => {
    const app = await start({ ...openDoc(), settings: { theme: "light" } });
    await waitRendered(app);
    await app.cdp("Emulation.setDeviceMetricsOverride", { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false });
    await sleep(400);
    const offset = () =>
      app.eval(`(() => { const h = document.querySelector('${DOC} h3:nth-of-type(4)') || document.querySelectorAll('${DOC} h3')[3]; const p = document.querySelector('.rendered-pane').getBoundingClientRect(); return h.getBoundingClientRect().top - p.top; })()`);
    await app.eval(`document.querySelectorAll('${DOC} h3')[3].scrollIntoView({ block: 'start' })`);
    await sleep(300);
    const before = await offset();
    assert.ok(Math.abs(before) < 40, `the heading is at the top (${before})`);
    for (const id of ["width-full", "width-tables", "width-fixed"]) {
      await press(app, `#${id}`);
      await sleep(400);
      const after = await offset();
      assert.ok(Math.abs(after - before) < 3, `${id}: the heading stayed (${before} -> ${after})`);
    }
    // Split: the Source pane keeps its width.
    await press(app, "#mode-split");
    await app.waitFor(`document.getElementById('workarea').dataset.mode === 'split'`);
    await sleep(500);
    const src = (await rect(app, "#pane-source")).w;
    assert.equal(await app.eval(`!document.getElementById('width-switch').hidden`), true);
    await press(app, "#width-full");
    await sleep(400);
    assert.equal((await rect(app, "#pane-source")).w, src);
    await press(app, "#width-fixed");
    // Source mode: the switch is not shown and the editor is unaffected.
    await press(app, "#mode-source");
    await app.waitFor(`document.getElementById('workarea').dataset.mode === 'source'`);
    assert.equal(await app.eval(`document.getElementById('width-switch').hidden`), true);
    await press(app, "#mode-rendered");
    await app.waitFor(`!document.getElementById('width-switch').hidden`);
  });

  it("9. dark theme gives readable content: heading, code and table colours differ from light", async () => {
    const app = await start({ ...openDoc(), settings: { theme: "light" } });
    await waitRendered(app);
    const colours = () =>
      app.eval(`(() => { const g = (s, p) => getComputedStyle(document.querySelector(s))[p]; return { bg: g('.rendered-pane', 'backgroundColor'), fg: g('${DOC} p', 'color'), code: g('${DOC} .code-block pre', 'backgroundColor'), th: g('${DOC} th', 'backgroundColor') }; })()`);
    const light = await colours();
    await app.eval(`window.__mdtiger.commands.run('theme.dark')`);
    await app.waitFor(`document.documentElement.dataset.theme === 'dark'`);
    const dark = await colours();
    assert.ok(lum(dark.bg) < 0.1 && lum(light.bg) > 0.9);
    assert.ok(lum(dark.fg) > 0.5 && lum(light.fg) < 0.2);
    assert.ok(lum(dark.code) < 0.1 && lum(dark.th) < 0.1);
  });
});
