# S12 – Packaging and release

| | |
|---|---|
| **Depends on** | S11 |
| **Requirements** | FR-FILE-01 (double-click / file association), FR-APP-05 (registration), FR-APP-06 (installer and file icons), NFR-01 (cold start), NFR-04, NFR-05 |
| **Spike reference** | none |

## 1. Goal

An installable MdTiger 1.0: a per-user installer without admin rights that
registers `.md` and `.markdown` with the tiger icon, a portable build, a
clean uninstall, and a full regression run, so the user can replace Zettlr.

## 2. Scope

**In:** Tauri bundling (NSIS), file associations, WebView2 bootstrap
strategy, portable zip, version metadata, release build script, user
documentation, final regression and manual acceptance.

**Also in:** a GitHub Actions release workflow and a winget manifest
(OI-04, OI-05). **Out:** code signing: releases ship unsigned (OI-03). Keep the release
workflow so that a SignPath signing step can be added later without other
changes, and mention the SmartScreen *More info → Run anyway* step in the
README's install section.

**Carried over:** S10-05 (decided 2026-12-17): a `host-event` (second launch,
file drop) that the shell emits while the page is reloading after a renderer
failure is lost. The shell queues such events until the page reports ready
(a few lines in `src-tauri/src/main.rs`); S01 e2e test 7 is the one that
flaked on it.

## 3. Design and tasks

### 3.1 Installer (`src-tauri/tauri.conf.json` bundle section)

- **NSIS**, `installMode: "currentUser"` (no admin, NFR-04), installs to
  `%LOCALAPPDATA%\Programs\MdTiger`, Start menu shortcut, optional desktop
  shortcut (unchecked by default).
- **File associations** for `.md` and `.markdown`: ProgId from the shared
  constant defined in S09 (e.g. `MdTiger.md`), description
  "Markdown document", the tiger icon as the document icon, open command
  `"…\mdtiger.exe" "%1"`. Registering doesn't make MdTiger the default
  (Windows doesn't allow that silently); S09's banner handles that.
- WebView2: `webviewInstallMode` = `downloadBootstrapper` (Windows 11 and
  current Windows 10 have it); document the offline alternative.
- Uninstall removes the program files, shortcuts and file-association
  entries; it **keeps** settings, styles and logs (ask in the uninstaller:
  "Also remove settings?", default no).
- Upgrade over an existing install keeps settings; the running app is
  asked to close (single instance) or the installer waits.

### 3.2 Portable build

A zip with `mdtiger.exe` and a `README.txt`. When a file named
`portable.flag` sits next to the exe, settings, styles and logs live in a
`data\` folder next to it instead of `%APPDATA%` / `%LOCALAPPDATA%`
(reuse the profile-dir mechanism from S01).

### 3.3 Version and metadata

- One version source: `package.json` → `tauri.conf.json` →
  `Cargo.toml` (a small `tools/set-version.mjs` keeps them in sync).
  Release 1.0.0.
- Exe file properties: product name, version, company field empty or
  "MdTiger contributors", copyright, icon.
- About box (S09) shows the same version.

### 3.4 Release script (`tools/release.ps1`)

Runs `npm run check` and `npm run perf`, builds the installer and the
portable zip into `release/<version>/`, writes SHA-256 checksums and a
`CHANGELOG.md` entry template. Doesn't publish anything.

### 3.5 Publishing (OI-04, OI-05)

- `.github/workflows/release.yml`: on a `v*` tag, build the installer and
  the portable zip on `windows-latest`, and create a **draft** GitHub
  Release with both files and their checksums. The user publishes the
  draft.
- A winget manifest (`winget/manifests/…`, installer type `nullsoft`,
  per-user scope) generated from the release, plus the steps for
  submitting it to `microsoft/winget-pkgs` (e.g. with `wingetcreate`).
  The submission itself is done by the user.

### 3.6 Documentation

- `README.md`: what MdTiger is, screenshot (light and dark), features,
  install (installer, portable), making it the default app, keyboard
  shortcuts table (generated from the command registry by
  `tools/shortcuts-md.mjs`), custom styles link, building from source,
  licence.
- `docs/custom-styles.md` (from S08) linked.

## 4. Tests

### 4.1 Automated

- `npm run check` and `npm run perf` pass on the release build.
- `tests/e2e/s12-install.test.mjs` (runs only when
  `MDTIGER_INSTALL_TEST=1`, because it installs into the user profile):
  silent install (`/S`) → the exe exists, `HKCU\Software\Classes\.md`
  open-with lists the ProgId, the ProgId's command points to the exe →
  launch via the association (`cmd /c start "" file.md`) opens the file →
  silent uninstall removes them and keeps `settings.json`.
- Portable: with `portable.flag`, the profile ends up next to the exe, and
  nothing is written to `%APPDATA%\MdTiger`.

### 4.2 Manual acceptance (the user)

The full list, including the items left over from the spike:

1. Install without admin rights on a clean user account; Start menu entry
   with the tiger icon.
2. Explorer: `.md` files show the tiger document icon once MdTiger is the
   default; double-click opens the file; a second double-click adds a tab.
3. The default-app banner → *Make default…* → pick MdTiger → banner gone
   on next start.
4. **Cold start after a reboot ≤ 2 s**; warm start ≤ 1 s.
5. **Paste code copied from MdTiger into Word, Outlook and Teams:** plain,
   original whitespace.
6. **Hibernate and resume** with several tabs, one dirty: everything intact,
   no dialogs.
7. Light / dark / follow system, including switching Windows' mode live.
8. A day of real use replacing Zettlr: note anything annoying as open
   issues.
9. Uninstall: program gone, settings kept (or removed when chosen).
10. Upgrade from an earlier build keeps settings and the association.

## 5. Done when

The automated checks pass, the user has done the manual acceptance, and the
open issues are listed.

## 6. Implementation notes

**Status: done, awaiting verification.** Tests (VM, release build): Vitest 445, cargo 52, e2e 143 (139 + 4 new
portable tests; the install suite is skipped unless `MDTIGER_INSTALL_TEST=1`; with it, 7 of 7 pass). `npm run perf`:
every target met except the Rendered scroll median (S12-01, a known VM variance).

- **Version:** `package.json` is the source; `tools/set-version.mjs [x.y.z | --check]` writes `tauri.conf.json`,
  `Cargo.toml`, `Cargo.lock`, `package-lock.json`; a unit test fails if they differ. Release is **1.0.0**. Exe
  properties (checked by the install test): ProductName MdTiger, version, CompanyName and copyright
  "MdTiger contributors" (`bundle.publisher`, `bundle.copyright`).
- **Installer** (`npx tauri build --bundles nsis`; `check:ci` still uses `--no-bundle`): NSIS, `currentUser`,
  WebView2 `downloadBootstrapper` (silent). The ProgId (`MdTiger.md`) is `bundle.fileAssociations[0].name`; a cargo
  test ties it to `system::PROG_ID`. Tauri 2.12.6 can neither choose the document icon nor the install folder, so:
  - `src-tauri/installer.nsi` is Tauri's template (fetched from the matching tag) with two marked changes: default
    folder `%LOCALAPPDATA%\Programs\MdTiger` (the stock `%LOCALAPPDATA%\MdTiger` is MdTiger's own data folder), and
    no desktop shortcut in silent installs unless `/DESKTOP` is given. See `docs/release.md` before updating Tauri.
  - `installer-hooks.nsh`: document icon (`document.ico` shipped as a resource), `OpenWithProgids`, a
    `RegisteredApplications` / Capabilities entry (so Windows lists MdTiger under Default apps and S09's
    `registeredAppUser=MdTiger` finds it), removal of all of it on uninstall, and `/DELETEAPPDATA` for the silent
    uninstall. The template's own association backup is wrong on an upgrade (it stores `MdTiger.md` as the "previous"
    class and restores it on uninstall); the hooks repair it. Without the repair `.md` kept pointing at `MdTiger.md`.
  - The uninstaller's checkbox (Tauri's "delete app data") is renamed "Also remove settings, styles and logs"
    (`installer-lang-en.nsh`), default unticked, and wired to `%APPDATA%\MdTiger` and `%LOCALAPPDATA%\MdTiger`.
  - Upgrade over an install: the template closes a running MdTiger through the Windows Restart Manager (checked by
    hand: silent upgrade with the app open, 1 s, app closed, settings and association intact). Drafts are files, so
    a dirty tab is restored at the next start.
  - `uninstall.exe /S` copies itself to a temp folder and returns at once; scripts (and the test) must poll.
- **Portable:** `profile.rs`: `portable.flag` next to the exe puts settings, styles, drafts, logs and the WebView
  data in `data\` (after `MDTIGER_PROFILE_DIR`, which still wins for the tests). The zip
  (`tools/package.ps1`) holds `mdtiger.exe`, `README.txt`, `portable.flag`, `data\README.txt`.
- **S10-05 (host-event queue):** `AppState.host_queue`: `emit_host_event` queues while the page is not ready; the
  page's `app_ready` (called on every page load) flushes in order; the renderer-failure handler in `recovery.rs`
  marks the page as loading before `Reload()`. Unit tests on `HostQueue`. S01 test 7 passed in all runs since.
- **Release tooling:** `tools/release.ps1` (check, perf, installer, package, CHANGELOG template, winget manifest),
  `tools/package.ps1` (shared with the workflow), `.github/workflows/release.yml` (tag `v*`, `check:ci`, draft release
  via `gh`, marked place for a signing step), `tools/winget-manifest.mjs` + `winget/README.md`. `release/` is ignored.
- **README:** features, install (installer switches, portable, SmartScreen "More info, Run anyway", WebView2
  offline), default app, shortcut table generated by `tools/shortcuts-md.mjs --write` (reads the real command
  registry through the exe; `--check` compares), data locations, build and test, releasing. Screenshots (light and dark,
  the showcase document) from `tools/screenshots.mjs` in `docs/images/`.
- **Gotchas:** (1) In Git Bash `installer.exe /S` becomes `S:/` (path conversion): the installer then runs its
  GUI. Use PowerShell or `cmd`. (2) `String.raw` with `\${x}` does not substitute (the backslash escapes the `$`).
  (3) With other Markdown handlers registered (VS Code here) and no default chosen, Windows 11 shows its "How do you
  want to open this file" chooser for `cmd /c start "" file.md`, so the install test runs the ProgId's registered
  open command instead (what Explorer runs once MdTiger is chosen). (4) My first install-test run removed a
  `%APPDATA%\MdTiger` that existed before it (the cleanup ran although the precondition check had failed; it was
  settings/test leftovers on this VM). The test now cleans up only after its preconditions held. (5) Python's default
  text mode wrote CRLF into some files; `.gitattributes` wants LF (a cargo test reads `main.rs` by `\n`).
- **Profile left clean:** nothing installed, no MdTiger keys under HKCU (`Software\MdTiger`, ProgId, Uninstall,
  RegisteredApplications, OpenWithProgids), `%APPDATA%\MdTiger` and `%LOCALAPPDATA%\MdTiger` absent. MdTiger was
  never made the default app.

## 7. Open issues

| ID | Issue | Proposal |
|---|---|---|
| S12-01 | `npm run perf` misses "Scrolling big.md, Rendered, 200 px per frame, median <= 20 ms" on some runs on this VM (software rendering): 35.8 ms in the full run; 17.3, 21.6, 35.8 ms in three reruns. S10 and S11 recorded the same miss. No front-end code changed in S12. | Judge on real hardware (manual check in S10 §), keep the target; or make perf take the best of 3 runs. |
| S12-02 | The automated install test cannot use `cmd /c start "" file.md` (step §4.1): Windows 11 shows its chooser until a default is picked. The test runs the ProgId's registered command instead. | Accept; manual acceptance items 2 and 3 cover the real double-click and the chooser. |
| S12-03 | `src-tauri/installer.nsi` and `installer-lang-en.nsh` are copies of Tauri 2.12.6's; they must be refreshed when Tauri is updated. | Accept (documented in `docs/release.md`); the install test catches a broken template. Alternative: drop the folder and shortcut changes and use Tauri's stock `%LOCALAPPDATA%\MdTiger` (shares the folder with the data). |
| S12-04 | winget identifier chosen as `MdTiger.MdTiger`, publisher "MdTiger contributors". The committed manifest has the hash of the local build; the workflow's build differs (timestamps). | Owner confirms the identifier; regenerate with the hash of the published installer (`winget/README.md`), or upload the locally built files to the draft instead of the workflow's. **Decided (2026-12-20):** `MdTiger.MdTiger` stays; the S19 workflow submits with the published installer's hash. |
| S12-05 | A silent install makes no desktop shortcut (Tauri's default would); `/DESKTOP` asks for one. The interactive installer has the unticked "create desktop shortcut" box on the last page. | Accept. |
| S12-06 | Upgrading closes a running MdTiger through the Restart Manager without asking (silent) or after one OK prompt (interactive). | Accept: drafts keep unsaved text. |
| S12-07 | The `.md` document icon is drawn by a script (page, tiger, "MD" band): fine at 16 to 256 px but not a designed icon. | Owner may supply an icon; `tools/make-doc-icon.ps1` documents the sizes. |
| S12-08 | README screenshots use `tests/fixtures/showcase.md`, whose text still says "spike". | Write a small `docs/` sample document for the screenshots. |
| S12-09 | The release is unsigned: SmartScreen warns (OI-03); winget's pipeline may flag it. | As decided: SignPath later; the workflow has the place. |
| S12-10 | The first install-test run deleted a pre-existing `%APPDATA%\MdTiger` on this VM (see §6, gotcha 4). | Fixed in the test; mentioned for the record. |
