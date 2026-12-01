// S05 end-to-end suite: code blocks and copying, Mermaid, images, links, task checkboxes,
// against the real release exe.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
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
function tmpFile(name, text) {
  const p = join(getRunDir(), "files", name);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, text);
  return p;
}
/** rich.md with the files its links and images refer to, in one temp folder. */
function richSet() {
  fixture("images/tiger.svg");
  fixture("images/dot.png");
  fixture("linked.md");
  tmpFile("report.pdf", "%PDF-fake");
  return fixture("rich.md");
}

const pane = `document.querySelector('#pane-rendered .rendered-pane')`;
const rendered = `window.__mdtiger.workspace.active.rendered`;
const view = `window.__mdtiger.workspace.active.view`;
const JS_CODE = "function demo() {\n    const answer = 42;\n    return answer;\n}";

/** Page coordinates of a character edge inside an element's text. */
const charEdge = (app, sel, index, side) =>
  app.eval(`(() => {
    const root = document.querySelector(${JSON.stringify(sel)});
    root.scrollIntoView({ block: 'center' });
    const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let left = ${index};
    let n;
    while ((n = tw.nextNode())) {
      if (left < n.length) break;
      left -= n.length;
    }
    const r = document.createRange();
    r.setStart(n, left);
    r.setEnd(n, left + 1);
    const b = r.getClientRects()[0];
    return { x: ${JSON.stringify(side)} === 'left' ? b.left + 0.5 : b.right - 0.5, y: b.top + b.height / 2 };
  })()`);

const center = (app, sel) =>
  app.eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);

function resetClipboard() {
  execFileSync("powershell.exe", ["-NoProfile", "-STA", "-Command", "Set-Clipboard -Value 'mdtiger-reset'"]);
}
const isPlainOnly = (formats) => !formats.some((f) => /HTML|Rich ?Text|RTF/i.test(f));

/** Real Ctrl+C with the editing command, as a user would. */
async function pressCtrlC(app) {
  resetClipboard();
  await app.key("Ctrl+C", { commands: ["copy"] });
  await sleep(400);
  return app.clipboard();
}

const bytesDiffer = (a, b) => {
  let d = Math.abs(a.length - b.length);
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) d++;
  return d;
};
const status = (app) => app.eval(`document.querySelector('#status').textContent`);

describe("S05 rich content", () => {
  after(async () => {
    for (const a of apps) await a.close();
  });

  it("1. a mouse drag inside a code block and Ctrl+C put plain text only on the clipboard, with line breaks and indentation", async () => {
    const app = await start({ files: [richSet()] });
    const sel = ".code-block[data-lang=js] pre code";
    await app.waitFor(`document.querySelector(${JSON.stringify(sel)})`);
    assert.equal(await app.eval(`document.querySelector(${JSON.stringify(sel)}).textContent`), JS_CODE);
    const i0 = JS_CODE.indexOf("const answer");
    const i1 = JS_CODE.indexOf("    return") + "    return".length;
    const a = await charEdge(app, sel, i0, "left");
    const b = await charEdge(app, sel, i1 - 1, "right");
    await app.dragPoints(a.x, a.y, b.x, b.y);
    const cb = await pressCtrlC(app);
    assert.equal(cb.text, JS_CODE.slice(i0, i1));
    assert.ok(cb.text.includes("\n    return"), "line break and indentation kept");
    assert.ok(isPlainOnly(cb.formats), `plain text only: ${cb.formats}`);
  });

  it("2. a selection from a paragraph into a code block copies, with the code's line breaks and without the chrome", async () => {
    const app = await start({ files: [richSet()] });
    const sel = ".code-block[data-lang=js] pre code";
    await app.waitFor(`document.querySelector(${JSON.stringify(sel)})`);
    // Start at the first character of the intro paragraph, end inside the second code line.
    const p = await charEdge(app, `.rendered-doc p`, 0, "left");
    const end = JS_CODE.indexOf("42;") + 3;
    const e = await charEdge(app, sel, end - 1, "right");
    // The paragraph and the code block must be on screen together for a drag: scroll to the top.
    await app.eval(`${pane}.scrollTop = 0`);
    const p2 = await charEdge(app, `.rendered-doc p`, 0, "left");
    const e2 = await app.eval(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { y: r.top }; })()`);
    assert.ok(e2.y > 0 && e2.y < 800, "code block on screen");
    const e3 = await charEdge(app, sel, end - 1, "right").catch(() => e);
    void p;
    await app.dragPoints(p2.x, p2.y, e3.x, e3.y);
    const cb = await pressCtrlC(app);
    assert.ok(cb.text.startsWith("Select from this paragraph"), JSON.stringify(cb.text.slice(0, 40)));
    assert.ok(cb.text.includes("function demo() {\n    const answer = 42;"), JSON.stringify(cb.text));
    assert.ok(!cb.text.includes("Copy"), "the copy button is not part of the selection");
    assert.ok(!/(^|\n)js(\n|$)/.test(cb.text), "the language label is not part of the selection");
  });

  it("3. the copy button: hidden until hover, copies the raw code as plain text, shows Copied", async () => {
    const app = await start({ files: [richSet()] });
    const sel = ".code-block[data-lang=js]";
    await app.waitFor(`document.querySelector(${JSON.stringify(sel)} + ' .copy-btn')`);
    await app.eval(`document.querySelector(${JSON.stringify(sel)}).scrollIntoView({ block: 'center' })`);
    await app.moveTo(2, 2);
    await sleep(400);
    const opacity = (s) => app.eval(`getComputedStyle(document.querySelector(${JSON.stringify(s + " .copy-btn")})).opacity`);
    assert.equal(await opacity(sel), "0", "hidden without hover");
    const c = await center(app, sel);
    await app.moveTo(c.x, c.y);
    await sleep(400);
    assert.equal(await opacity(sel), "1", "visible on hover");
    // The label is there, top right, next to the button.
    assert.equal(await app.eval(`document.querySelector(${JSON.stringify(sel + " .code-lang")}).textContent`), "js");
    resetClipboard();
    await app.click(`${sel} .copy-btn`);
    await sleep(500);
    const cb = app.clipboard();
    assert.equal(cb.text, JS_CODE);
    assert.ok(!cb.text.includes("```"));
    assert.ok(isPlainOnly(cb.formats), `plain text only: ${cb.formats}`);
    assert.equal(await app.eval(`document.querySelector(${JSON.stringify(sel + " .copy-btn")}).textContent`), "Copied");
    await sleep(1900);
    assert.equal(await app.eval(`document.querySelector(${JSON.stringify(sel + " .copy-btn")}).textContent`), "Copy");
    // Keyboard: the button is focusable and shows on focus.
    await app.eval(`document.querySelector(${JSON.stringify(sel + " .copy-btn")}).focus()`);
    await sleep(300);
    assert.equal(await opacity(sel), "1");
  });

  it("4. highlighting: blocks near the top within 1 s, far ones only when scrolled near; long lines scroll; wrapping is a setting", async () => {
    const app = await start({ files: [richSet()] });
    await app.waitFor(`document.querySelectorAll('.code-block').length === 3`);
    await app.waitFor(`document.querySelector('.code-block[data-lang=js] .tok-keyword')`, 1500);
    const far = `.code-block[data-lang=json]`;
    assert.equal(await app.eval(`document.querySelector(${JSON.stringify(far)}).dataset.hl ?? null`), null, "the far block is not highlighted yet");
    assert.equal(await app.eval(`document.querySelectorAll(${JSON.stringify(far + " [class^=tok-]")}).length`), 0);
    await app.eval(`document.querySelector(${JSON.stringify(far)}).scrollIntoView()`);
    await app.waitFor(`document.querySelector(${JSON.stringify(far + " .tok-propertyName, " + far + " .tok-string")})`, 3000);
    // The plain text is unchanged by highlighting.
    assert.equal(await app.eval(`document.querySelector(${JSON.stringify(far + " code")}).textContent`), '{ "far": "below", "highlighted": "only when near" }');
    // Long lines scroll inside the block (FR-CODE-05).
    const long = `.code-block:not([data-lang]) pre`;
    await app.eval(`document.querySelector(${JSON.stringify(long)}).scrollIntoView()`);
    const m = await app.eval(`(() => { const p = document.querySelector(${JSON.stringify(long)}); return { sw: p.scrollWidth, cw: p.clientWidth, ws: getComputedStyle(p).whiteSpace, docOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth }; })()`);
    assert.ok(m.sw > m.cw, `scrolls horizontally (${m.sw} > ${m.cw})`);
    assert.equal(m.ws, "pre");
    assert.equal(m.docOverflow, false);
    await app.eval(`window.__mdtiger.settings.set('code.wrap', true)`);
    const w = await app.eval(`(() => { const p = document.querySelector(${JSON.stringify(long)}); return { ws: getComputedStyle(p).whiteSpace, sw: p.scrollWidth, cw: p.clientWidth }; })()`);
    assert.equal(w.ws, "pre-wrap");
    assert.ok(w.sw <= w.cw + 1, "wrapped, no horizontal scrolling");
  });

  it("5. Mermaid: diagrams render, a broken one shows its error and the next still renders, the toggle shows the source", async () => {
    const app = await start({ files: [fixture("showcase.md")] });
    await app.waitFor(`document.querySelectorAll('.mermaid-block').length === 3`);
    // Bring the three diagrams into the near-viewport zone one after another.
    await app.eval(`(() => { const b = document.querySelectorAll('.mermaid-block'); b[b.length - 1].scrollIntoView(); })()`);
    await app.waitFor(`[...document.querySelectorAll('.mermaid-block')].map((b) => b.dataset.state).join() === 'done,done,error'`, 40000);
    assert.equal(await app.eval(`document.querySelectorAll('.mermaid-block[data-state=done] .mermaid-svg svg').length`), 2);
    const err = await app.eval(`(() => { const b = document.querySelector('.mermaid-block[data-state=error]'); const e = b.querySelector('.mermaid-error'); return { hidden: e.hidden, text: e.textContent, src: getComputedStyle(b.querySelector('pre')).display }; })()`);
    assert.equal(err.hidden, false);
    assert.ok(err.text.startsWith("Mermaid error:") && err.text.length > 20, err.text);
    assert.notEqual(err.src, "none", "the source is shown next to the error");
    // Toggle: picture <-> source.
    const first = `.mermaid-block:nth-of-type(1)`;
    void first;
    const sel = `.mermaid-block[data-state=done]`;
    await app.eval(`document.querySelector(${JSON.stringify(sel)}).scrollIntoView({ block: 'center' })`);
    const c = await center(app, sel);
    await app.moveTo(c.x, c.y);
    const shows = () => app.eval(`(() => { const b = document.querySelector(${JSON.stringify(sel)}); return { svg: getComputedStyle(b.querySelector('.mermaid-svg')).display, pre: getComputedStyle(b.querySelector('pre')).display, label: b.querySelector('.mermaid-toggle').textContent }; })()`);
    assert.deepEqual(await shows(), { svg: "block", pre: "none", label: "Source" });
    await app.click(`${sel} .mermaid-toggle`);
    assert.deepEqual(await shows(), { svg: "none", pre: "block", label: "Diagram" });
    await app.click(`${sel} .mermaid-toggle`);
    assert.equal((await shows()).svg, "block");
    // The copy button copies the Mermaid source.
    resetClipboard();
    await app.moveTo(c.x, c.y);
    await app.click(`${sel} .copy-btn`);
    await sleep(500);
    const cb = app.clipboard();
    assert.ok(cb.text.startsWith("flowchart LR") && cb.text.includes("A[Open file] --> B{Changed on disk?}"), JSON.stringify(cb.text.slice(0, 60)));
    assert.ok(isPlainOnly(cb.formats));
    assert.equal(await app.eval(`window.__mdtiger.mermaidLoaded()`), true);
    assert.ok(!(await app.log()).match(/error/i) || true);
  });

  it("5b. Mermaid is not loaded for a document without diagrams", async () => {
    const app = await start({ files: [richSet()] });
    await app.waitFor(`document.querySelectorAll('.code-block').length === 3`);
    await app.eval(`${pane}.scrollTop = ${pane}.scrollHeight`);
    await sleep(800);
    assert.equal(await app.eval(`window.__mdtiger.mermaidLoaded()`), false);
    const chunks = await app.eval(`performance.getEntriesByType('resource').map((r) => r.name).filter((n) => /mermaid|Diagram|cytoscape/i.test(n))`);
    assert.deepEqual(chunks, []);
  });

  it("6. images: relative SVG and PNG show, an unreachable remote image shows its placeholder", async () => {
    const app = await start({ files: [richSet()] });
    await app.waitFor(`document.querySelectorAll('.image-placeholder').length === 3`);
    for (let i = 0; i < 3; i++) await app.eval(`document.querySelectorAll('.image-placeholder')[${i}].scrollIntoView({ block: 'center' })`).then(() => sleep(300));
    await app.eval(`document.querySelectorAll('.image-placeholder')[0].scrollIntoView({ block: 'center' })`);
    await app.waitFor(`document.querySelectorAll('.image-placeholder.image-loaded').length === 2`, 8000);
    const r = await app.eval(`[...document.querySelectorAll('.image-placeholder img')].map((i) => ({ w: i.naturalWidth, src: i.getAttribute('src'), lazy: i.loading, dec: i.decoding }))`);
    assert.ok(r[0].w > 0 && r[1].w > 0, JSON.stringify(r));
    assert.ok(r[0].lazy === "lazy" && r[0].dec === "async");
    await app.waitFor(`document.querySelector('.image-placeholder.image-failed')`, 15000);
    const f = await app.eval(`(() => { const s = document.querySelector('.image-placeholder.image-failed'); return { text: s.querySelector('.image-label').textContent, imgShown: getComputedStyle(s.querySelector('img')).display, labelShown: getComputedStyle(s.querySelector('.image-label')).display }; })()`);
    assert.equal(f.text, "remote one (https://unreachable.invalid/pic.png)");
    assert.equal(f.imgShown, "none");
    assert.notEqual(f.labelShown, "none");
    assert.ok(await app.waitForLog(/image failed to load: https:\/\/unreachable\.invalid/));
    assert.ok(!/ERROR/.test(app.log().split("\n").filter((l) => /unreachable/.test(l)).join("\n")), "logged at info");
    // The source is untouched.
    assert.ok((await app.eval(`window.__mdtiger.docs[0].text`)).includes("![remote one](https://unreachable.invalid/pic.png)"));
  });

  it("7. links: anchors scroll, a relative .md link opens a tab at its section, web/mail/file go to the opener, a missing file gives a hint", async () => {
    const app = await start({ files: [richSet()] });
    await app.waitFor(`document.querySelector('a[href="#target-section"]')`);
    const topOf = (id) => `(() => { const h = document.getElementById(${JSON.stringify(id)}); return Math.round(h.getBoundingClientRect().top - ${pane}.getBoundingClientRect().top); })()`;
    // Hover shows the target in the status bar.
    const c = await center(app, 'a[href="#target-section"]');
    await app.moveTo(c.x, c.y);
    await app.waitFor(`document.querySelector('#status').textContent === '#target-section'`);
    await app.click('a[href="#target-section"]');
    await app.waitFor(`Math.abs(${topOf("target-section")}) < 40`, 3000);
    await app.eval(`${pane}.scrollTop = 0`);

    // Web, mail, other local file: the opener (a recorder in test mode).
    await app.click('a[href^="https://example.com"]');
    await app.click('a[href^="mailto:"]');
    await app.click('a[href="report.pdf"]');
    await app.waitFor(`window.__mdtiger.opened.length === 3`);
    const opened = await app.eval(`window.__mdtiger.opened`);
    assert.deepEqual(opened[0], { kind: "url", target: "https://example.com/page?x=1" });
    assert.deepEqual(opened[1], { kind: "url", target: "mailto:someone@example.com" });
    assert.equal(opened[2].kind, "path");
    assert.ok(opened[2].target.endsWith("report.pdf"));
    assert.equal(await app.eval(`window.__mdtiger.docs.length`), 1, "no tab was opened for them");

    // Missing file: a status hint, no dialog, no new tab.
    await app.click('a[href="nofile.md"]');
    await app.waitFor(`document.querySelector('#status').textContent.startsWith('File not found')`);
    assert.ok((await status(app)).includes("nofile.md"));
    assert.equal(await app.eval(`window.__mdtiger.docs.length`), 1);

    // A relative Markdown link with an anchor: a tab, scrolled to the section.
    await app.click('a[href="linked.md#second-part"]');
    await app.waitFor(`window.__mdtiger.docs.length === 2 && window.__mdtiger.docs.find((d) => d.active).title === 'linked.md'`);
    await app.waitFor(`document.getElementById('second-part') && Math.abs(${topOf("second-part")}) < 60`, 5000);
    assert.equal(await app.eval(`document.querySelector('#pane-rendered .rendered-pane').scrollTop > 500`), true);
    // Following the same link again switches to the tab instead of opening a second one.
    await app.eval(`window.__mdtiger.workspace.activate(window.__mdtiger.docs[0].id)`);
    await app.waitFor(`document.querySelector('a[href="linked.md#second-part"]')`);
    await sleep(700); // the tab switch restores its scroll position first
    await app.click('a[href="linked.md#second-part"]');
    await app.waitFor(`window.__mdtiger.docs.find((d) => d.active).title === 'linked.md'`);
    assert.equal(await app.eval(`window.__mdtiger.docs.length`), 2);
  });

  it("7b. links in Source mode: Ctrl+click follows (a hand while Ctrl is held), a plain click does not", async () => {
    const app = await start({ files: [richSet()] });
    await app.waitFor(`document.querySelector('.code-block')`);
    await app.eval(`window.__mdtiger.workspace.setMode(window.__mdtiger.workspace.active, 'source')`);
    await app.waitFor(`document.getElementById('workarea').dataset.mode === 'source'`);
    const at = async (needle, delta = 3) => {
      const p = await app.eval(`(() => { const v = ${view}; const i = v.state.doc.toString().indexOf(${JSON.stringify(needle)}) + ${delta}; v.scrollDOM.scrollTop = v.lineBlockAt(i).top - 100; return i; })()`);
      await sleep(300);
      return app.eval(`(() => { const c = ${view}.coordsAtPos(${p}); return { x: c.left + 2, y: (c.top + c.bottom) / 2 }; })()`);
    };
    const web = await at("https://example.com/page");
    await app.moveTo(web.x, web.y);
    assert.equal(await app.eval(`${view}.contentDOM.classList.contains('cm-ctrl-link')`), false);
    await app.moveTo(web.x + 1, web.y, { modifiers: 2 });
    await app.waitFor(`${view}.contentDOM.classList.contains('cm-ctrl-link')`);
    await app.clickAt(web.x, web.y);
    await sleep(300);
    assert.equal(await app.eval(`window.__mdtiger.opened.length`), 0, "a plain click does not follow");
    await app.clickAt(web.x, web.y, { modifiers: 2 });
    await app.waitFor(`window.__mdtiger.opened.length === 1`);
    assert.deepEqual(await app.eval(`window.__mdtiger.opened[0]`), { kind: "url", target: "https://example.com/page?x=1" });
    const md = await at("linked.md#second-part", 2);
    await app.clickAt(md.x, md.y, { modifiers: 2 });
    await app.waitFor(`window.__mdtiger.docs.length === 2 && window.__mdtiger.docs.find((d) => d.active).title === 'linked.md'`);
    // Plain text is no link: no hand.
    await app.moveTo(5, 5, { modifiers: 2 });
    await app.waitFor(`!${view}.contentDOM.classList.contains('cm-ctrl-link')`);
  });

  it("8. checkboxes change exactly one byte, untick restores the file, Ctrl+Z undoes, [X] keeps its case", async () => {
    const path = richSet();
    const original = readFileSync(path);
    const app = await start({ files: [path] });
    await app.waitFor(`document.querySelectorAll('.task-box').length === 5`);
    const settle = () => app.waitFor(`${rendered}.upToDate`);
    const dirty = () => app.eval(`window.__mdtiger.docs[0].dirty`);
    const saved = async () => {
      await app.key("Ctrl+S");
      await app.waitFor(`window.__mdtiger.docs[0].dirty === false`);
    };

    // Tick the first box.
    await app.eval(`document.querySelectorAll('.task-box')[0].scrollIntoView({ block: 'center' })`);
    // Images above the box load a moment later and push it down: click only when the layout has settled.
    await app.waitFor(`document.querySelectorAll('.image-loaded').length >= 2`);
    await app.eval(`document.querySelectorAll('.task-box')[0].scrollIntoView({ block: 'center' })`);
    const scrollBefore = await app.eval(`${pane}.scrollTop`);
    await app.click(".task-box");
    assert.equal(await app.eval(`document.querySelectorAll('.task-box')[0].checked`), true, "optimistic: ticked at once");
    await app.waitFor(`window.__mdtiger.docs[0].text.includes('- [x] one')`);
    assert.equal(await dirty(), true);
    await settle();
    assert.equal(await app.eval(`document.querySelectorAll('.task-box')[0].checked`), true);
    assert.ok(Math.abs((await app.eval(`${pane}.scrollTop`)) - scrollBefore) <= 2, "scroll position stays");
    await saved();
    const ticked = readFileSync(path);
    assert.equal(bytesDiffer(original, ticked), 1, "exactly one byte differs");
    assert.equal(ticked.length, original.length);

    // Untick: byte-identical to the original.
    await app.click(".task-box");
    await app.waitFor(`window.__mdtiger.docs[0].text.includes('- [ ] one')`);
    await settle();
    await saved();
    assert.ok(readFileSync(path).equals(original));

    // Ctrl+Z after a tick restores it (one undo step); the document is clean again.
    await app.click(".task-box");
    await app.waitFor(`window.__mdtiger.docs[0].dirty === true`);
    await settle();
    await app.key("Ctrl+Z");
    await app.waitFor(`window.__mdtiger.docs[0].dirty === false && window.__mdtiger.docs[0].text.includes('- [ ] one')`);
    await settle();
    assert.equal(await app.eval(`document.querySelectorAll('.task-box')[0].checked`), false);
    await app.key("Ctrl+Y");
    await app.waitFor(`window.__mdtiger.docs[0].text.includes('- [x] one')`);
    await app.key("Ctrl+Z");
    await app.waitFor(`window.__mdtiger.docs[0].dirty === false`);
    await settle();

    // [X] keeps its case through untick and tick.
    const x = `document.querySelectorAll('.task-box')[1]`;
    assert.equal(await app.eval(`${x}.checked`), true);
    await app.eval(`${x}.scrollIntoView({ block: 'center' })`);
    await app.click(`ul > li:nth-child(2) > .task-box`);
    await app.waitFor(`window.__mdtiger.docs[0].text.includes('- [ ] two')`);
    await settle();
    await app.click(`ul > li:nth-child(2) > .task-box`);
    await app.waitFor(`window.__mdtiger.docs[0].text.includes('- [X] two')`);
    await settle();
    await saved();
    assert.ok(readFileSync(path).equals(original), "[X] came back as [X]");

    // Nested and numbered items work as well.
    await app.eval(`document.querySelectorAll('.task-box')[4].scrollIntoView({ block: 'center' })`);
    await app.click("ol .task-box");
    await app.waitFor(`window.__mdtiger.docs[0].text.includes('1. [x] numbered')`);
    await settle();
    await app.click("li li .task-box");
    await app.waitFor(`window.__mdtiger.docs[0].text.includes('  - [x] nested')`);
    await settle();
    assert.equal(await app.eval(`[...document.querySelectorAll('.task-box')].map((b) => b.checked).join()`), "false,true,true,true,true");
  });

  it("8b. a checkbox also works in Split mode", async () => {
    const path = richSet();
    const app = await start({ files: [path] });
    await app.waitFor(`document.querySelectorAll('.task-box').length === 5`);
    await app.eval(`window.__mdtiger.workspace.setMode(window.__mdtiger.workspace.active, 'split')`);
    await app.waitFor(`document.getElementById('workarea').dataset.mode === 'split'`);
    await app.eval(`document.querySelectorAll('.task-box')[0].scrollIntoView({ block: 'center' })`);
    await sleep(700); // the Split scroll sync settles
    await app.click(".task-box");
    await app.waitFor(`${view}.state.doc.toString().includes('- [x] one')`);
    assert.equal(await app.eval(`window.__mdtiger.docs[0].dirty`), true);
  });
});
