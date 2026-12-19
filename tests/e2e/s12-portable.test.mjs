// S12 portable mode: with `portable.flag` next to the exe, settings, logs, drafts and the WebView data live in
// `data\` next to it, and nothing is written to %APPDATA%\MdTiger or %LOCALAPPDATA%\MdTiger.
// Runs on a copy of the release exe in a temp folder (no installation needed).

import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, before, describe, it } from "node:test";
import { EXE, fixture, getRunDir, launchApp, listOrNull, mtimeOrNull } from "./lib/app.mjs";

const appData = join(process.env.APPDATA ?? "", "MdTiger");
const localData = join(process.env.LOCALAPPDATA ?? "", "MdTiger");
const real = () => ({ roaming: [mtimeOrNull(appData), listOrNull(appData)], local: [mtimeOrNull(localData), listOrNull(localData)] });
const dirs = (name) => listOrNull(name) ?? [];

describe("S12 portable mode", () => {
  const before0 = real();
  const folder = join(getRunDir(), "portable");
  const exe = join(folder, "mdtiger.exe");
  const data = join(folder, "data");
  let app;

  before(() => {
    mkdirSync(folder, { recursive: true });
    copyFileSync(EXE, exe);
    writeFileSync(join(folder, "portable.flag"), "");
    // Settings the app must find in data\ (a dark theme is visible in the page).
    mkdirSync(data, { recursive: true });
    writeFileSync(join(data, "settings.json"), JSON.stringify({ theme: "dark" }));
  });

  after(async () => {
    await app?.close();
  });

  it("1. reads its settings from data\\ and opens the file", async () => {
    app = await launchApp({ exe, portable: true, files: [fixture("plain.md")] });
    await app.waitFor(`document.documentElement.dataset.theme === 'dark'`);
    await app.waitFor(`document.querySelectorAll('#tabs .tab').length === 1`);
    assert.equal(app.profile, data);
  });

  it("2. keeps logs and the WebView data next to the exe", async () => {
    await app.waitForLog(/start version=1\.0\.0/);
    const names = dirs(data);
    assert.ok(names.includes("logs"), `data\\ has logs (${names})`);
    assert.ok(names.includes("webview"), `data\\ has webview (${names})`);
    await app.waitForLog(/ready ProcessMs=/);
    assert.ok(existsSync(join(data, "logs", "mdtiger.log")));
  });

  it("3. writes a changed setting into data\\settings.json", async () => {
    await app.click("#theme-menu-button");
    await app.waitFor(`!document.getElementById('theme-menu').hidden`);
    await app.click(`[id="theme-menu-light"]`);
    await app.waitFor(`document.documentElement.dataset.theme === 'light'`);
    const deadline = Date.now() + 5000;
    let theme;
    while (Date.now() < deadline) {
      theme = JSON.parse(readFileSync(join(data, "settings.json"), "utf8")).theme;
      if (theme === "light") break;
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.equal(theme, "light");
  });

  it("4. nothing was written to %APPDATA%\\MdTiger or %LOCALAPPDATA%\\MdTiger", async () => {
    await app.close();
    assert.deepEqual(real(), before0);
    assert.ok(existsSync(join(dirname(exe), "portable.flag")));
  });
});
