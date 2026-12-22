# MdTiger – Handoff

| | |
|---|---|
| **Date** | 2026-12-19 |
| **State** | **v1.0.0 released 2026-12-20** (S01–S12 verified; the owner ran the manual acceptance on rc.4). **Phase 2 started 2026-12-20:** plan in IMPLEMENTATION_PLAN §9, first step [S13 TeX math](steps/S13-tex-math.md). The sections below describe the state before the release and are kept for reference. |
| **Purpose** | Lets a team mate (or their Claude Code session) carry on the coordinating role from where the previous session stopped. Replaces the handoff of 2026-12-11. |

Read this file first, then [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md)
§1–§7 and [steps/S12-packaging-and-release.md](steps/S12-packaging-and-release.md).
Anything the repo already records is only pointed to here, not repeated.

## 1. Target

MdTiger is the owner's own Markdown viewer and editor, replacing Zettlr for
reading and lightly editing mostly AI-generated Markdown (tables, Mermaid,
code blocks).

- Fast: ≤ 1 s warm, ≤ 2 s cold start (NFR-01); big documents stay smooth.
- Three modes per tab: Rendered, Source, Split. Live preview is phase 2, and
  the architecture keeps it possible (NFR-09).
- Survives sleep, hibernate and network changes without modal dialogs
  (NFR-10/11).
- Windows first; per-user install without admin; default `.md` handler.
- Public, MIT-licensed repo `laszloban/MdTiger`. Keep every document free of
  company names and internal paths.

Requirements: [FUNCTIONAL_REQUIREMENTS.md](FUNCTIONAL_REQUIREMENTS.md).
Steps: [steps/](steps/) S01–S12.

## 2. Where things stand

| Step | Status | Commit |
|---|---|---|
| S01–S11 | Verified, all open issues decided | see IMPLEMENTATION_PLAN §1 (S10 `804737f`, S11 `ea04267`) |
| **S12** Packaging and release | **Done, awaiting verification** | `3388b3e`, committed before verification, at the owner's request, so this handoff has the code; see §6 for the commit procedure once verified |

What S12 built (details in the step file §6):

- **Installer:** NSIS, per user, to `%LOCALAPPDATA%\Programs\MdTiger`; registers
  `.md` / `.markdown` with ProgId `MdTiger.md` and the tiger document icon,
  plus a Default apps entry. WebView2 `downloadBootstrapper`. Uninstall keeps
  settings unless "Also remove settings, styles and logs" is ticked (default
  off). An upgrade keeps settings and closes a running MdTiger.
  Tauri 2.12.6 cannot set the document icon or the install folder, so
  `src-tauri/installer.nsi` is a copy of Tauri's template with two marked
  changes, and `src-tauri/installer-hooks.nsh` adds the rest. Read
  `docs/release.md` before updating Tauri.
- **Portable zip:** a `portable.flag` next to the exe moves settings, styles,
  drafts, logs and WebView data into `data\` beside it.
- **Version:** `package.json` is the single source; `tools/set-version.mjs`
  writes the other files. Release 1.0.0. The exe shows "MdTiger contributors".
- **Release tooling:** `tools/release.ps1` (checks, perf, installer, portable
  zip, SHA-256 checksums, CHANGELOG template, winget manifest) into
  `release\<version>\` (git-ignored); `.github/workflows/release.yml` builds a
  **draft** GitHub Release on a `v*` tag, with a marked place for a later
  signing step; winget manifest in `winget/` with `winget/README.md`.
- **Docs:** README (features, install, SmartScreen note, default app, generated
  shortcut table, build and test, releasing) with light and dark screenshots
  in `docs/images/`; `CHANGELOG.md`; `docs/release.md`.
- **S10-05 carry-over fixed:** the shell queues `host-event`s until the page
  reports ready (`src-tauri/src/main.rs`, `recovery.rs`).

Tests on the VM (release build): Vitest 445, cargo 52, e2e 143 of 143; the
install test (`MDTIGER_INSTALL_TEST=1`, `tests/e2e/s12-install.test.mjs`)
7 of 7. `tools/release.ps1 -SkipChecks` ran end to end on 2026-12-19.
`npm run perf` meets every target except the Rendered scroll median (S12-01).

## 3. S12 open issues waiting for the owner

The coordinator's recommendation is in the last column. The step file §7 has
the full text.

| ID | Issue | Recommendation |
|---|---|---|
| S12-01 | `npm run perf` misses "Rendered scroll, 200 px per frame, median ≤ 20 ms" on some runs on the VM (17 to 36 ms). S10 and S11 had the same miss; S12 changed no front-end code. | Keep the target, judge it on real hardware. |
| S12-02 | The install test cannot double-click a file: Windows 11 shows its "How do you want to open this file" chooser until a default is picked, so the test runs the ProgId's registered command. | Accept; manual checks 2 and 3 cover the real double-click. |
| S12-03 | The installer uses copies of Tauri 2.12.6's NSIS template (`installer.nsi`, `installer-lang-en.nsh`), which must be refreshed when Tauri is updated. | Accept; documented, and the install test catches a broken copy. |
| S12-04 | winget identifier `MdTiger.MdTiger`, publisher "MdTiger contributors". The manifest holds the hash of the local build; the CI build differs. | **Owner decides the identifier.** Regenerate the manifest from the published installer before submitting (`winget/README.md`). |
| S12-05 | A silent install creates no desktop shortcut unless `/DESKTOP` is given. | Accept. |
| S12-06 | An upgrade closes a running MdTiger without asking (silent) or after one OK (interactive). | Accept: unsaved text is kept as drafts. |
| S12-07 | The `.md` document icon is generated by a script, not designed. | Accept, or the owner supplies an icon (`tools/make-doc-icon.ps1` lists the sizes). |
| S12-08 | README screenshots use `tests/fixtures/showcase.md`, whose text still says "spike". | **Done (2026-12-20, after the 1.0.0 release):** `docs/sample.md` and new screenshots, taken of the macOS build (window capture at 2x); `tools/screenshots.mjs` opens `docs/sample.md` for Windows shots. |
| S12-09 | The release is unsigned: SmartScreen warns; winget's checks may flag it. | As decided (OI-03): SignPath later; the workflow has the place. |
| S12-10 | The first install-test run deleted a pre-existing `%APPDATA%\MdTiger` on the VM. | Already fixed in the test; for the record only. |

## 4. Manual acceptance (the owner)

Use `release\1.0.0\MdTiger_1.0.0_x64-setup.exe` (build it with
`tools/release.ps1` on a fresh clone). Run installers from PowerShell or
Explorer, **not Git Bash**: Git Bash turns `/S` into `S:/` and the GUI
installer starts instead.

1. **Install** without admin rights, ideally on a clean user account: goes to
   `%LOCALAPPDATA%\Programs\MdTiger`, Start menu entry with the tiger icon;
   the last page has an unticked desktop-shortcut box.
2. **Explorer:** double-click a `.md` file. Windows first shows its app
   chooser if another Markdown app is registered; pick MdTiger. The file
   opens; a second double-click on another file adds a tab. `.md` files show
   the tiger icon once MdTiger is the default.
3. **Default app:** the banner's *Make default…* → pick MdTiger in Windows'
   Default apps → the banner is gone at the next start.
4. **Start time:** cold start after a reboot ≤ 2 s; warm start ≤ 1 s.
5. **Clipboard:** copy code from MdTiger, paste into Word, Outlook and Teams:
   plain text, original whitespace.
6. **Hibernate and resume** with several tabs open, one unsaved: everything
   intact, no dialogs.
7. **Themes:** light, dark and follow system, including switching Windows'
   mode while MdTiger is open.
8. **Real use:** a day of work replacing Zettlr; note anything annoying as
   new open issues.
9. **Uninstall:** the program, shortcuts and association are gone; settings
   stay, or are removed when the box is ticked.
10. **Upgrade** from an earlier build (e.g. reinstall over 1.0.0): settings
    and the association are kept.
11. **Portable:** unzip `MdTiger_1.0.0_x64-portable.zip` to a folder, run it;
    settings and logs appear in `data\` next to the exe, nothing in
    `%APPDATA%\MdTiger`.

Known and accepted: printing or exporting a PDF from the fixed Dark theme
comes out dark when the app runs **inside a Remote Desktop session**; at the
physical console it is light (S11-10). Don't report it again over RDP.

## 5. Releasing 1.0.0 (after verification)

Full steps in `docs/release.md`; in short:

1. Fix S12-08 (screenshots) and anything else the owner wants before 1.0. (Done: v1.0.0 published 2026-12-20; S12-08 fixed in the repo afterwards.)
2. Commit, then tag `v1.0.0` and push the tag (owner's word needed).
3. The workflow builds a **draft** GitHub Release with the installer, the zip
   and checksums. The owner checks and publishes it.
4. Regenerate the winget manifest with the hash of the **published**
   installer, then the owner submits it to `microsoft/winget-pkgs`
   (`winget/README.md`, e.g. with `wingetcreate`).

## 6. How the work is run

The owner verifies everything by hand; the coordinating Claude session
plans, delegates, reviews and commits.

1. **One implementation session per step**, on a cheaper model (Sonnet), in
   the repo folder, no worktree. Its brief: the step file, the plan, the
   rules in §8, carry-overs from earlier steps; **do not commit**; stop at
   *Done, awaiting verification* and report test counts, deviations, open
   issues (with proposals) and manual checks.
2. The coordinator checks the report (re-runs what is cheap to re-run) and
   summarises it for the owner: what was built, each open issue with a
   recommendation, the manual checks.
3. The owner answers per issue and runs the manual checks. Feedback goes back
   to the same step session until the owner is happy.
4. On the owner's "commit": set the step to *Verified* in plan §1, add a
   "Verified by the user (date)" line above the step's §7, mark its open
   issues **Decided (date)**, commit `S<nn>: <title>`, then
   `Plan: record S<nn> commit` with the hash in the status table, push.
   For S12 the code is already committed: once verified, do the plan and
   step-file updates (and any fixes) in one commit, e.g.
   `S12: verified`, then record its hash.
5. Ideas the owner raises mid-way are added as dated requirements to
   FUNCTIONAL_REQUIREMENTS, plan §8 and the step that will build them.

**Never commit or push anything unless the owner says so in that turn.**

## 7. Decisions (the ones not obvious from the code)

- **Tauri 2** over WPF + WebView2 after a spike (`spike/RESULTS.md`).
  `spike/` is frozen.
- Plain TypeScript, **no UI framework**; CodeMirror 6 + `@lezer/markdown` as
  the **single parser** for editor and rendered view; DOMPurify; Mermaid
  lazily; Lucide icons. The editor text is the only source of truth.
- Drafts are files in `<profile>\drafts`, so unsaved text survives crashes,
  upgrades and hibernate.
- No heading numbering, no in-document TOC (outline sidebar instead), no
  folder/workspace mode.
- Keyboard: the owner types on a **Hungarian** layout: no Ctrl+Alt (AltGr)
  shortcuts. Headings are Alt+1…6; Alt+Left/Right are Back/Forward (S11-04).
- Rendered fixed width 800 px; width mode and theme are per app.
- Print and PDF always use the light palette (`forceLightTheme()` in
  `src/ui/printing.ts`); the window shows light for about a second during
  PDF export from dark (S11-09, accepted).
- External changes: a file watcher (S10) reloads clean files silently and
  asks only for dirty ones. Files on Remote Desktop redirected drives
  (`\\tsclient`) are not reloaded (S10-08, accepted).
- Release: unsigned (SignPath later), GitHub Releases + winget; CI runs
  `check:ci` without the e2e suites (they need a desktop session).

## 8. Rules for any session working in the repo

- **No Unicode glyphs in the UI** (they rendered as missing-glyph boxes):
  Lucide icons or CSS/SVG shapes only.
- Colours only as tokens in `src/styles/tokens.css` (light and dark blocks);
  text pairs go into `tools/contrast.mjs`. Rendered-view CSS lives in
  `@layer render` so custom styles win.
- **No static `::highlight()` rules** in any CSS file: they slow down
  scrolling of big documents; `findRendered.ts` injects them only while a
  search has matches (S11-08).
- A new Rust command must be registered in **both** handler lists in
  `src-tauri/src/main.rs`; the cargo test `handler_lists_match` checks it.
  E2E runs in test mode, so anything that differs in the real app (clipboard,
  opener, dialogs, print) must also be checked by hand on the release exe.
- Don't call `navigator.clipboard.readText()` (WebView2 permission prompt
  hangs); use `host.clipboardText()`.
- Write files containing Windows paths or apostrophes with editor tools, not
  shell heredocs; keep sources LF (`.gitattributes`; a cargo test reads
  `main.rs` by `\n`).
- If a running MdTiger that you did not start locks `mdtiger.exe` or blocks
  the e2e run (single instance), **ask the owner to close it; never kill it.**

## 9. Machine setup

Needed (versions used: Node.js 26 LTS, Rust 1.100, Windows 11, WebView2 159):

1. Git, and a clone of `https://github.com/laszloban/MdTiger`.
2. Node.js LTS (`winget install OpenJS.NodeJS.LTS`).
3. Rust via rustup (MSVC toolchain) plus the Visual Studio Build Tools
   "Desktop development with C++" workload.
4. WebView2 Runtime (part of Windows 11).
5. `npm ci` in the repo root.
6. `npm run check` once: typecheck, Vitest, release build
   (`tauri build --no-bundle`), bundle budget, `cargo test`, then every e2e
   suite. Expect Vitest 445, cargo 52, e2e 143, all green.
   `npm run perf` for the performance targets; `tools/release.ps1` for the
   installer and zip.

Notes:

- The e2e suites drive the real window over CDP and need the desktop: don't
  use the machine during a run. A dedicated VM works well, but run e2e
  files **one at a time** (the npm script does): `node --test` with several
  files runs them in parallel, and the single-instance app then collides.
- On a VM viewed through TightVNC, the VNC server opens the clipboard after
  every change; the e2e helpers `setClipboard` / `clipboard` in
  `tests/e2e/lib/app.mjs` retry for that. Use them, never a one-shot
  `Set-Clipboard`.
- Check the exe timestamp after a build: a pipe once hid a failed build that
  reported exit 0.
- Data locations: settings `%APPDATA%\MdTiger\settings.json` (+ `state.json`,
  `window.json`, `styles\`), logs `%LOCALAPPDATA%\MdTiger\logs\mdtiger.log`.
  The install test (`MDTIGER_INSTALL_TEST=1`) installs into the current
  user profile; it removes its install and registry entries afterwards and
  cleans up only when its preconditions held (S12-10).

## 10. Declined paths

| Path | Why not |
|---|---|
| Extending Zettlr | Slow startup, no code-block copy, error dialogs after hibernate. |
| WPF + WebView2 shell | Worked in the spike, but slower start and two UIs to maintain. |
| A second Markdown library for rendering | One Lezer tree keeps offsets, scroll sync and live preview possible. |
| Folder/workspace mode, file tree | Tabs cover the use (FR-FILE-08 Won't). Reopened by the owner in phase 2: [S20](steps/S20-folder-browser.md). |
| `localStorage` for drafts | Lost with the WebView profile; drafts are files. |
| `navigator.clipboard` / PowerShell for Paste | Permission prompt hangs / slow; `clipboard-win` crate instead. |
| Code signing for 1.0 | Cost; SignPath Foundation later (OI-03). |
| Tauri's stock install folder `%LOCALAPPDATA%\MdTiger` | It is MdTiger's own data folder; the installer uses `%LOCALAPPDATA%\Programs\MdTiger` (S12-03). |
| Polling `\\tsclient` drives for changes | Remote Desktop redirected drives only; not worth it (S10-08). |

## 11. Phase 2 backlog

Live preview; paste rich text as Markdown (FR-EDIT-12); inline TeX math with
MathJax (FR-MD-06); self-contained HTML export; copy as rich text; Mermaid
colours from the theme tokens (S08-07); "Show in folder" selecting the file
(S11-02); and the rest of plan §8's "Later" row.
