// S20 end-to-end suite: the side panel's tabs and the Files tree, against the real release exe. Dialogs are bypassed by
// the test hooks and a drop is a simulated host event; the real dialog and a real drag are manual checks.

import assert from "node:assert/strict";
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import { getRunDir, launchApp } from "./lib/app.mjs";

const apps = [];
// One app at a time (single instance): starting a test's app ends the previous one.
const start = async (opts, docs = 0) => {
  for (const old of apps) await old.close();
  const a = await launchApp(opts);
  apps.push(a);
  await a.waitFor(`document.visibilityState === 'visible'`);
  await a.waitFor(`window.__mdtiger && window.__mdtiger.docs.length === ${docs}`);
  await a.focusWindow();
  return a;
};

/** A fresh folder: guide\intro.md, guide\deep\note.md, a.md, notes.txt; and a file outside it. */
function makeFolder(name) {
  const base = join(getRunDir(), "s20", name);
  const put = (rel, text) => {
    mkdirSync(dirname(join(base, rel)), { recursive: true });
    writeFileSync(join(base, rel), text);
    return join(base, rel);
  };
  put("proj/a.md", "# A\n");
  put("proj/notes.txt", "x");
  put("proj/guide/intro.md", "# Intro\n");
  return { proj: join(base, "proj"), note: put("proj/guide/deep/note.md", "# Note\n"), outside: put("other/out.md", "# Out\n") };
}

const LIST = `[...document.querySelectorAll('#files-tree .ol-row')].map((r) => r.querySelector('.ol-label').textContent + (r.classList.contains('current') ? ' *' : ''))`;
const waitRows = (app, rows) => app.waitFor(`JSON.stringify(${LIST}) === ${JSON.stringify(JSON.stringify(rows))}`);
const row = (path) => `#files-tree .ol-row[title=${JSON.stringify(path)}]`;
const rootIs = (app, name) => app.waitFor(`document.getElementById('files-root')?.textContent === ${JSON.stringify(name)}`);
const open = (app, path) => app.eval(`window.__mdtiger.workspace.open(${JSON.stringify(path)}).then(() => true)`);

describe("S20 folder browser", () => {
  after(async () => {
    for (const a of apps) await a.close();
  });

  it("1. a folder on the command line is shown; files open from the tree; the root follows the active file", async () => {
    const { proj, note, outside } = makeFolder("cli");
    const app = await start({ files: [proj] });
    await rootIs(app, "proj");
    await waitRows(app, ["guide", "a.md"]);
    await app.click(row(join(proj, "guide")));
    await waitRows(app, ["guide", "deep", "intro.md", "a.md"]);
    await app.click(row(join(proj, "guide", "intro.md")));
    await waitRows(app, ["guide", "deep", "intro.md *", "a.md"]);
    await open(app, outside);
    await rootIs(app, "other");
    await waitRows(app, ["out.md *"]);
    await open(app, note);
    await rootIs(app, "proj");
    await waitRows(app, ["guide", "deep", "note.md *", "intro.md", "a.md"]);
  });

  it("2. Open folder and a dropped folder bring up the Files tab; changes on disk show up", async () => {
    const one = makeFolder("one");
    const two = makeFolder("two");
    const app = await start();
    await app.eval(`window.__mdtiger.testHooks.nextFolderPath = ${JSON.stringify(one.proj)}; window.__mdtiger.commands.run('file.openFolder'); true`);
    await waitRows(app, ["guide", "a.md"]);
    writeFileSync(join(one.proj, "b.md"), "# B\n");
    await waitRows(app, ["guide", "a.md", "b.md"]);
    renameSync(join(one.proj, "b.md"), join(one.proj, "c.md"));
    await waitRows(app, ["guide", "a.md", "c.md"]);
    await app.eval(`window.__mdtiger.emitHostEvent({ type: 'folder', path: ${JSON.stringify(join(two.proj, "guide"))} }); true`);
    await rootIs(app, "guide");
    await waitRows(app, ["deep", "intro.md"]);
  });

  it("3. the shortcuts switch and hide the tabs; the tab and the folder come back after a restart", async () => {
    const { proj } = makeFolder("restart");
    let app = await start({ files: [proj] });
    await rootIs(app, "proj");
    const shown = (id) => `!document.getElementById('outline').hidden && !document.getElementById('panel-${id}').hidden`;
    await app.key("Ctrl+Shift+O");
    await app.waitFor(shown("outline"));
    await app.key("Ctrl+Shift+E");
    await app.waitFor(shown("files"));
    await app.key("Ctrl+Shift+E");
    await app.waitFor(`document.getElementById('outline').hidden`);
    await app.key("Ctrl+Shift+E");
    await app.waitFor(shown("files"));
    await app.eval(`Promise.all([window.__mdtiger.settings.flush(), window.__mdtiger.state.flush()]).then(() => true)`);
    const profile = app.profile;
    app = await start({ profile });
    await app.waitFor(shown("files"));
    await rootIs(app, "proj");
  });
});
