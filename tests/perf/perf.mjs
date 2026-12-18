// Performance suite (S10, `npm run perf`): checks the targets of NFR-01 and NFR-02 against the real release exe and appends
// the numbers to tests/perf/results.md (date, machine, numbers; history is kept). Exits 1 if a target is missed.
//
// Needs the release build (`npx tauri build --no-bundle`), no other MdTiger running and nobody using the machine: the typing
// and scrolling measurements drive the real window. `big.md` (2 MB) is generated if it is missing (tools/make-big.mjs).
//
// Usage: node tests/perf/perf.mjs [--runs 10] [--only startup,open,typing,scroll,outline,memory,session] [--no-write]

import { execFileSync, spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { cpus, release, totalmem } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { EXE, ROOT, launchApp, newProfileDir, sleep } from "../e2e/lib/app.mjs";

const args = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : dflt;
};
const RUNS = Number(opt("runs", 10));
const ONLY = opt("only", "")
  .split(",")
  .filter(Boolean);
const WRITE = !args.includes("--no-write");
const want = (k) => ONLY.length === 0 || ONLY.includes(k);

const FIXTURES = join(ROOT, "tests", "fixtures");
const BIG = join(FIXTURES, "big.md");
if (!existsSync(BIG)) execFileSync(process.execPath, [join(ROOT, "tools", "make-big.mjs")], { stdio: "inherit" });

const rows = []; // { name, target, value, unit, ok|null, note }
const record = (name, target, value, unit, ok, note = "") => {
  rows.push({ name, target, value, unit, ok, note });
  console.log(`${ok === null ? "info" : ok ? " ok " : "FAIL"}  ${name.padEnd(46)} ${String(value).padStart(8)} ${unit}  (target: ${target})${note ? "  " + note : ""}`);
};
const median = (a) => [...a].sort((x, y) => x - y)[Math.floor((a.length - 1) / 2)];
const pct = (a, p) => [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.ceil(a.length * p) - 1)];

function killTree(pid) {
  try {
    execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" });
  } catch {
    /* gone */
  }
}

/** Starts the exe the way a user does (no test mode), waits for the "ready" log line, stops it. Returns ProcessMs. */
async function startupOnce(file, profile) {
  const log = join(profile, "logs", "mdtiger.log");
  rmSync(log, { force: true });
  const child = spawn(EXE, file ? [file] : [], { env: { ...process.env, MDTIGER_PROFILE_DIR: profile }, stdio: "ignore" });
  const deadline = Date.now() + 30000;
  let ms = null;
  while (Date.now() < deadline && ms === null) {
    await sleep(40);
    if (existsSync(log)) {
      const m = readFileSync(log, "utf8").match(/ready ProcessMs=(\d+) FrontMs=(\d+)/);
      if (m) ms = Number(m[1]);
    }
  }
  killTree(child.pid);
  await sleep(700);
  return ms;
}

async function startup() {
  const profile = newProfileDir();
  mkdirSync(profile, { recursive: true });
  for (const [label, file, target, limit] of [
    ["Warm startup, no document", null, "<= 0.5 s", 500],
    ["Warm startup, showcase.md", join(FIXTURES, "showcase.md"), "<= 1 s (aim 0.6 s)", 1000],
    ["Open big.md (2 MB), time to first paint", BIG, "<= 3 s", 3000],
  ]) {
    const runs = [];
    const first = await startupOnce(file, profile); // creates the WebView2 profile for this folder: not counted
    for (let i = 0; i < (label.startsWith("Open") ? Math.min(RUNS, 5) : RUNS); i++) {
      const ms = await startupOnce(file, profile);
      if (ms !== null) runs.push(ms);
    }
    if (!runs.length) {
      record(label, target, "no data", "", false);
      continue;
    }
    record(label, target, median(runs), "ms median", median(runs) <= limit, `min ${Math.min(...runs)}, max ${Math.max(...runs)}, first run ${first} (${runs.length} runs)`);
  }
}

const ws = `window.__mdtiger.workspace`;

async function open(files, extra = {}) {
  const app = await launchApp({ files, ...extra });
  await app.waitFor(`document.visibilityState === 'visible'`);
  await app.waitFor(`!!(window.__mdtiger && ${ws}.docs.length >= ${files.length || 0})`, 60000);
  await app.focusWindow();
  return app;
}

async function typing() {
  for (const mode of ["source", "split"]) {
    const app = await open([BIG]);
    try {
      await app.waitFor(`${ws}.active && ${ws}.active.text.length > 1000000`, 30000);
      await app.eval(`${ws}.setMode(${ws}.active, ${JSON.stringify(mode)})`);
      await sleep(2500);
      // Caret in the middle of the document, where the editor and the rendered view both have work to do.
      await app.eval(`(() => { const v = ${ws}.active.view; const p = Math.floor(v.state.doc.length / 2); v.dispatch({ selection: { anchor: p }, scrollIntoView: true }); v.focus(); })()`);
      await sleep(1500);
      await app.eval(`(() => { window.__lat = []; new PerformanceObserver((l) => { for (const e of l.getEntries()) if (e.name === 'keydown') window.__lat.push(e.duration); }).observe({ type: 'event', durationThreshold: 16, buffered: false }); })()`);
      for (let i = 0; i < 200; i++) {
        await app.type("a");
        await sleep(25);
      }
      await sleep(800);
      const lat = await app.eval(`window.__lat`);
      // Event timing only lists events slower than the 16 ms threshold; faster ones count as 8 ms (below the threshold).
      const all = [...lat, ...Array(Math.max(0, 200 - lat.length)).fill(8)];
      const p90 = pct(all, 0.9);
      record(`Typing in big.md, ${mode} (200 keys), p90`, "< 50 ms", Math.round(p90), "ms", p90 < 50, `median ${Math.round(median(all))}, max ${Math.round(Math.max(...all))}, ${lat.length} slower than 16 ms`);
    } finally {
      await app.close();
    }
  }
}

async function scroll() {
  const app = await open([BIG]);
  try {
    await app.waitFor(`${ws}.active && ${ws}.active.text.length > 1000000`, 30000);
    await app.eval(`${ws}.setMode(${ws}.active, 'rendered')`);
    await sleep(3000);
    const measure = (step) => `(async () => {
      const p = ${ws}.active.rendered.el;
      p.scrollTop = 0; await new Promise((r) => setTimeout(r, 600));
      const frames = []; let last = performance.now();
      for (let i = 0; i < 100; i++) { p.scrollTop += ${step}; await new Promise((r) => requestAnimationFrame(r)); const now = performance.now(); frames.push(now - last); last = now; }
      frames.sort((a, b) => a - b);
      return { median: frames[49], p90: frames[89], max: frames[99] };
    })()`;
    for (const step of [200, 2000]) {
      const r = await app.eval(measure(step));
      // 200 px per frame is wheel speed (the spike's method). 2000 px per frame is a stress test (dragging the scrollbar): reported only.
      record(`Scrolling big.md, Rendered, ${step} px per frame, median frame`, step === 200 ? "<= 20 ms" : "report only", r.median.toFixed(1), "ms", step === 200 ? r.median <= 20 : null, `p90 ${r.p90.toFixed(1)}, max ${r.max.toFixed(1)}`);
    }
  } finally {
    await app.close();
  }
}

async function outline() {
  const app = await open([BIG]);
  try {
    await app.waitFor(`${ws}.active && ${ws}.active.text.length > 1000000`, 30000);
    await app.eval(`${ws}.setMode(${ws}.active, 'rendered')`);
    await app.waitFor(`document.querySelectorAll('#outline-tree .ol-row').length > 0`, 30000);
    await sleep(3000);
    const times = [];
    for (const frac of [0.3, 0.55, 0.8]) {
      const title = await app.eval(`(async () => {
        const tree = document.getElementById('outline-tree');
        tree.scrollTop = tree.scrollHeight * ${frac};
        await new Promise((r) => setTimeout(r, 400));
        const row = [...tree.querySelectorAll('.ol-row')].find((r) => r.dataset.level === '1');
        return row ? row.title : null;
      })()`);
      if (!title) continue;
      const ms = await app.eval(`(async () => {
        const row = [...document.querySelectorAll('#outline-tree .ol-row')].find((r) => r.title === ${JSON.stringify(title)});
        const pane = ${ws}.active.rendered.el;
        const t0 = performance.now();
        row.click();
        for (let i = 0; i < 200; i++) {
          await new Promise((r) => requestAnimationFrame(r));
          const h = [...pane.querySelectorAll('h1')].find((e) => e.textContent === ${JSON.stringify(title)});
          if (h) { const a = h.getBoundingClientRect(), b = pane.getBoundingClientRect(); if (a.bottom > b.top && a.top < b.bottom) return performance.now() - t0; }
        }
        return -1;
      })()`);
      if (ms >= 0) times.push(ms);
    }
    if (!times.length) record("Outline click to heading visible, big.md", "<= 200 ms", "no data", "", false);
    else record("Outline click to heading visible, big.md", "<= 200 ms", Math.round(Math.max(...times)), "ms worst of " + times.length, Math.max(...times) <= 200, times.map((t) => Math.round(t)).join(", "));
  } finally {
    await app.close();
  }
}

/** Working set of the app and its WebView2 processes (MB). */
function workingSetMb(profile) {
  const dir = profile.replace(/'/g, "''").toLowerCase();
  const out = execFileSync(
    "powershell.exe",
    ["-NoProfile", "-Command", `$s = 0; Get-CimInstance Win32_Process | Where-Object { ($_.Name -eq 'msedgewebview2.exe' -and $_.CommandLine.ToLower().Contains('${dir}')) -or $_.Name -eq 'mdtiger.exe' } | ForEach-Object { $s += $_.WorkingSetSize }; [math]::Round($s / 1MB)`],
    { encoding: "utf8" },
  );
  return Number(out.trim());
}

async function memory() {
  const names = ["showcase.md", "rich.md", "tables.md", "plain.md", "hungarian.md", "linked.md", "widths.md", "latin2.md", "mixed-eol.md"];
  const files = [BIG, ...names.map((n) => join(FIXTURES, n))];
  const app = await open([files[1]]);
  try {
    const idle = workingSetMb(app.profile);
    await app.close();
    const a2 = await open(files);
    try {
      await a2.waitFor(`${ws}.docs.length === ${files.length}`, 60000);
      await sleep(4000);
      record("Memory: working set, no document", "report only", idle, "MB", null, "one small document");
      record(`Memory: working set, ${files.length} tabs incl. big.md`, "report only", workingSetMb(a2.profile), "MB", null, "all processes of the app");
    } finally {
      await a2.close();
    }
  } finally {
    await app.close();
  }
}

/** Reopened session tabs all load at start (S09-02): how long until all are in, and does the first one show at once. */
async function session() {
  const names = ["showcase.md", "rich.md", "tables.md", "plain.md", "hungarian.md", "linked.md", "widths.md", "latin2.md"];
  const mk = (list) => {
    const profile = newProfileDir();
    mkdirSync(profile, { recursive: true });
    const tabs = list.map((p, i) => ({ path: p, id: `t${i + 1}`, mode: "rendered" }));
    writeFileSync(join(profile, "state.json"), JSON.stringify({ session: { tabs, active: tabs[0].id }, recent: [] }));
    return profile;
  };
  for (const [label, list] of [
    ["8 normal tabs", names.map((n) => join(FIXTURES, n))],
    ["big.md + 8 normal tabs", [BIG, ...names.map((n) => join(FIXTURES, n))]],
    ["5 x big.md copies", null],
  ]) {
    let paths = list;
    if (!paths) {
      const dir = join(dirname(BIG), "..", "e2e", ".tmp", "perf-copies");
      mkdirSync(dir, { recursive: true });
      paths = [1, 2, 3, 4, 5].map((i) => {
        const p = join(dir, `big${i}.md`);
        if (!existsSync(p)) writeFileSync(p, readFileSync(BIG));
        return p;
      });
    }
    const profile = mk(paths);
    const app = await launchApp({ profile });
    try {
      await app.waitFor(`!!(window.__mdtiger && ${ws}.docs.length >= 1)`, 60000);
      const t0 = Date.now();
      await app.eval(`${ws}.restored.then(() => true)`);
      const all = await app.eval(`performance.now()`);
      const firstReady = (app.log().match(/ready ProcessMs=(\d+)/) ?? [])[1];
      record(`Session restore: ${label}`, "report only", Math.round(all), "ms until all tabs are in", null, `window shown after ${firstReady} ms, ${await app.eval(`${ws}.docs.length`)} tabs, wait ${Date.now() - t0} ms`);
    } finally {
      await app.close();
    }
  }
}

function machine() {
  const c = cpus();
  return `${c[0]?.model.replace(/\s+/g, " ").trim() ?? "unknown CPU"}, ${c.length} threads, ${Math.round(totalmem() / 2 ** 30)} GB RAM, Windows ${release()}`;
}

function writeResults() {
  const file = join(ROOT, "tests", "perf", "results.md");
  const head = `# Performance results\n\nWritten by \`npm run perf\` (tests/perf/perf.mjs); newest run last. Targets: NFR-01, NFR-02 (S10 §3.5).\n`;
  if (!existsSync(file)) writeFileSync(file, head);
  const d = new Date();
  const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  let md = `\n## ${stamp}\n\nMachine: ${machine()}\n\n| Measure | Target | Result | Notes |\n|---|---|---|---|\n`;
  for (const r of rows) md += `| ${r.name} | ${r.target} | ${r.value} ${r.unit}${r.ok === null ? "" : r.ok ? "" : " **MISSED**"} | ${r.note} |\n`;
  appendFileSync(file, md);
  console.log(`\nResults appended to ${file}`);
}

const known = { startup, typing, scroll, outline, memory, session };
for (const [name, fn] of Object.entries(known)) {
  if (!want(name) && !(name === "startup" && want("open"))) continue;
  console.log(`\n== ${name}`);
  try {
    await fn();
  } catch (e) {
    record(name, "ran", "error", "", false, String(e.message ?? e).slice(0, 200));
  }
}
if (WRITE && rows.length) writeResults();
const failed = rows.filter((r) => r.ok === false);
console.log(failed.length ? `\n${failed.length} target(s) missed` : "\nAll targets met");
process.exit(failed.length ? 1 : 0);
