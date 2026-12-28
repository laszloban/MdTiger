// One version for the whole project: package.json is the source, this copies it into
// src-tauri/tauri.conf.json, src-tauri/Cargo.toml, Cargo.lock and package-lock.json.
//
//   node tools/set-version.mjs 1.0.0     set a new version everywhere
//   node tools/set-version.mjs           re-sync from package.json
//   node tools/set-version.mjs --check   exit 1 when the files disagree (used by a unit test)

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const p = (f) => join(ROOT, f);
const SEMVER = /^\d+\.\d+\.\d+$/;

const readJson = (f) => JSON.parse(readFileSync(p(f), "utf8"));
const writeText = (f, text) => writeFileSync(p(f), text);

/** Replaces the first `version = "x"` line of the [package] table (Cargo.toml). */
export function cargoTomlVersion(text) {
  return /^\[package\][\s\S]*?^version\s*=\s*"([^"]+)"/m.exec(text)?.[1];
}
function setCargoToml(text, v) {
  return text.replace(/(^\[package\][\s\S]*?^version\s*=\s*")[^"]+(")/m, `$1${v}$2`);
}
function lockVersion(text) {
  return /name = "mdtiger"\r?\nversion = "([^"]+)"/.exec(text)?.[1];
}
function setLock(text, v) {
  return text.replace(/(name = "mdtiger"\r?\nversion = ")[^"]+(")/, `$1${v}$2`);
}

/** The version found in each file. */
export function versions() {
  const lock = readJson("package-lock.json");
  return {
    "package.json": readJson("package.json").version,
    "package-lock.json": lock.version,
    "package-lock.json (root package)": lock.packages?.[""]?.version,
    "src-tauri/tauri.conf.json": readJson("src-tauri/tauri.conf.json").version,
    "src-tauri/Cargo.toml": cargoTomlVersion(readFileSync(p("src-tauri/Cargo.toml"), "utf8")),
    "src-tauri/Cargo.lock": lockVersion(readFileSync(p("src-tauri/Cargo.lock"), "utf8")),
  };
}

function setAll(v) {
  const edit = (f, fn) => {
    const raw = readFileSync(p(f), "utf8");
    writeText(f, fn(raw));
  };
  // JSON files keep their layout: only the version values are replaced.
  edit("package.json", (t) => t.replace(/("version":\s*")[^"]+(")/, `$1${v}$2`));
  edit("package-lock.json", (t) => {
    let n = 0;
    return t.replace(/("version":\s*")[^"]+(")/g, (m, a, b) => (++n <= 2 ? `${a}${v}${b}` : m));
  });
  edit("src-tauri/tauri.conf.json", (t) => t.replace(/("version":\s*")[^"]+(")/, `$1${v}$2`));
  edit("src-tauri/Cargo.toml", (t) => setCargoToml(t, v));
  edit("src-tauri/Cargo.lock", (t) => setLock(t, v));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const arg = process.argv[2];
  if (arg === "--check") {
    const found = versions();
    const distinct = new Set(Object.values(found));
    if (distinct.size !== 1) {
      console.error("versions differ:", found);
      process.exit(1);
    }
    console.log(`all files say ${[...distinct][0]}`);
  } else {
    const v = arg ?? readJson("package.json").version;
    if (!SEMVER.test(v)) {
      console.error(`not a version like 1.2.3: ${v}`);
      process.exit(2);
    }
    setAll(v);
    console.log(`version ${v}:`, versions());
  }
}
