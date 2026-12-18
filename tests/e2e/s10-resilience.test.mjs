// S10 end-to-end suite: files changed outside MdTiger (reload, banner, deleted, temp-file saves), own saves, resume from sleep,
// failed images retried when the network is back, a killed renderer with banners, against the real release exe.
// The performance targets are checked by `npm run perf` (tests/perf), not here.
//
// These tests use the real keyboard and mouse (through the debugging port): leave the machine alone while they run.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import { execFileSync } from "node:child_process";
import { copyFileSync } from "node:fs";
import { ROOT, getRunDir, launchApp, sleep } from "./lib/app.mjs";

const apps = [];
const start = async (opts = {}) => {
  for (const old of apps) await old.close();
  const a = await launchApp(opts);
  apps.push(a);
  await a.waitFor(`document.visibilityState === 'visible'`);
  await a.waitFor(`!!(window.__mdtiger && window.__mdtiger.workspace)`);
  await a.focusWindow();
  return a;
};
after(async () => {
  for (const a of apps) await a.close();
});

const ws = `window.__mdtiger.workspace`;
let counter = 0;
/** A new file with this text in the run folder; returns its path. */
function tempDoc(text, name = `doc${++counter}.md`) {
  const p = join(getRunDir(), "s10", name);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, text);
  return p;
}
const sections = (n, extra = "") => Array.from({ length: n }, (_, i) => `## Section ${i + 1}\n\n${extra}Paragraph of section ${i + 1}. ${"Lorem ipsum dolor sit amet. ".repeat(12)}\n`).join("\n");
const text = (app) => app.eval(`${ws}.active.text`);
const bannerShown = (app) => app.eval(`!document.getElementById('banner').hidden`);
const statusText = (app) => app.eval(`document.getElementById('status').textContent`);
/** Replaces the whole editor text with a CodeMirror transaction (a local edit). */
const editAppend = (app, s) => app.eval(`(() => { const v = ${ws}.active.view; v.dispatch({ changes: { from: v.state.doc.length, insert: ${JSON.stringify(s)} } }); })()`);
const click = (app, id) => app.eval(`document.getElementById(${JSON.stringify(id)}).click()`);

describe("S10 resilience", () => {
  it("1. a change on disk without local edits reloads silently and keeps the reading position", async () => {
    const original = `# Title\n\n${sections(80)}`;
    const path = tempDoc(original);
    const app = await start({ files: [path] });
    await app.waitFor(`${ws}.active && ${ws}.active.text.length > 0`);
    await app.eval(`${ws}.setMode(${ws}.active, 'rendered')`);
    const target = original.indexOf("## Section 50");
    await app.eval(`(() => { const d = ${ws}.active; d.rendered.renderNow(); d.rendered.scrollToPos(${target}); })()`);
    await app.waitFor(`${ws}.active.rendered.topSourcePos() === ${target}`);
    // The file grows above the reader and changes below.
    const changed = `# Title\n\nNew intro paragraph added outside.\n\n${sections(80).replace("Paragraph of section 80", "Edited section 80")}`;
    writeFileSync(path, changed);
    await app.waitFor(`${ws}.active.text.includes('New intro paragraph')`);
    assert.equal(await text(app), changed);
    const newTarget = changed.indexOf("## Section 50");
    await app.waitFor(`${ws}.active.rendered.topSourcePos() === ${newTarget}`);
    assert.equal(await bannerShown(app), false, "no banner");
    assert.match(await statusText(app), /Reloaded – changed outside MdTiger/);
    const d = await app.eval(`window.__mdtiger.docs[0]`);
    assert.equal(d.dirty, false);
    assert.match(app.log(), /reloaded .*: changed outside MdTiger/);
  });

  it("2. with local edits a banner asks: Keep mine overwrites on save, Reload shows the outside text (one undoable step)", async () => {
    const path = tempDoc("# Doc\n\nOriginal line.\n");
    const app = await start({ files: [path] });
    await app.waitFor(`${ws}.active && ${ws}.active.text.length > 0`);
    await editAppend(app, "\nMy local line.\n");
    writeFileSync(path, "# Doc\n\nOriginal line.\n\nOutside line.\n");
    await app.waitFor(`!!document.getElementById('banner-keep')`);
    assert.match(await app.eval(`document.getElementById('banner-text').textContent`), /Changed on disk/);
    assert.ok((await text(app)).includes("My local line."), "my text is untouched");
    assert.ok(!(await text(app)).includes("Outside line."));
    // Keep mine: the banner goes, the tab stays dirty, a save overwrites the outside change.
    await click(app, "banner-keep");
    await app.waitFor(`document.getElementById('banner').hidden`);
    assert.equal((await app.eval(`window.__mdtiger.docs[0]`)).dirty, true);
    await app.key("Ctrl+S");
    await app.waitFor(`!window.__mdtiger.docs[0].dirty`);
    assert.equal(readFileSync(path, "utf8"), "# Doc\n\nOriginal line.\n\nMy local line.\n");
    // Fresh round: edit, outside change, Reload.
    await editAppend(app, "Second local line.\n");
    writeFileSync(path, "# Doc\n\nCompletely different.\n");
    await app.waitFor(`!!document.getElementById('banner-reload')`);
    await click(app, "banner-reload");
    await app.waitFor(`${ws}.active.text === '# Doc\\n\\nCompletely different.\\n'`);
    assert.equal(await bannerShown(app), false);
    assert.equal((await app.eval(`window.__mdtiger.docs[0]`)).dirty, false);
    // The reload is one transaction in the history: undo brings the edited text back.
    await app.eval(`window.__mdtiger.commands.run('edit.undo')`);
    await app.waitFor(`${ws}.active.text.includes('Second local line.')`);
    assert.equal((await app.eval(`window.__mdtiger.docs[0]`)).dirty, true);
  });

  it("3. a save by another editor (temp file, then rename over the file) is noticed", async () => {
    const path = tempDoc("# Rename\n\nBefore.\n");
    const app = await start({ files: [path] });
    await app.waitFor(`${ws}.active && ${ws}.active.text.length > 0`);
    const tmp = path + ".other-editor.tmp";
    writeFileSync(tmp, "# Rename\n\nAfter the rename.\n");
    renameSync(tmp, path);
    await app.waitFor(`${ws}.active.text.includes('After the rename.')`);
    assert.equal(await bannerShown(app), false);
  });

  it("4. a deleted file: banner, the text stays and the tab is unsaved; Save recreates it and watching goes on", async () => {
    const path = tempDoc("# Gone\n\nStill here.\n");
    const app = await start({ files: [path] });
    await app.waitFor(`${ws}.active && ${ws}.active.text.length > 0`);
    rmSync(path);
    await app.waitFor(`!!document.getElementById('banner-save')`);
    assert.match(await app.eval(`document.getElementById('banner-text').textContent`), /Deleted on disk/);
    const d = await app.eval(`window.__mdtiger.docs[0]`);
    assert.equal(d.dirty, true);
    assert.equal(d.text, "# Gone\n\nStill here.\n");
    assert.ok(await app.eval(`!!document.querySelector('.tab .tab-external')`), "the tab shows an indicator");
    await click(app, "banner-save");
    await app.waitFor(`document.getElementById('banner').hidden`);
    assert.equal(readFileSync(path, "utf8"), "# Gone\n\nStill here.\n");
    assert.equal((await app.eval(`window.__mdtiger.docs[0]`)).dirty, false);
    // Still watched: a later outside change is picked up.
    writeFileSync(path, "# Gone\n\nBack from the dead.\n");
    await app.waitFor(`${ws}.active.text.includes('Back from the dead.')`);
  });

  it("4b. a file that is deleted and recreated outside is just a change; Close on a deleted file closes the tab", async () => {
    const path = tempDoc("# Again\n\nOne.\n");
    const other = tempDoc("# Other\n", "other.md");
    const app = await start({ files: [path, other] });
    await app.waitFor(`${ws}.docs.length === 2`);
    await app.eval(`${ws}.activate(${ws}.docs[0].id)`);
    rmSync(path);
    await app.waitFor(`!!document.getElementById('banner-save')`);
    writeFileSync(path, "# Again\n\nRecreated.\n");
    await app.waitFor(`${ws}.docs[0].text.includes('Recreated.')`);
    await app.waitFor(`document.getElementById('banner').hidden`);
    assert.equal((await app.eval(`window.__mdtiger.docs[0]`)).dirty, false);
    // Delete again, then Close.
    rmSync(path);
    await app.waitFor(`!!document.getElementById('banner-close')`);
    await click(app, "banner-close");
    await app.waitFor(`${ws}.docs.length === 1`);
    assert.equal(await app.eval(`window.__mdtiger.docs[0].title`), "other.md");
  });

  it("4c. a change to a tab that is not shown is applied; the banner of a hidden tab waits for it", async () => {
    const a = tempDoc("# A\n\nA text.\n", "tab-a.md");
    const b = tempDoc("# B\n\nB text.\n", "tab-b.md");
    const app = await start({ files: [a, b] });
    await app.waitFor(`${ws}.docs.length === 2`);
    await app.eval(`${ws}.activate(${ws}.docs[1].id)`); // B shown, A hidden
    writeFileSync(a, "# A\n\nA changed outside.\n");
    await app.waitFor(`${ws}.docs[0].text.includes('A changed outside.')`);
    assert.equal(await bannerShown(app), false);
    // Edit B... then change B's file while A is shown: B gets the banner when activated.
    await editAppend(app, "B local.\n");
    await app.eval(`${ws}.activate(${ws}.docs[0].id)`);
    writeFileSync(b, "# B\n\nB changed outside.\n");
    await app.waitFor(`!!${ws}.docs[1].banner && ${ws}.docs[1].banner.kind === 'changed'`);
    assert.equal(await bannerShown(app), false, "A is shown, it has no banner");
    assert.ok(await app.eval(`!!document.querySelector('.tab[data-external=changed]')`), "B's tab has the indicator");
    await app.eval(`${ws}.activate(${ws}.docs[1].id)`);
    await app.waitFor(`!!document.getElementById('banner-keep')`);
  });

  it("5. our own save causes no reload and no banner", async () => {
    const path = tempDoc("# Own\n\nText.\n");
    const app = await start({ files: [path] });
    await app.waitFor(`${ws}.active && ${ws}.active.text.length > 0`);
    await editAppend(app, "More.\n");
    await app.key("Ctrl+S");
    await app.waitFor(`!window.__mdtiger.docs[0].dirty`);
    await sleep(1200); // the watcher reports our own write about 200 ms later
    assert.equal(await bannerShown(app), false);
    assert.doesNotMatch(app.log(), /reloaded .*: changed outside MdTiger/);
    assert.doesNotMatch(await statusText(app), /Reloaded/);
    assert.equal(await text(app), "# Own\n\nText.\nMore.\n");
  });

  it("6. a file changed while the machine 'slept' and the watcher missed it is found after the resume", async () => {
    const path = tempDoc("# Sleep\n\nBefore sleep.\n");
    const app = await start({ files: [path] });
    await app.waitFor(`${ws}.active && ${ws}.active.text.length > 0`);
    await app.eval(`window.__TAURI_INTERNALS__.invoke('test_pause_watcher', { paused: true })`);
    writeFileSync(path, "# Sleep\n\nChanged while asleep.\n");
    await sleep(900);
    assert.equal(await text(app), "# Sleep\n\nBefore sleep.\n", "the paused watcher reported nothing");
    await app.eval(`window.__TAURI_INTERNALS__.invoke('test_pause_watcher', { paused: false })`);
    assert.equal(await app.eval(`window.__mdtiger.simulateResume(60000)`), true);
    await app.waitFor(`${ws}.active.text.includes('Changed while asleep.')`);
    await app.waitForLog(/resume detected/);
    // The watcher was re-armed: a later change is seen as before.
    writeFileSync(path, "# Sleep\n\nAfter waking.\n");
    await app.waitFor(`${ws}.active.text.includes('After waking.')`);
  });

  it("7. a remote image that failed is loaded again when the network is back", async () => {
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
    let hits = 0;
    const server = createServer((req, res) => {
      hits++;
      res.writeHead(200, { "content-type": "image/png", "cache-control": "no-store" });
      res.end(png);
    });
    // The "network" is a local server that is not listening yet: the first load is refused, so the image fails.
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const port = server.address().port;
    await new Promise((r) => server.close(r));
    try {
      const path = tempDoc(`# Net\n\n![remote](http://127.0.0.1:${port}/pic.png)\n`);
      const app = await start({ files: [path] });
      await app.waitFor(`${ws}.active && ${ws}.active.text.length > 0`);
      await app.waitFor(`!!document.querySelector('.image-placeholder.image-failed')`, 15000);
      assert.match(await app.eval(`document.querySelector('.image-label').textContent`), /remote \(http:/, "the placeholder shows alt text and URL");
      // The network comes back: the server starts, and Chromium's network emulation goes offline and online again.
      await new Promise((r) => server.listen(port, "127.0.0.1", r));
      await app.cdp("Network.enable");
      await app.eval(`window.__onlineSeen = false; window.addEventListener('online', () => (window.__onlineSeen = true)); true`);
      await app.cdp("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
      await app.cdp("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
      await sleep(800);
      if (!(await app.eval(`window.__onlineSeen`))) {
        // The emulation did not fire the event in this build: send it ourselves (what the OS does when the network returns).
        await app.eval(`window.dispatchEvent(new Event('online'))`);
      }
      await app.waitFor(`!!document.querySelector('.image-placeholder.image-loaded')`, 15000);
      assert.ok(hits >= 1, "the image was requested again");
      assert.equal(await app.eval(`document.querySelector('.image-placeholder').classList.contains('image-failed')`), false);
      assert.match(app.log(), /network is back: retrying failed images/);
    } finally {
      server.close();
    }
  });

  it("8. a killed renderer: dirty tabs in several modes, folds and an open banner come back", async () => {
    const a = tempDoc("# A\n\nA text.\n", "kill-a.md");
    const b = tempDoc("# B\n\nB text.\n", "kill-b.md");
    const c = tempDoc("# C\n\nC text.\n", "kill-c.md");
    const app = await start({ files: [a, b, c] });
    await app.waitFor(`${ws}.docs.length === 3`);
    await app.eval(`(() => {
      const w = ${ws};
      w.setMode(w.docs[0], 'split'); w.setMode(w.docs[1], 'source'); w.setMode(w.docs[2], 'rendered');
      w.docs[2].fold.outline.add('kill-test-fold'); w.saveSession();
      for (const d of [w.docs[0], w.docs[1]]) d.view.dispatch({ changes: { from: d.view.state.doc.length, insert: 'LOCAL EDIT\\n' } });
    })()`);
    await app.waitFor(`${ws}.docs[0].isDirty && ${ws}.docs[1].isDirty`);
    // B also changes on disk: its banner is open.
    writeFileSync(b, "# B\n\nB changed outside.\n");
    await app.waitFor(`${ws}.docs[1].banner && ${ws}.docs[1].banner.kind === 'changed'`);
    await app.eval(`${ws}.activate(${ws}.docs[0].id)`);
    await sleep(1500); // the drafts are written one second after the last edit
    for (const pid of app.rendererPids()) {
      try {
        process.kill(pid);
      } catch {
        /* gone */
      }
    }
    const t0 = Date.now();
    let ok = false;
    while (Date.now() - t0 < 20000 && !ok) {
      try {
        await app.connect(500);
        ok = (await app.eval(`!!(window.__mdtiger && window.__mdtiger.docs.length === 3)`)) === true;
      } catch {
        await sleep(150);
      }
    }
    assert.ok(ok, "the three tabs are back");
    const d = await app.eval(`window.__mdtiger.docs`);
    assert.deepEqual(d.map((x) => x.title), ["kill-a.md", "kill-b.md", "kill-c.md"]);
    assert.deepEqual(d.map((x) => x.mode), ["split", "source", "rendered"]);
    assert.ok(d[0].dirty && d[0].text.includes("LOCAL EDIT"), "A's edit survived");
    assert.equal(d[1].banner, "stale", "B: the changed-on-disk banner is re-derived from the draft (older than the file)");
    assert.equal(d[2].dirty, false);
    assert.equal(await app.eval(`${ws}.docs[2].fold.outline.has('kill-test-fold')`), true, "the outline fold state survived");
    assert.equal(d[0].active, true);
    // B's draft is still there for the user to take.
    await app.eval(`${ws}.activate(${ws}.docs[1].id)`);
    await app.waitFor(`!!document.getElementById('banner-use-draft')`);
    await click(app, "banner-use-draft");
    await app.waitFor(`${ws}.docs[1].text.includes('LOCAL EDIT')`);
    // The watchers work again in the new page.
    writeFileSync(c, "# C\n\nC changed after the restart.\n");
    await app.waitFor(`${ws}.docs[2].text.includes('after the restart')`);
  });

  it("9. a big document (2 MB): the first screen comes first, the rest follows, jumps and external reloads work", async () => {
    const big = join(ROOT, "tests", "fixtures", "big.md");
    if (!existsSync(big)) execFileSync(process.execPath, [join(ROOT, "tools", "make-big.mjs")], { stdio: "ignore" });
    const path = join(getRunDir(), "s10", "big-copy.md");
    mkdirSync(dirname(path), { recursive: true });
    copyFileSync(big, path);
    const app = await start({ files: [path] });
    await app.waitFor(`${ws}.active && ${ws}.active.text.length > 1000000`, 30000);
    await app.waitFor(`${ws}.active.rendered.doc.hasAttribute('data-large')`, 30000);
    // Everything ends up in the page.
    const blocks = await app.eval(`${ws}.active.rendered.blockRanges().length`);
    await app.waitFor(`${ws}.active.rendered.doc.children.length >= ${blocks}`, 30000);
    // A jump far down puts that heading at the top (the outline's way).
    const target = await app.eval(`(() => { const t = ${ws}.active.text; return t.indexOf('# Part 400\\n'); })()`);
    assert.ok(target > 0);
    await app.eval(`${ws}.active.rendered.scrollToPos(${target})`);
    await app.waitFor(`${ws}.active.rendered.topSourcePos() === ${target}`, 10000);
    // An outside change keeps the reading position (the text above the reader grows).
    const grown = readFileSync(path, "utf8").replace("# Big document (generated)\n", "# Big document (generated)\n\nAdded by another program.\n");
    writeFileSync(path, grown);
    await app.waitFor(`${ws}.active.text.includes('Added by another program.')`, 30000);
    const moved = grown.indexOf("# Part 400\n");
    await app.waitFor(`${ws}.active.rendered.topSourcePos() === ${moved}`, 15000);
    assert.equal(await bannerShown(app), false);
  });

  it("10. the custom style file and settings.json are followed by the watcher (no polling)", async () => {
    const app = await start();
    const settingsFile = join(app.profile, "settings.json");
    writeFileSync(settingsFile, JSON.stringify({ "code.wrap": true }));
    await app.waitFor(`document.documentElement.classList.contains('code-wrap')`, 8000);
    writeFileSync(settingsFile, JSON.stringify({ "code.wrap": false }));
    await app.waitFor(`!document.documentElement.classList.contains('code-wrap')`, 8000);
    // A custom style: its edit applies, its deletion falls back to GitHub.
    const styles = join(app.profile, "styles");
    mkdirSync(styles, { recursive: true });
    const css = join(styles, "watched.css");
    writeFileSync(css, "/* base: github */\n.rendered-doc { --probe: 1; }\n");
    await app.eval(`window.__mdtiger.settings.set('style', 'custom:watched')`);
    await app.waitFor(`document.documentElement.dataset.custom === 'watched'`);
    writeFileSync(css, "/* base: github */\n.rendered-doc { --probe: 2; }\n");
    await app.waitFor(`!!document.getElementById('custom-style') && document.getElementById('custom-style').textContent.includes('--probe: 2')`, 8000);
    rmSync(css);
    await app.waitFor(`!document.documentElement.dataset.custom`, 8000);
  });
});
