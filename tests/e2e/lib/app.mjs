// End-to-end helpers: launch the real release exe and drive its page through
// the WebView2 debugging port (Chrome DevTools Protocol).
//
// Every launch gets its own profile folder under tests/e2e/.tmp/<run>/ via
// MDTIGER_PROFILE_DIR, so tests never touch the user's real settings or logs.
// MdTiger is a single-instance app: don't run these tests while another
// MdTiger is open (the second launch would be handed over to it).

import { execFileSync, spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
export const EXE = join(ROOT, "src-tauri", "target", "release", "mdtiger.exe");
export const EXE_NAME = "mdtiger.exe";
const FIXTURES = join(ROOT, "tests", "fixtures");
const TMP = join(ROOT, "tests", "e2e", ".tmp");

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// One run folder per test process, created lazily.
let runDir = null;
let launches = 0;
const running = new Set();

export function getRunDir() {
  if (!runDir) {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    runDir = join(TMP, `${stamp}-${process.pid}`);
    mkdirSync(runDir, { recursive: true });
  }
  return runDir;
}

/** Copies a file from tests/fixtures into this run's temp folder; returns its path. */
export function fixture(name) {
  const src = join(FIXTURES, name);
  const dst = join(getRunDir(), "files", name);
  mkdirSync(dirname(dst), { recursive: true });
  copyFileSync(src, dst);
  return dst;
}

/** Path of a profile folder that doesn't exist yet. */
export function newProfileDir() {
  return join(getRunDir(), `profile-${++launches}`);
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

function mdtigerRunning() {
  const out = execFileSync("tasklist", ["/FI", `IMAGENAME eq ${EXE_NAME}`, "/FO", "CSV", "/NH"], { encoding: "utf8" });
  return out.toLowerCase().includes(EXE_NAME);
}

function killTree(pid) {
  try {
    execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" });
  } catch {
    /* already gone */
  }
}

// ------------------------------------------------------------------ CDP

export async function connectCdp(port, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      const page = list.find((t) => t.type === "page" && /tauri\.localhost|index\.html/.test(t.url));
      if (page) return await openWs(page.webSocketDebuggerUrl);
    } catch {
      /* not up yet */
    }
    await sleep(100);
  }
  throw new Error(`no debuggable page found on port ${port}`);
}

function openWs(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    let id = 0;
    const pending = new Map();
    ws.onmessage = (m) => {
      const msg = JSON.parse(m.data);
      if (msg.id && pending.has(msg.id)) {
        pending.get(msg.id)(msg);
        pending.delete(msg.id);
      }
    };
    ws.onclose = () => {
      for (const cb of pending.values()) cb({ error: { message: "connection closed" } });
      pending.clear();
    };
    const send = (method, params = {}, timeoutMs = 15000) =>
      new Promise((res, rej) => {
        const i = ++id;
        const timer = setTimeout(() => {
          pending.delete(i);
          rej(new Error(`CDP ${method} timed out`));
        }, timeoutMs);
        pending.set(i, (msg) => {
          clearTimeout(timer);
          if (msg.error) rej(new Error(msg.error.message));
          else res(msg.result);
        });
        try {
          ws.send(JSON.stringify({ id: i, method, params }));
        } catch (e) {
          clearTimeout(timer);
          pending.delete(i);
          rej(e);
        }
      });
    ws.onopen = () => resolve({ ws, send });
    ws.onerror = () => reject(new Error("websocket error"));
  });
}

// ------------------------------------------------------------------ keys

const NAMED_KEYS = {
  Enter: { code: "Enter", vk: 13 },
  Escape: { code: "Escape", vk: 27 },
  Tab: { code: "Tab", vk: 9 },
  Backspace: { code: "Backspace", vk: 8 },
  Delete: { code: "Delete", vk: 46 },
  ArrowLeft: { code: "ArrowLeft", vk: 37 },
  ArrowUp: { code: "ArrowUp", vk: 38 },
  ArrowRight: { code: "ArrowRight", vk: 39 },
  ArrowDown: { code: "ArrowDown", vk: 40 },
  PageUp: { code: "PageUp", vk: 33 },
  PageDown: { code: "PageDown", vk: 34 },
  Home: { code: "Home", vk: 36 },
  End: { code: "End", vk: 35 },
  Space: { code: "Space", vk: 32, key: " " },
};
const PUNCT = {
  "-": { code: "Minus", vk: 189 },
  "=": { code: "Equal", vk: 187 },
  ",": { code: "Comma", vk: 188 },
  ".": { code: "Period", vk: 190 },
  "/": { code: "Slash", vk: 191 },
  ";": { code: "Semicolon", vk: 186 },
  "'": { code: "Quote", vk: 222 },
};

/** "Ctrl+Shift+P", "F1", "Ctrl+1" → Input.dispatchKeyEvent parameters.
 *  Digits and punctuation carry an explicit physical `code`. */
export function parseKeyCombo(combo) {
  const parts = combo.split("+");
  const main = parts.pop() || "+";
  let modifiers = 0;
  for (const m of parts) {
    const bit = { Alt: 1, Ctrl: 2, Meta: 4, Shift: 8 }[m];
    if (!bit) throw new Error(`unknown modifier ${m} in ${combo}`);
    modifiers |= bit;
  }
  const shift = (modifiers & 8) !== 0;
  if (/^[a-zA-Z]$/.test(main)) {
    const up = main.toUpperCase();
    return { modifiers, key: shift ? up : up.toLowerCase(), code: `Key${up}`, windowsVirtualKeyCode: up.charCodeAt(0) };
  }
  if (/^[0-9]$/.test(main)) return { modifiers, key: main, code: `Digit${main}`, windowsVirtualKeyCode: 48 + Number(main) };
  if (/^F([1-9]|1[0-2])$/.test(main)) return { modifiers, key: main, code: main, windowsVirtualKeyCode: 111 + Number(main.slice(1)) };
  if (NAMED_KEYS[main]) {
    const n = NAMED_KEYS[main];
    return { modifiers, key: n.key ?? main, code: n.code, windowsVirtualKeyCode: n.vk };
  }
  if (PUNCT[main]) return { modifiers, key: main, code: PUNCT[main].code, windowsVirtualKeyCode: PUNCT[main].vk };
  throw new Error(`unsupported key ${main} in ${combo}`);
}

// ------------------------------------------------------------------ clipboard

// Another process may hold the clipboard open for a moment (a remote-desktop
// or VNC server reads it after every change, a clipboard manager, ...); then
// Windows refuses access and a single try fails. Every clipboard access runs
// through this retry loop: 20 tries, 100 ms apart. If all fail, the error names
// the process that held the clipboard, so a hold by MdTiger itself can't hide.
const CLIP_RETRY_PS = `
Add-Type -AssemblyName System.Windows.Forms
function Invoke-ClipRetry([scriptblock]$op) {
  $holders = @()
  for ($i = 0; $i -lt 20; $i++) {
    try { return (& $op) }
    catch {
      if (-not ('MdtClip' -as [type])) {
        Add-Type 'using System; using System.Runtime.InteropServices; public static class MdtClip { [DllImport("user32.dll")] public static extern IntPtr GetOpenClipboardWindow(); [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid); }'
      }
      $h = [MdtClip]::GetOpenClipboardWindow()
      if ($h -ne [IntPtr]::Zero) {
        $procId = 0; [void][MdtClip]::GetWindowThreadProcessId($h, [ref]$procId)
        $p = Get-Process -Id $procId -ErrorAction SilentlyContinue
        $holders += "$($p.ProcessName) (pid $procId)"
      }
      Start-Sleep -Milliseconds 100
    }
  }
  $who = ($holders | Select-Object -Unique) -join ', '
  if (-not $who) { $who = 'unknown' }
  [Console]::Error.WriteLine("clipboard still busy after 20 tries; held by: $who")
  exit 3
}
`;

/** Runs a PowerShell snippet with `Invoke-ClipRetry` (S15 builds HTML and image clipboard helpers on it). */
export function runClipboardPs(body, env = {}) {
  return execFileSync("powershell.exe", ["-NoProfile", "-STA", "-Command", CLIP_RETRY_PS + body], {
    encoding: "utf8",
    env: { ...process.env, ...env },
  });
}

/** Puts plain text on the clipboard (retried while another process holds it). */
export function setClipboard(text) {
  runClipboardPs("Invoke-ClipRetry { [Windows.Forms.Clipboard]::SetText($env:MDTIGER_CLIP_TEXT) }", { MDTIGER_CLIP_TEXT: text });
}

/** Clipboard formats and plain text, read through Windows PowerShell. */
export function clipboard() {
  const out = runClipboardPs(
    "Invoke-ClipRetry { $f = [Windows.Forms.Clipboard]::GetDataObject().GetFormats() -join ','; $t = [Windows.Forms.Clipboard]::GetText(); $f + \"`n\" + '@@MDTIGER-SEP@@' + \"`n\" + $t }",
  );
  // The separator must not occur in copied text.
  const [formats, text = ""] = out.split("@@MDTIGER-SEP@@");
  return { formats: formats.trim().split(","), text: text.replace(/\r\n/g, "\n").replace(/^\n/, "").replace(/\n$/, "") };
}

// ------------------------------------------------------------------ app

/**
 * Starts MdTiger and connects to its page.
 *
 * @param {object}   [opts]
 * @param {string[]} [opts.files]       paths passed on the command line
 * @param {object}   [opts.env]         extra environment variables
 * @param {string}   [opts.profile]     reuse this profile folder (default: a fresh one)
 * @param {object}   [opts.settings]    written to settings.json before the start (if the profile has none yet)
 * @param {boolean}  [opts.waitForPage] wait for the page (default true)
 * @param {string}   [opts.exe]         another copy of the exe (the portable test)
 * @param {boolean}  [opts.portable]    no profile override: the exe picks its own `data\` folder (needs portable.flag)
 */
export async function launchApp({ files = [], env = {}, profile, settings, waitForPage = true, exe = EXE, portable = false } = {}) {
  if (!existsSync(exe)) throw new Error(`${EXE} not found: build first with: npx tauri build --no-bundle (a plain cargo build --release makes an exe that loads the dev server URL)`);
  if (running.size === 0 && mdtigerRunning()) {
    throw new Error("another MdTiger is running; close it first (single-instance: the test launch would be handed over to it)");
  }
  const profileDir = portable ? join(dirname(exe), "data") : (profile ?? newProfileDir());
  if (!portable) mkdirSync(profileDir, { recursive: true });
  if (settings && !existsSync(join(profileDir, "settings.json"))) writeFileSync(join(profileDir, "settings.json"), JSON.stringify(settings));
  const port = await freePort();
  const fullEnv = {
    ...process.env,
    MDTIGER_PROFILE_DIR: portable ? "" : profileDir,
    MDTIGER_TEST: "1",
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`,
    ...env,
  };
  const child = spawn(exe, files, { env: fullEnv, stdio: "ignore", windowsHide: false });
  running.add(child);
  child.on("exit", () => running.delete(child));
  let cdp = null;
  let primed = false;

  const app = {
    profile: profileDir,
    port,
    child,
    pid: child.pid,
    env: fullEnv,

    get alive() {
      return child.exitCode === null && child.signalCode === null;
    },

    async connect(timeoutMs) {
      try {
        cdp?.ws.close();
      } catch {
        /* ignore */
      }
      cdp = await connectCdp(port, timeoutMs);
      return app;
    },

    /** A PNG of the page (what the window shows, without the title bar) written to `path`. */
    async screenshot(path) {
      const r = await cdp.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
      writeFileSync(path, Buffer.from(r.data, "base64"));
      return path;
    },

    /** Evaluates an expression in the page (promises are awaited). */
    async eval(expression) {
      const r = await cdp.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      return r.result.value;
    },

    /** Polls until the expression is truthy; returns its value. */
    async waitFor(expression, timeoutMs = 10000) {
      const deadline = Date.now() + timeoutMs;
      let last;
      while (Date.now() < deadline) {
        try {
          last = await app.eval(expression);
          if (last) return last;
        } catch (e) {
          last = e.message;
        }
        await sleep(100);
      }
      throw new Error(`timed out after ${timeoutMs} ms waiting for: ${expression} (last: ${JSON.stringify(last)})`);
    },

    /** A real key press, e.g. "Ctrl+O". */
    async key(combo, { commands = [] } = {}) {
      const k = parseKeyCombo(combo);
      await cdp.send("Page.bringToFront").catch(() => {});
      await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", ...k, commands });
      await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...k });
    },

    /** A mouse click at page coordinates, optionally with modifiers (Ctrl = 2, Shift = 8). */
    async clickAt(x, y, { modifiers = 0 } = {}) {
      await app.focusWindow();
      const base = { x, y, button: "left", clickCount: 1, modifiers };
      await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, modifiers });
      await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", ...base });
      await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...base });
    },

    /** Moves the mouse (hover), optionally with modifiers held. */
    async moveTo(x, y, { modifiers = 0 } = {}) {
      await app.focusWindow();
      await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, modifiers });
    },

    /** A real mouse drag between two page points (text selection). */
    async dragPoints(x0, y0, x1, y1) {
      await app.focusWindow();
      await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: x0, y: y0 });
      await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: x0, y: y0, button: "left", clickCount: 1 });
      const steps = 10;
      for (let i = 1; i <= steps; i++) {
        await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: x0 + ((x1 - x0) * i) / steps, y: y0 + ((y1 - y0) * i) / steps, button: "left", buttons: 1 });
      }
      await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: x1, y: y1, button: "left", clickCount: 1 });
    },

    /** The first mouse press into a window that has no focus only focuses it
     *  (the page never sees it). Prime the window with a harmless press in the
     *  top-left corner of the toolbar. */
    async focusWindow() {
      if (primed) return; // document.hasFocus() is not reliable here: prime once per launch
      primed = true;
      await cdp.send("Page.bringToFront").catch(() => {});
      const base = { x: 2, y: 2, button: "left", clickCount: 1 };
      await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 2, y: 2 });
      await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", ...base });
      await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...base });
      await sleep(100);
    },

    async click(selector) {
      await app.focusWindow();
      const box = await app.eval(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; e.scrollIntoView({block:'center'}); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      if (!box) throw new Error(`no element matches ${selector}`);
      const base = { x: box.x, y: box.y, button: "left", clickCount: 1 };
      await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: box.x, y: box.y });
      await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", ...base });
      await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...base });
    },

    /** Drags with the mouse from the center of one element to a point relative to another. */
    async drag(fromSelector, toSelector, { toEdge = "right" } = {}) {
      const rect = (sel) => app.eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom }; })()`);
      await app.focusWindow();
      const f = await rect(fromSelector);
      const t = await rect(toSelector);
      if (!f || !t) throw new Error(`drag: missing ${fromSelector} or ${toSelector}`);
      const x0 = (f.l + f.r) / 2;
      const y = (f.t + f.b) / 2;
      const x1 = toEdge === "right" ? t.r - 4 : t.l + 4;
      await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: x0, y });
      await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: x0, y, button: "left", clickCount: 1 });
      const steps = 12;
      for (let i = 1; i <= steps; i++) {
        await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: x0 + ((x1 - x0) * i) / steps, y, button: "left", buttons: 1 });
      }
      await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: x1, y, button: "left", clickCount: 1 });
    },

    /** Raw DevTools Protocol call (for tests that freeze or inspect the page). */
    cdp: (method, params) => cdp.send(method, params),

    /** Types text as key presses into the focused element. */
    async type(text) {
      for (const ch of text) {
        await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", text: ch, key: ch });
        await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: ch });
      }
    },

    clipboard,
    setClipboard,

    /** The profile's log file as text ("" if there is none yet). */
    log() {
      const p = join(app.profile, "logs", "mdtiger.log");
      return existsSync(p) ? readFileSync(p, "utf8") : "";
    },

    async waitForLog(pattern, timeoutMs = 10000) {
      const re = pattern instanceof RegExp ? pattern : new RegExp(pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const m = app.log().match(re);
        if (m) return m;
        await sleep(100);
      }
      throw new Error(`timed out after ${timeoutMs} ms waiting for log ${re}; log was:\n${app.log()}`);
    },

    /** Starts another instance with the same profile (single-instance handover). */
    launchSecond(files = []) {
      const second = spawn(exe, files, { env: fullEnv, stdio: "ignore" });
      running.add(second);
      second.on("exit", () => running.delete(second));
      const exited = new Promise((resolve) => second.on("exit", (code) => resolve(code)));
      return { child: second, exited };
    },

    /** PIDs of this app's WebView2 renderer processes. */
    rendererPids() {
      const dir = app.profile.replace(/'/g, "''");
      const out = execFileSync(
        "powershell.exe",
        ["-NoProfile", "-Command", `Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" | Where-Object { $_.CommandLine -match '--type=renderer' -and $_.CommandLine.ToLower().Contains('${dir.toLowerCase()}') } | ForEach-Object { $_.ProcessId }`],
        { encoding: "utf8" },
      );
      return out.split(/\s+/).filter(Boolean).map(Number);
    },

    /** Kills the app's whole process tree and waits for it to end. */
    async close() {
      try {
        cdp?.ws.close();
      } catch {
        /* ignore */
      }
      if (app.alive) {
        const exited = new Promise((r) => child.once("exit", r));
        killTree(child.pid);
        await Promise.race([exited, sleep(5000)]);
      }
      running.delete(child);
      // Give Windows a moment to release the single-instance mutex and the profile folder.
      await sleep(300);
    },
  };

  if (waitForPage) await app.connect();
  return app;
}

/** Last-modified time of a path, or null if it doesn't exist. */
export function mtimeOrNull(path) {
  try {
    return statSync(path).mtimeMs;
  } catch {
    return null;
  }
}

/** Names in a folder, or null if it doesn't exist. */
export function listOrNull(path) {
  try {
    return readdirSync(path).sort();
  } catch {
    return null;
  }
}
