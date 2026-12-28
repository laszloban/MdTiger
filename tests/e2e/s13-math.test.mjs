// S13 end-to-end suite: TeX math rendering, the math autocomplete and the TeX math help, against the real
// release exe (Windows, WebView2 over CDP, like every e2e suite).

import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import { fixture, launchApp, sleep } from "./lib/app.mjs";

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

const E = (app, js) => app.eval(js);
const ws = `window.__mdtiger.workspace`;
const view = `${ws}.active.view`;
const pane = `document.querySelector('#pane-rendered .rendered-pane')`;
const text = (app) => E(app, `${ws}.active.text`);
const setMode = (app, mode) => E(app, `${ws}.setMode(${ws}.active, ${JSON.stringify(mode)})`);
/** Whether the page has fetched the MathJax chunk (resource timing, so no app hook is needed). */
const mathjaxFetched = (app) => E(app, `performance.getEntriesByType('resource').some((r) => /\\/mathjax-[\\w-]+\\.js$/.test(r.name))`);
/** Puts the source cursor at the end of `text` and focuses the editor. */
const cursorAt = (app, pos) => E(app, `(() => { const v = ${view}; v.focus(); v.dispatch({ selection: { anchor: ${pos} }, scrollIntoView: true }); return true; })()`);
const setDoc = (app, body, pos = body.length) =>
  E(app, `(() => { const v = ${view}; v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: ${JSON.stringify(body)} }, selection: { anchor: ${pos} } }); v.focus(); return true; })()`);
const optionLabels = (app) => E(app, `[...document.querySelectorAll('.cm-tooltip-autocomplete li .cm-completionLabel')].map((e) => e.textContent)`);
const errorDialogs = (app) => E(app, `document.querySelectorAll('dialog[open], .dialog-overlay, #dialog').length`);

describe("S13 TeX math", () => {
  after(async () => {
    for (const a of apps) await a.close();
  });

  it("1. a document without math never loads MathJax", async () => {
    const app = await start({ files: [fixture("plain.md")] });
    await app.waitFor(`!!${ws}.active && ${pane}.querySelector('.rendered-doc').childElementCount > 0`);
    await sleep(800);
    assert.equal(await mathjaxFetched(app), false);
  });

  it("2. inline, display, fenced and broken math render, without an error dialog", async () => {
    const app = await start({ files: [fixture("math.md")] });
    await app.waitFor(`!!${ws}.active`);
    await setMode(app, "rendered");
    await app.waitFor(`${pane}.querySelectorAll('.math-inline[data-state="done"] svg').length >= 2`, 20000);
    assert.equal(await mathjaxFetched(app), true);
    const facts = await E(
      app,
      `(() => {
        const doc = ${pane}.querySelector('.rendered-doc');
        const inline = [...doc.querySelectorAll('.math-inline')];
        const block = [...doc.querySelectorAll(':scope > div.math-display')];
        return {
          euler: inline.find((e) => e.dataset.tex === 'e^{i\\\\pi} + 1 = 0')?.dataset.state,
          inParagraph: doc.querySelector('p > span.math-display')?.dataset.tex,
          blocks: block.length,
          fenced: block.find((e) => e.dataset.fence)?.dataset.tex,
          money: doc.textContent.includes('it costs $5 and $10'),
          codeDollar: [...doc.querySelectorAll('code')].some((c) => c.textContent === '$x$'),
          aria: inline[0]?.getAttribute('aria-label'),
        };
      })()`,
    );
    assert.equal(facts.euler, "done");
    assert.equal(facts.inParagraph, "\\sum_{i=1}^{n} i = \\frac{n(n+1)}{2}");
    assert.equal(facts.blocks, 3, "the $$ block, the fenced block and the last formula");
    assert.equal(facts.fenced, "\\mathbb{R}^n \\to \\mathcal{L}(V, W)");
    assert.equal(facts.money, true);
    assert.equal(facts.codeDollar, true);
    assert.ok(facts.aria, "formulas have an aria-label");
    // The broken ones: their source in an error box, the message in the title.
    await E(app, `[...${pane}.querySelectorAll('.math-inline')].find((e) => e.dataset.tex.includes('nosuchmacro')).scrollIntoView({ block: 'center' })`);
    await app.waitFor(`${pane}.querySelectorAll('.math-inline.math-error').length === 2`, 10000);
    const errors = await E(app, `[...${pane}.querySelectorAll('.math-error')].map((e) => ({ text: e.textContent, title: e.title }))`);
    assert.deepEqual(
      errors.map((e) => e.text),
      ["$\\frac{a$", "$\\nosuchmacro x$"],
    );
    for (const e of errors) assert.match(e.title, /^TeX error: /);
    assert.equal(await errorDialogs(app), 0, "no dialog");
  });

  it("3. display math stays one block in Split scroll sync", async () => {
    const app = await start({ files: [fixture("math.md")] });
    await app.waitFor(`!!${ws}.active`);
    await setMode(app, "split");
    await app.waitFor(`${pane}.querySelectorAll('.rendered-doc > div.math-display').length === 3`);
    // Scroll the source so the middle of the last $$ block is at the top: the rendered pane shows that block.
    const delta = await E(
      app,
      `(async () => {
        const v = ${view};
        const src = v.state.doc.toString();
        const at = src.lastIndexOf('x = \\\\frac');
        v.scrollDOM.scrollTop = v.lineBlockAt(at).top;
        v.scrollDOM.dispatchEvent(new Event('scroll'));
        await new Promise((r) => setTimeout(r, 600));
        const block = [...${pane}.querySelectorAll('.rendered-doc > div.math-display')].pop();
        const from = +block.dataset.from, to = +block.dataset.to;
        const r = block.getBoundingClientRect(), p = ${pane}.getBoundingClientRect();
        return { inRange: from < at && at < to, top: r.top - p.top, bottom: r.bottom - p.top };
      })()`,
    );
    assert.equal(delta.inRange, true, "the block's offsets span its source");
    assert.ok(delta.top <= 40 && delta.bottom >= 0, `the block is at the top of the rendered pane (${JSON.stringify(delta)})`);
  });

  it("4. typing $\\al in Source opens the list with \\alpha first; Enter inserts it; \\frac with Tab fills both fields", async () => {
    const app = await start({ files: [fixture("plain.md")] });
    await app.waitFor(`!!${ws}.active`);
    await setMode(app, "source");
    await setDoc(app, "Formula: ");
    await app.type("$\\al");
    await app.waitFor(`!!document.querySelector('.cm-tooltip-autocomplete')`);
    assert.equal((await optionLabels(app))[0], "\\alpha");
    const last = (await optionLabels(app)).pop();
    assert.equal(last, "Math help");
    await app.key("Enter");
    await app.waitFor(`!document.querySelector('.cm-tooltip-autocomplete')`);
    assert.equal(await text(app), "Formula: $\\alpha");
    await app.type(" + \\frac");
    await app.waitFor(`!!document.querySelector('.cm-tooltip-autocomplete')`);
    assert.equal((await optionLabels(app))[0], "\\frac");
    await app.key("Enter");
    await app.waitFor(`${ws}.active.text.includes('\\\\frac{numerator}{denominator}')`);
    await app.type("a");
    await app.key("Tab");
    await app.type("b");
    await app.key("Tab");
    await app.type("$");
    assert.equal(await text(app), "Formula: $\\alpha + \\frac{a}{b}$");
    // Outside math nothing pops up.
    await app.type(" and \\al");
    await sleep(500);
    assert.equal(await E(app, `!!document.querySelector('.cm-tooltip-autocomplete')`), false);
  });

  it("5. the help opens from the palette, filters, and Insert puts the source at the cursor", async () => {
    const app = await start({ files: [fixture("plain.md")] });
    await app.waitFor(`!!${ws}.active`);
    await setMode(app, "source");
    await setDoc(app, "Before  after", "Before ".length);
    await app.key("Ctrl+Shift+P");
    await app.waitFor(`document.activeElement?.id === 'palette-input'`);
    await app.type("TeX math help");
    await app.waitFor(`document.querySelector('.palette-item')?.dataset.command === 'help.math'`);
    await app.key("Enter");
    await app.waitFor(`!!document.getElementById('math-help') && !document.getElementById('math-help').hidden && document.activeElement?.id === 'math-help-filter'`);
    // The editor keeps working: the panel is not modal.
    assert.equal(await E(app, `!!document.querySelector('#math-help[aria-modal], .dialog-overlay')`), false);
    await app.type("binom");
    await app.waitFor(`[...document.querySelectorAll('.math-help-source')].some((e) => e.textContent === '\\\\binom{n}{k}')`);
    await app.waitFor(`!!document.querySelector('.math-help-entry .math-help-pic svg')`, 15000);
    await cursorAt(app, "Before ".length);
    const insert = `[...document.querySelectorAll('.math-help-entry')].find((e) => e.querySelector('.math-help-source').textContent === '\\\\binom{n}{k}').querySelector('.math-help-insert')`;
    await app.waitFor(`!${insert}.disabled`);
    await E(app, `${insert}.click()`);
    assert.equal(await text(app), "Before $\\binom{n}{k}$ after");
    // Esc in the panel closes it.
    await E(app, `document.getElementById('math-help-filter').focus()`);
    await app.key("Escape");
    await app.waitFor(`document.getElementById('math-help').hidden`);
  });

  it("6. the Math help row of the list opens the help filtered to what was typed", async () => {
    const app = await start({ files: [fixture("plain.md")] });
    await app.waitFor(`!!${ws}.active`);
    await setMode(app, "source");
    await setDoc(app, "");
    await app.type("$\\matr");
    await app.waitFor(`!!document.querySelector('.cm-tooltip-autocomplete')`);
    await E(app, `[...document.querySelectorAll('.cm-tooltip-autocomplete li')].pop().dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))`);
    await app.waitFor(`!!document.getElementById('math-help') && !document.getElementById('math-help').hidden`);
    assert.equal(await E(app, `document.getElementById('math-help-filter').value`), "matr");
  });
});
