// S12 installer test: installs the NSIS installer into the current user's profile, checks the registrations, opens a
// file through the association, upgrades, and uninstalls. It changes the real profile (registry, %LOCALAPPDATA%,
// %APPDATA%), so it runs only when MDTIGER_INSTALL_TEST=1, and only on a machine with no MdTiger installed and no
// %APPDATA%\MdTiger folder (it creates and removes those itself).
//
//   npm run tauri -- build --bundles nsis
//   $env:MDTIGER_INSTALL_TEST = "1"; node --test tests/e2e/s12-install.test.mjs

import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { ROOT, connectCdp, fixture, sleep } from "./lib/app.mjs";

const enabled = process.env.MDTIGER_INSTALL_TEST === "1";
const version = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).version;
const SETUP = join(ROOT, "src-tauri", "target", "release", "bundle", "nsis", `MdTiger_${version}_x64-setup.exe`);
const INSTALL_DIR = join(process.env.LOCALAPPDATA ?? "", "Programs", "MdTiger");
const EXE = join(INSTALL_DIR, "mdtiger.exe");
const SETTINGS_DIR = join(process.env.APPDATA ?? "", "MdTiger");
const LOCAL_DIR = join(process.env.LOCALAPPDATA ?? "", "MdTiger");
const START_MENU = join(process.env.APPDATA ?? "", "Microsoft", "Windows", "Start Menu", "Programs", "MdTiger.lnk");
const DESKTOP_LNK = join(process.env.USERPROFILE ?? "", "Desktop", "MdTiger.lnk");
const UNINSTALL_KEY = String.raw`HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\MdTiger`;

/** `reg query` output, or null when the key or value does not exist. */
function reg(key, value) {
  const args = ["query", key, ...(value === undefined ? [] : value === "" ? ["/ve"] : ["/v", value])];
  const r = spawnSync("reg", args, { encoding: "utf8" });
  return r.status === 0 ? r.stdout : null;
}
const regValue = (key, value) => {
  const out = reg(key, value);
  if (out === null) return null;
  const line = out.split(/\r?\n/).find((l) => /REG_(EXPAND_)?SZ/.test(l));
  return line ? line.replace(/^\s*\S+\s+REG_\w+\s*/, "").trim() : null;
};
const running = () => execFileSync("tasklist", ["/FI", "IMAGENAME eq mdtiger.exe", "/FO", "CSV", "/NH"], { encoding: "utf8" }).toLowerCase().includes("mdtiger.exe");

function run(file, args, timeoutMs = 120000) {
  const r = spawnSync(file, args, { encoding: "utf8", timeout: timeoutMs });
  assert.equal(r.status, 0, `${file} ${args.join(" ")} exited with ${r.status}: ${r.stderr}${r.error ?? ""}`);
}
const install = (...extra) => run(SETUP, ["/S", ...extra]);
const uninstall = (...extra) => run(join(INSTALL_DIR, "uninstall.exe"), ["/S", ...extra]);

async function waitGone(path, ms = 15000) {
  const end = Date.now() + ms;
  while (existsSync(path) && Date.now() < end) await sleep(200);
  return !existsSync(path);
}

/** uninstall.exe copies itself to a temp folder and returns at once, so the result is polled: all gone, or time out. */
async function waitUninstalled(ms = 30000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (!existsSync(EXE) && reg(UNINSTALL_KEY) === null && !existsSync(START_MENU) && reg(String.raw`HKCU\Software\MdTiger`) === null) return;
    await sleep(250);
  }
  assert.fail("the uninstaller did not finish within 30 s");
}

describe("S12 installer", { skip: enabled ? false : "set MDTIGER_INSTALL_TEST=1 to run (installs into the current user profile)" }, () => {
  let appCdp = null;
  let prepared = false; // the preconditions held: only then may the cleanup remove anything

  before(() => {
    assert.ok(existsSync(SETUP), `build the installer first: npx tauri build --bundles nsis (${SETUP})`);
    assert.ok(!running(), "another MdTiger is running; close it first");
    assert.equal(reg(UNINSTALL_KEY), null, "MdTiger is already installed for this user: uninstall it first");
    assert.ok(!existsSync(SETTINGS_DIR), `${SETTINGS_DIR} exists: this test needs a profile without MdTiger settings`);
    assert.equal(reg(String.raw`HKCU\Software\Classes\MdTiger.md`), null, "the MdTiger.md ProgId is already registered");
    mkdirSync(SETTINGS_DIR, { recursive: true });
    writeFileSync(join(SETTINGS_DIR, "settings.json"), JSON.stringify({ theme: "dark" }));
    prepared = true;
  });

  after(async () => {
    if (!prepared) return;
    try {
      appCdp?.close();
    } catch {
      /* ignore */
    }
    // Leave the profile clean whatever happened.
    if (existsSync(join(INSTALL_DIR, "uninstall.exe"))) {
      spawnSync(join(INSTALL_DIR, "uninstall.exe"), ["/S", "/DELETEAPPDATA"], { timeout: 120000 });
      await sleep(1500);
    }
    rmSync(SETTINGS_DIR, { recursive: true, force: true });
    rmSync(LOCAL_DIR, { recursive: true, force: true });
  });

  it("1. a silent install needs no admin rights and puts the exe in %LOCALAPPDATA%\\Programs\\MdTiger", () => {
    install();
    assert.ok(existsSync(EXE), `${EXE} exists`);
    assert.ok(existsSync(join(INSTALL_DIR, "uninstall.exe")));
    assert.ok(existsSync(START_MENU), "Start menu shortcut");
    assert.ok(!existsSync(DESKTOP_LNK), "no desktop shortcut unless asked for");
    assert.equal(regValueDisplayVersion(), version);
  });

  it("2. the exe carries the product name, version and company", () => {
    const info = JSON.parse(
      execFileSync("powershell.exe", ["-NoProfile", "-Command", `(Get-Item '${EXE}').VersionInfo | Select-Object ProductName,ProductVersion,FileVersion,CompanyName,LegalCopyright | ConvertTo-Json`], { encoding: "utf8" }),
    );
    assert.equal(info.ProductName, "MdTiger");
    assert.match(info.ProductVersion, new RegExp(`^${version.replace(/\./g, "\\.")}`));
    assert.equal(info.CompanyName, "MdTiger contributors");
    assert.match(info.LegalCopyright, /MdTiger contributors/);
  });

  it("3. .md and .markdown list the ProgId; the ProgId opens the exe with the file, with the tiger document icon", () => {
    for (const ext of [".md", ".markdown"]) {
      assert.ok(reg(`HKCU\\Software\\Classes\\${ext}\\OpenWithProgids`, "MdTiger.md") !== null, `${ext} open-with lists MdTiger.md`);
      assert.equal(regValue(`HKCU\\Software\\Classes\\${ext}`, ""), "MdTiger.md", `${ext} default class`);
      assert.equal(regValue(String.raw`HKCU\Software\MdTiger\Capabilities\FileAssociations`, ext), "MdTiger.md");
    }
    const cmd = regValue(String.raw`HKCU\Software\Classes\MdTiger.md\shell\open\command`, "");
    assert.equal(cmd, `"${EXE}" "%1"`);
    assert.equal(regValue(String.raw`HKCU\Software\Classes\MdTiger.md`, ""), "Markdown document");
    const icon = regValue(String.raw`HKCU\Software\Classes\MdTiger.md\DefaultIcon`, "");
    assert.equal(icon, join(INSTALL_DIR, "document.ico"));
    assert.ok(existsSync(icon));
    assert.equal(regValue(String.raw`HKCU\Software\RegisteredApplications`, "MdTiger"), String.raw`Software\MdTiger\Capabilities`);
    // MdTiger is registered, not made the default: no UserChoice was written.
    assert.ok(!/MdTiger/i.test(regValue(String.raw`HKCU\Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\.md\UserChoice`, "ProgId") ?? ""));
  });

  it("4. the registered open command starts MdTiger with the file (as Explorer does once MdTiger is the default)", async () => {
    // `cmd /c start "" file.md` is not used: with other Markdown handlers registered and no default chosen, Windows 11
    // shows its "How do you want to open this file" chooser instead of picking one. Once the user has chosen (S09's
    // banner), Explorer runs exactly this registered command.
    const command = regValue(String.raw`HKCU\Software\Classes\MdTiger.md\shell\open\command`, "");
    const file = fixture("plain.md");
    const port = 9400 + Math.floor(Math.random() * 400);
    const child = spawn("cmd.exe", ["/d", "/s", "/c", `"${command.replace("%1", file)}"`], {
      env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}` },
      stdio: "ignore",
      windowsHide: true,
      windowsVerbatimArguments: true,
    });
    child.unref();
    appCdp = await connectCdp(port, 30000);
    const evaluate = async (expression) => (await appCdp.send("Runtime.evaluate", { expression, returnByValue: true })).result.value;
    const deadline = Date.now() + 15000;
    let titles = [];
    while (Date.now() < deadline) {
      titles = (await evaluate(`[...document.querySelectorAll('#tabs .tab-title')].map(t => t.textContent)`)) ?? [];
      if (titles.length) break;
      await sleep(200);
    }
    assert.deepEqual(titles, ["plain.md"]);
    assert.equal(await evaluate(`document.documentElement.dataset.theme`), "dark", "the settings in %APPDATA%\\MdTiger are used");
    // Close the app this test started through its own window (never a kill).
    appCdp.ws.close();
    appCdp = null;
    closeApp();
    assert.ok(!running(), "MdTiger closed");
  });

  it("5. installing again over the install (an upgrade) keeps settings and the association", async () => {
    assert.ok(!running());
    writeFileSync(join(SETTINGS_DIR, "styles-marker.txt"), "x");
    install();
    assert.ok(existsSync(EXE));
    assert.ok(existsSync(join(SETTINGS_DIR, "settings.json")));
    assert.ok(existsSync(join(SETTINGS_DIR, "styles-marker.txt")));
    assert.equal(regValue(String.raw`HKCU\Software\Classes\MdTiger.md\shell\open\command`, ""), `"${EXE}" "%1"`);
    assert.ok(reg(String.raw`HKCU\Software\Classes\.md\OpenWithProgids`, "MdTiger.md") !== null);
    assert.equal(regValueDisplayVersion(), version);
  });

  it("6. a silent uninstall removes the program and the registrations but keeps settings", async () => {
    uninstall();
    await waitUninstalled();
    assert.ok(!existsSync(EXE), "mdtiger.exe is gone");
    assert.ok(!existsSync(START_MENU), "Start menu shortcut is gone");
    assert.equal(reg(UNINSTALL_KEY), null, "Add/Remove Programs entry is gone");
    assert.equal(reg(String.raw`HKCU\Software\Classes\MdTiger.md`), null, "the ProgId is gone");
    assert.equal(reg(String.raw`HKCU\Software\Classes\.md\OpenWithProgids`, "MdTiger.md"), null);
    assert.equal(reg(String.raw`HKCU\Software\Classes\.markdown\OpenWithProgids`, "MdTiger.md"), null);
    assert.equal(reg(String.raw`HKCU\Software\RegisteredApplications`, "MdTiger"), null);
    assert.equal(reg(String.raw`HKCU\Software\MdTiger`), null);
    assert.notEqual(regValue(String.raw`HKCU\Software\Classes\.md`, ""), "MdTiger.md", ".md no longer points at MdTiger.md");
    assert.equal(JSON.parse(readFileSync(join(SETTINGS_DIR, "settings.json"), "utf8")).theme, "dark", "settings.json kept");
    assert.ok(existsSync(join(SETTINGS_DIR, "styles-marker.txt")));
  });

  it("7. uninstalling with /DELETEAPPDATA (the 'Also remove settings' box) removes the settings too", async () => {
    install();
    assert.ok(existsSync(EXE));
    uninstall("/DELETEAPPDATA");
    await waitUninstalled();
    assert.ok(await waitGone(SETTINGS_DIR), "the settings folder is gone");
  });
});

function regValueDisplayVersion() {
  return regValue(UNINSTALL_KEY, "DisplayVersion");
}

/** Closes the installed app (started by the association above): its own window, never a kill of someone else's process. */
function closeApp() {
  execFileSync(
    "powershell.exe",
    ["-NoProfile", "-Command", `Get-Process mdtiger -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq '${EXE.replace(/'/g, "''")}' } | ForEach-Object { [void]$_.CloseMainWindow() }`],
  );
  const end = Date.now() + 8000;
  while (running() && Date.now() < end) execFileSync("powershell.exe", ["-NoProfile", "-Command", "Start-Sleep -Milliseconds 200"]);
}
