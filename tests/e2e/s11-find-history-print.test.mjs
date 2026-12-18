// S11 end-to-end suite: find in the Rendered view (and Split), replace from Rendered, navigation history, print and
// export to PDF, against the real release exe.
//
// These tests use the real keyboard and mouse (through the debugging port): leave the machine alone while they run.
// In test mode the print dialog and the save dialog are replaced (window.print by a recorder here, the save dialog by
// `testHooks.nextPdfPath`); the real ones are a manual check on the release exe.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import { getRunDir, launchApp, sleep } from "./lib/app.mjs";
import { linkUris, mediaBoxes, paintColors, pdfHasText } from "./lib/pdf.mjs";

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

const ws = `window.__mdtiger.workspace`;
let counter = 0;
function tempDoc(text, name = `doc${++counter}.md`) {
  const p = join(getRunDir(), "s11", name);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, text);
  return p;
}
const filler = (n, tag = "Filler") => Array.from({ length: n }, (_, i) => `${tag} paragraph ${i + 1} with some words to take up vertical space in the view.\n`).join("\n");
const text = (app) => app.eval(`${ws}.active.text`);
const setMode = (app, m) => app.eval(`${ws}.setMode(${ws}.active, ${JSON.stringify(m)})`);
const count = (app) => app.eval(`document.getElementById('find-count').textContent`);
const hlSize = (app, name) => app.eval(`(CSS.highlights.get(${JSON.stringify(name)}) || { size: 0 }).size`);
const settle = () => sleep(350);

const FIND_DOC = `# Find test

Intro with the word mermaid once.

${filler(30)}
## Section A

A second mermaid mention, then foo, food and foot.

The word foo again, and **fo**o with markup. Also FOO in capitals.

${filler(30, "More")}
## Section B

Last mermaid line and foo at the end.
`;

/** Opens the find bar with Ctrl+F and types a query. */
async function search(app, q) {
  await app.key("Ctrl+F");
  await app.waitFor(`!document.getElementById('find-bar').hidden`);
  await app.eval(`(() => { const i = document.getElementById('find-input'); i.focus(); i.select(); })()`);
  await app.type(q);
  await settle();
}

describe("S11 find in the rendered view", () => {
  it("1. Rendered mode: the counter, the CSS highlights, and F3 scrolls the current match into view", async () => {
    const path = tempDoc(FIND_DOC);
    const app = await start({ files: [path] });
    await app.waitFor(`${ws}.active && ${ws}.active.text.length > 0`);
    await setMode(app, "rendered");
    await app.waitFor(`document.querySelector('.rendered-doc h1')`);
    await search(app, "mermaid");
    assert.equal(await count(app), "1 of 3");
    assert.equal(await hlSize(app, "find-match"), 3);
    assert.equal(await hlSize(app, "find-current"), 1);
    // The hidden source editor is not what was searched.
    assert.equal(await app.eval(`document.querySelectorAll('.cm-find-match').length`), 0);
    await app.key("F3");
    await settle();
    assert.equal(await count(app), "2 of 3");
    const inView = `(() => {
      const cur = CSS.highlights.get('find-current');
      const range = [...cur][0];
      const r = range.getBoundingClientRect();
      const p = document.querySelector('.rendered-pane').getBoundingClientRect();
      return r.height > 0 && r.top >= p.top && r.bottom <= p.bottom;
    })()`;
    assert.equal(await app.eval(inView), true, "the current match is scrolled into view");
    await app.key("F3");
    await app.key("F3");
    await settle();
    assert.equal(await count(app), "1 of 3", "wraps around");
    await app.key("Shift+F3");
    await settle();
    assert.equal(await count(app), "3 of 3");
    assert.equal(await app.eval(inView), true);
    await app.key("Escape");
    assert.equal(await hlSize(app, "find-match"), 0, "closing the bar clears the highlights");
  });

  it("2. match case, whole word and regular expression", async () => {
    const path = tempDoc(FIND_DOC);
    const app = await start({ files: [path] });
    await app.waitFor(`${ws}.active && ${ws}.active.text.length > 0`);
    await setMode(app, "rendered");
    await search(app, "foo");
    // foo, food, foot, foo, fo|o, FOO, foo = 7 in the rendered text.
    assert.match(await count(app), /1 of 7/);
    await app.click("#find-word");
    await settle();
    assert.match(await count(app), /of 5/, "whole word: not food, not foot");
    await app.click("#find-case");
    await settle();
    assert.match(await count(app), /of 4/, "match case drops FOO");
    await app.click("#find-word");
    await app.click("#find-case");
    await app.click("#find-regex");
    await app.eval(`(() => { const i = document.getElementById('find-input'); i.focus(); i.select(); })()`);
    await app.type("fo+[dt]");
    await settle();
    assert.match(await count(app), /of 2/, "regex: food and foot");
    await app.eval(`(() => { const i = document.getElementById('find-input'); i.focus(); i.select(); })()`);
    await app.type("(");
    await settle();
    assert.equal(await count(app), "Invalid regex");
  });

  it("3. Replace all from Rendered changes the source, refreshes the view, and one Ctrl+Z restores it", async () => {
    const original = "# R\n\nfoo and foo and Foo.\n\nA second foo paragraph.\n";
    const path = tempDoc(original);
    const app = await start({ files: [path] });
    await app.waitFor(`${ws}.active && ${ws}.active.text.length > 0`);
    await setMode(app, "rendered");
    await app.key("Ctrl+H");
    await app.waitFor(`!document.getElementById('find-replace-row').hidden`);
    await app.eval(`(() => { const i = document.getElementById('find-input'); i.focus(); i.select(); })()`);
    await app.type("foo");
    await app.eval(`(() => { const i = document.getElementById('replace-input'); i.focus(); })()`);
    await app.type("bar");
    await settle();
    await app.click("#replace-all");
    await settle();
    assert.equal(await text(app), "# R\n\nbar and bar and bar.\n\nA second bar paragraph.\n");
    assert.match(await app.eval(`document.getElementById('status').textContent`), /Replaced 4 occurrences/);
    assert.equal(await app.eval(`document.querySelector('.rendered-doc').textContent.includes('foo')`), false, "the rendered view refreshed");
    assert.equal(await count(app), "No results");
    await app.key("Escape");
    await app.key("Ctrl+Z");
    await app.waitFor(`${ws}.active.text.includes('foo and foo')`);
    assert.equal(await text(app), original, "one undo step");
  });

  it("4. a match whose source contains markup is found in the rendered text; the replace row shows the source count", async () => {
    const path = tempDoc("# M\n\nplain foo here and **fo**o there.\n");
    const app = await start({ files: [path] });
    await app.waitFor(`${ws}.active && ${ws}.active.text.length > 0`);
    await setMode(app, "rendered");
    await app.key("Ctrl+H");
    await app.waitFor(`!document.getElementById('find-replace-row').hidden`);
    await app.eval(`(() => { const i = document.getElementById('find-input'); i.focus(); i.select(); })()`);
    await app.type("foo");
    await settle();
    assert.equal(await count(app), "1 of 2");
    assert.equal(await app.eval(`document.getElementById('find-source-count').textContent`), "1 in source");
    // Replace (current) on the match that has no source equivalent: the app shows the source instead.
    await app.eval(`(() => { const i = document.getElementById('replace-input'); i.focus(); })()`);
    await app.type("bar");
    await app.click("#find-next");
    await settle();
    assert.equal(await count(app), "2 of 2");
    await app.click("#replace-one");
    await settle();
    assert.equal(await app.eval(`${ws}.active.mode`), "split", "ambiguous: Split mode");
    assert.equal(await text(app), "# M\n\nplain foo here and **fo**o there.\n", "nothing was replaced");
    // The plain one is replaced in place.
    await setMode(app, "rendered");
    await settle();
    await app.eval(`(() => { const i = document.getElementById('find-input'); i.focus(); i.select(); })()`);
    await app.type("foo");
    await settle();
    for (let i = 0; i < 3 && (await count(app)) !== "1 of 2"; i++) {
      await app.click("#find-next");
      await settle();
    }
    assert.equal(await count(app), "1 of 2");
    await app.click("#replace-one");
    await settle();
    assert.equal(await text(app), "# M\n\nplain bar here and **fo**o there.\n");
  });

  it("5. Split mode: the find bar follows the side that had the focus", async () => {
    const path = tempDoc(FIND_DOC);
    const app = await start({ files: [path] });
    await app.waitFor(`${ws}.active && ${ws}.active.text.length > 0`);
    await setMode(app, "split");
    await app.waitFor(`document.querySelector('#pane-rendered .rendered-doc h1')`);
    await sleep(300);
    // Focus on the rendered side.
    await app.click("#pane-rendered .rendered-doc h1");
    await search(app, "mermaid");
    assert.match(await count(app), /of 3/);
    assert.equal(await hlSize(app, "find-match"), 3);
    assert.equal(await app.eval(`document.querySelectorAll('.cm-find-match').length > 0`), false);
    // Focus on the source side: the bar searches the source (highlighting in the editor, not in the rendered view).
    await app.click("#pane-source .cm-content");
    await settle();
    assert.equal(await hlSize(app, "find-match"), 0, "the rendered highlights are gone");
    assert.equal(await app.eval(`document.querySelectorAll('.cm-find-match').length > 0`), true, "the source is highlighted");
    // And back.
    await app.click("#pane-rendered .rendered-doc h1");
    await settle();
    assert.equal(await hlSize(app, "find-match"), 3);
    assert.equal(await app.eval(`document.querySelectorAll('.cm-find-match').length`), 0);
  });

  it("6. a big document is searched whole at once (ensureComplete)", async () => {
    const body = Array.from({ length: 2200 }, (_, i) => `Paragraph ${i} of the big document.\n`).join("\n");
    const path = tempDoc(`# Big\n\n${body}\nThe unique marker zebrafish sits at the very end.\n`);
    const app = await start({ files: [path] });
    await app.waitFor(`${ws}.active && ${ws}.active.text.length > 0`);
    await setMode(app, "rendered");
    await search(app, "zebrafish");
    assert.equal(await count(app), "1 of 1");
    assert.equal(await app.eval(`document.querySelectorAll('.rendered-doc > p').length >= 2200`), true, "the rest of the document is in the page");
    await app.key("Escape");
  });
});

describe("S11 navigation history", () => {
  const A = `# Document A

[Jump to the target](#the-target) and [open the other document](other.md).

${filler(60, "A")}
## The target

You landed here.

${filler(20, "After")}
`;
  const B = `# Document B

Second document.

${filler(10, "B")}
`;
  const posOf = (app) => app.eval(`${ws}.active.rendered.topSourcePos()`);
  const activeTitle = (app) => app.eval(`window.__mdtiger.docs.find((d) => d.active).title`);

  it("7. anchor link, linked document, then Alt+Left twice and Alt+Right", async () => {
    const dir = join(getRunDir(), "s11", `nav${++counter}`);
    mkdirSync(dir, { recursive: true });
    const a = join(dir, "a.md");
    writeFileSync(a, A);
    writeFileSync(join(dir, "other.md"), B);
    const app = await start({ files: [a] });
    await app.waitFor(`${ws}.active && ${ws}.active.text.length > 0`);
    await setMode(app, "rendered");
    await app.waitFor(`document.querySelector('a[href="#the-target"]')`);
    assert.equal(await app.eval(`document.getElementById('nav-back').disabled`), true);
    assert.equal(await app.eval(`document.getElementById('nav-forward').disabled`), true);
    const start0 = await posOf(app);
    const targetPos = A.indexOf("## The target");
    await app.click('a[href="#the-target"]');
    await app.waitFor(`${ws}.active.rendered.topSourcePos() === ${targetPos}`);
    assert.equal(await app.eval(`document.getElementById('nav-back').disabled`), false);
    // The link is above the view now: click the element itself (a real click would scroll to it first).
    await app.eval(`document.querySelector('a[href="other.md"]').click()`);
    await app.waitFor(`window.__mdtiger.docs.find((d) => d.active).title === 'other.md'`);
    await app.key("Alt+ArrowLeft");
    await app.waitFor(`window.__mdtiger.docs.find((d) => d.active).title === 'a.md'`);
    await app.waitFor(`${ws}.active.rendered.topSourcePos() === ${targetPos}`);
    await app.key("Alt+ArrowLeft");
    await app.waitFor(`${ws}.active.rendered.topSourcePos() === ${start0}`);
    assert.equal(await app.eval(`document.getElementById('nav-back').disabled`), true);
    assert.equal(await app.eval(`document.getElementById('nav-forward').disabled`), false);
    await app.key("Alt+ArrowRight");
    await app.waitFor(`${ws}.active.rendered.topSourcePos() === ${targetPos}`);
    await app.key("Alt+ArrowRight");
    await app.waitFor(`window.__mdtiger.docs.find((d) => d.active).title === 'other.md'`);
  });

  it("8. the mouse buttons 4 and 5, and going back to a closed tab reopens its file", async () => {
    const dir = join(getRunDir(), "s11", `nav${++counter}`);
    mkdirSync(dir, { recursive: true });
    const a = join(dir, "a.md");
    writeFileSync(a, A);
    writeFileSync(join(dir, "other.md"), B);
    const app = await start({ files: [a] });
    await app.waitFor(`${ws}.active && ${ws}.active.text.length > 0`);
    await setMode(app, "rendered");
    await app.waitFor(`document.querySelector('a[href="other.md"]')`);
    await app.eval(`document.querySelector('a[href="other.md"]').click()`);
    await app.waitFor(`window.__mdtiger.docs.find((d) => d.active).title === 'other.md'`);
    // Close the first tab, then go back: it is reopened from its file.
    await app.eval(`${ws}.close([${ws}.docs.find((d) => d.title === 'a.md')])`);
    await app.waitFor(`window.__mdtiger.docs.length === 1`);
    const mouse = async (button) => {
      await app.cdp("Input.dispatchMouseEvent", { type: "mousePressed", x: 400, y: 300, button, buttons: button === "back" ? 8 : 16, clickCount: 1 });
      await app.cdp("Input.dispatchMouseEvent", { type: "mouseReleased", x: 400, y: 300, button, buttons: 0, clickCount: 1 });
    };
    await mouse("back");
    await app.waitFor(`window.__mdtiger.docs.find((d) => d.active)?.title === 'a.md'`);
    assert.equal(await app.eval(`window.__mdtiger.docs.length`), 2);
    await mouse("forward");
    await app.waitFor(`window.__mdtiger.docs.find((d) => d.active).title === 'other.md'`);
  });
});

describe("S11 print and PDF", () => {
  const MERMAID = "```mermaid\nflowchart LR\n    A[Start] --> B[Finish]\n```\n";
  const PRINT_DOC = `# Print showcase

A paragraph with a [web link](https://example.com/docs/page) and a bare https://example.org/bare address.

${MERMAID}
${filler(50, "Between")}
\`\`\`js
const answer = 42;
console.log(answer);
\`\`\`

${MERMAID.replace("Start", "Second")}
${filler(30, "Tail")}
\`\`\`ts
let n: number = 1;
\`\`\`

## Folded section

Text inside a section that is folded in the editor.

| a | b |
|---|---|
| 1 | 2 |
`;

  it("9. Ctrl+P prepares everything lazy before it prints, and the print stylesheet hides the interface", async () => {
    const path = tempDoc(PRINT_DOC);
    const app = await start({ files: [path] });
    await app.waitFor(`${ws}.active && ${ws}.active.text.length > 0`);
    await setMode(app, "source"); // prints the rendered document from any mode
    await app.eval(`(() => {
      window.__prints = [];
      window.print = () => {
        const doc = document.querySelector('.rendered-doc');
        window.__prints.push({
          diagrams: [...doc.querySelectorAll('.mermaid-block')].map((b) => ({ state: b.dataset.state, svg: !!b.querySelector('.mermaid-svg svg') })),
          code: [...doc.querySelectorAll('.code-block[data-lang]')].map((b) => b.dataset.hl),
        });
      };
    })()`);
    await app.key("Ctrl+P");
    await app.waitFor(`window.__prints.length === 1`, 20000);
    const call = await app.eval(`window.__prints[0]`);
    assert.equal(call.diagrams.length, 2);
    assert.ok(call.diagrams.every((d) => d.state === "done" && d.svg), `all diagrams rendered: ${JSON.stringify(call.diagrams)}`);
    assert.deepEqual(call.code, ["done", "done"], "all code blocks highlighted");
    // The screen was not touched: still the source editor.
    assert.equal(await app.eval(`${ws}.active.mode`), "source");
    assert.equal(await app.eval(`document.getElementById('pane-rendered').offsetParent === null`), true);

    // The print stylesheet, through print media emulation.
    await app.cdp("Emulation.setEmulatedMedia", { media: "print" });
    try {
      const shown = await app.eval(`(() => {
        const vis = (sel) => { const e = document.querySelector(sel); return !!e && getComputedStyle(e).display !== 'none' && e.getBoundingClientRect().height > 0; };
        return { toolbar: vis('#toolbar'), tabs: vis('#tabs'), status: vis('#status'), source: vis('#pane-source'), rendered: vis('#pane-rendered .rendered-doc'), copy: vis('.copy-btn'), chrome: vis('.code-chrome') };
      })()`);
      assert.deepEqual(shown, { toolbar: false, tabs: false, status: false, source: false, rendered: true, copy: false, chrome: false });
      const link = await app.eval(`getComputedStyle(document.querySelector('a[href="https://example.com/docs/page"]'), '::after').content`);
      assert.match(link, /example\.com\/docs\/page/, "the address follows the link text");
      const bare = await app.eval(`getComputedStyle(document.querySelector('a[href="https://example.org/bare"]'), '::after').content`);
      assert.ok(bare === "none" || bare === "normal" || bare === '""', `a bare address is not printed twice: ${bare}`);
    } finally {
      await app.cdp("Emulation.setEmulatedMedia", { media: "" });
    }
  });

  it("10. in the dark theme the printout has light colours and diagrams with a light copy", async () => {
    const path = tempDoc(PRINT_DOC);
    const app = await start({ files: [path], settings: { theme: "dark" } });
    await app.waitFor(`${ws}.active && ${ws}.active.text.length > 0`);
    await setMode(app, "rendered");
    assert.equal(await app.eval(`document.documentElement.dataset.theme`), "dark");
    await app.eval(`window.print = () => { window.__printed = true; }`);
    await app.key("Ctrl+P");
    await app.waitFor(`window.__printed === true`, 20000);
    assert.equal(await app.eval(`document.querySelectorAll('.mermaid-block > .mermaid-print svg').length`), 2, "light copies of the diagrams");
    // While the print dialog is open the page carries the light token set itself, whatever the media evaluation does.
    assert.equal(await app.eval(`document.documentElement.dataset.theme`), "light", "light while printing");
    // Printing flips prefers-color-scheme (paper is light) and the theme code then applies a fixed Dark again: that must not stick.
    assert.equal(await app.eval(`(async () => { document.documentElement.dataset.theme = 'dark'; await Promise.resolve(); return document.documentElement.dataset.theme; })()`), "light", "the theme code cannot undo the light colours while printing");
    for (const scheme of ["light", "dark", "light"]) {
      await app.cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }] });
      await sleep(250);
      assert.equal(await app.eval(`document.documentElement.dataset.theme`), "light", `still light after the system scheme reports ${scheme}`);
    }
    await app.cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "" }] });
    const plain = await app.eval(`(() => { const g = (sel, p) => getComputedStyle(document.querySelector(sel))[p]; return { body: g("body", "backgroundColor"), h1: g("#pane-rendered h1", "color"), p: g("#pane-rendered p", "color"), pre: g("#pane-rendered pre", "backgroundColor"), prefg: g("#pane-rendered pre", "color") }; })()`);
    assert.deepEqual(plain, { body: "rgb(255, 255, 255)", h1: "rgb(31, 35, 40)", p: "rgb(31, 35, 40)", pre: "rgb(243, 244, 246)", prefg: "rgb(31, 35, 40)" }, "light colours without any media emulation");
    await app.cdp("Emulation.setEmulatedMedia", { media: "print" });
    try {
      const c = await app.eval(`(() => { const s = getComputedStyle(document.body); return { bg: s.backgroundColor, fg: s.color, print: getComputedStyle(document.querySelector('.mermaid-print')).display, screen: getComputedStyle(document.querySelector('.mermaid-block > .mermaid-svg')).display }; })()`);
      assert.equal(c.bg, "rgb(255, 255, 255)");
      assert.equal(c.fg, "rgb(31, 35, 40)");
      assert.equal(c.print, "block");
      assert.equal(c.screen, "none");
    } finally {
      await app.cdp("Emulation.setEmulatedMedia", { media: "" });
    }
    // Touching the window again (the dialog is closed) puts the dark theme back.
    await sleep(1800);
    await app.key("Ctrl+Home");
    await app.waitFor(`document.documentElement.dataset.theme === 'dark'`, 5000);
    assert.equal(await app.eval(`getComputedStyle(document.body).backgroundColor`), "rgb(27, 29, 33)", "dark again on screen");
    await app.eval(`window.dispatchEvent(new Event('afterprint'))`);
  });

  it("11. Export to PDF writes a PDF with the text, the web link and the page size; failures give a hint, not a dialog", async () => {
    const path = tempDoc(PRINT_DOC);
    const out = join(getRunDir(), "s11", "out");
    mkdirSync(out, { recursive: true });
    const app = await start({ files: [path], settings: { theme: "dark" } });
    await app.waitFor(`${ws}.active && ${ws}.active.text.length > 0`);
    await setMode(app, "source");
    const exportTo = async (file) => {
      rmSync(file, { force: true });
      await app.eval(`window.__mdtiger.layout.setStatus('')`);
      await app.eval(`window.__mdtiger.testHooks.nextPdfPath = ${JSON.stringify(file)}`);
      await app.eval(`window.__mdtiger.commands.run('file.exportPdf')`);
      await app.waitFor(`document.getElementById('status').textContent.startsWith('Exported to') || document.getElementById('status').textContent.startsWith('Cannot export')`, 60000);
    };
    await app.eval(`${ws}.setMode(${ws}.active, 'split')`);
    await app.eval(`window.__mdtiger.commands.run('fold.all')`);
    await app.eval(`${ws}.setMode(${ws}.active, 'source')`);
    const a4 = join(out, "a4.pdf");
    await exportTo(a4);
    assert.match(await app.eval(`document.getElementById('status').textContent`), /Exported to a4\.pdf/);
    const buf = readFileSync(a4);
    assert.equal(buf.subarray(0, 5).toString("latin1"), "%PDF-");
    assert.ok(statSync(a4).size > 8000, `size ${statSync(a4).size}`);
    assert.ok(pdfHasText(buf, "Print showcase"), "the first heading is in the PDF");
    assert.ok(pdfHasText(buf, "Folded section"));
    assert.ok(pdfHasText(buf, "Text inside a section that is folded"), "folded sections are exported open");
    assert.ok(linkUris(buf).some((u) => u.startsWith("https://example.com/docs/page")), `link annotation: ${JSON.stringify(linkUris(buf))}`);
    const [w, h] = mediaBoxes(buf)[0];
    assert.ok(Math.abs(w - 595.3) < 1.5 && Math.abs(h - 841.9) < 1.5, `A4: ${w} x ${h}`);
    // The PDF of a dark-theme window has the light palette: a white page, dark text, light code, no dark fill at all.
    const colors = paintColors(buf);
    assert.ok(colors.has("#ffffff"), `white page: ${[...colors.keys()]}`);
    assert.ok(colors.has("#1f2328"), `dark body text: ${[...colors.keys()]}`);
    assert.ok(colors.has("#f3f4f6"), `light code background: ${[...colors.keys()]}`);
    for (const dark of ["#1b1d21", "#e3e6ea"]) assert.ok(!colors.has(dark), `no dark-theme colour ${dark} in the PDF`);
    assert.equal(await app.eval(`document.documentElement.dataset.theme`), "dark", "the window is dark again after the export");
    // The window is as it was: source mode, dark, nobody saw the print style.
    assert.equal(await app.eval(`${ws}.active.mode`), "source");
    assert.equal(await app.eval(`getComputedStyle(document.body).backgroundColor`), "rgb(27, 29, 33)");
    assert.match(await app.eval(`document.getElementById('toast').textContent`), /Exported to a4\.pdf.*Open.*Show in folder/);
    // Letter and landscape from the settings.
    await app.eval(`window.__mdtiger.settings.set('pdf.pageSize', 'Letter')`);
    const letter = join(out, "letter.pdf");
    await exportTo(letter);
    const [lw, lh] = mediaBoxes(readFileSync(letter))[0];
    assert.ok(Math.abs(lw - 612) < 1.5 && Math.abs(lh - 792) < 1.5, `Letter: ${lw} x ${lh}`);
    await app.eval(`window.__mdtiger.settings.set('pdf.orientation', 'landscape')`);
    const land = join(out, "landscape.pdf");
    await exportTo(land);
    const [pw, ph] = mediaBoxes(readFileSync(land))[0];
    assert.ok(pw > ph, `landscape: ${pw} x ${ph}`);
    // A folder that does not exist: a hint and a log line, no modal dialog.
    await exportTo(join(out, "missing-folder", "x.pdf"));
    assert.match(await app.eval(`document.getElementById('status').textContent`), /Cannot export x\.pdf/);
    assert.equal(await app.eval(`!!document.getElementById('dialog-overlay')`), false);
    assert.match(app.log(), /pdf export failed/);
    // The folder is remembered for the next export of an untitled document.
    assert.equal(await app.eval(`window.__mdtiger.state.pdfDir`), out);
  });
});
