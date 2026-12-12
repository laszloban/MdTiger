# MdTiger – Handoff

| | |
|---|---|
| **Date** | 2026-12-11 |
| **State** | S01–S09 verified, committed and pushed. **S10 is next.** Working tree clean. |
| **Purpose** | Lets a Claude Code session on another machine (a dedicated VM for UI development) carry on the coordinating role from where the previous session stopped. |

Read this file first, then [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md)
§1–§7. Everything below that the repo already records is only pointed to, not
repeated.

## 1. Target

MdTiger is the owner's own Markdown viewer and editor, replacing Zettlr for
reading and lightly editing mostly AI-generated Markdown (tables, Mermaid,
code blocks). Goals in one line each:

- Fast: ≤ 1 s warm, ≤ 2 s cold start (NFR-01); big documents stay smooth.
- Three modes per tab: Rendered, Source, Split. Live preview is phase 2 but
  the architecture keeps it possible (NFR-09).
- Survives sleep, hibernate and network changes without modal dialogs
  (NFR-10/11).
- Windows first; per-user install without admin; default `.md` handler.
- Public, MIT-licensed repo `laszloban/MdTiger` (personal account). Keep
  every document free of company names and internal paths.

Full requirements: [FUNCTIONAL_REQUIREMENTS.md](FUNCTIONAL_REQUIREMENTS.md)
(Draft 0.7). Steps: [steps/](steps/) S01–S12.

## 2. Where things stand

| Step | Status | Commit |
|---|---|---|
| S01–S09 | Verified | see IMPLEMENTATION_PLAN §1 (S09 = `7e99979`) |
| **S10** External changes, resilience, performance | **Not started – next** | |
| S11 Find in Rendered view, link history, print, **direct PDF export** | Not started | |
| S12 Packaging and release | Not started | |

Requirements added during implementation (all already in the step files):

| ID | What | Step |
|---|---|---|
| FR-CODE-09 | Code-fence language completion and unknown-tag marker | S09 (done) |
| FR-STYLE-06 | Rendered width switch: Fixed (800 px) / Wide tables / Full | S08 (done) |
| FR-APP-07 | Own context menu, WebView2's never shown | S09 (done) |
| FR-EXPORT-04 | Export to PDF directly (WebView2 `PrintToPdf`), A4 default | **S11** |
| FR-EDIT-12 | Paste rich text (Word, browser) as Markdown | Phase 2 (C) |
| FR-MD-06 | Inline TeX math (`$…$`, `$$…$$`) rendered with MathJax | Phase 2 (C) |

## 3. How the work is run

The owner verifies everything by hand; the coordinating Claude session
plans, delegates, reviews and commits.

1. **One implementation session per step**, on a cheaper model (Sonnet),
   in the repo folder, no worktree. Its brief: read the plan protocol (§2),
   the step file, the S07–S09 implementation notes/gotchas; carry-overs from
   earlier steps; the rules in §5 below; **do not commit**; stop at
   status *Done, awaiting verification* and report test counts, deviations,
   open issues and manual checks.
2. The coordinator summarises that report for the owner: what was built,
   deviations, each open issue with a recommendation, the manual checks.
3. The owner answers per issue and runs the manual checks. Feedback goes back
   to the same step session (it has the context) until the owner is happy.
4. On the owner's "commit": set the step to *Verified* in plan §1, add a
   "Verified by the user (date)" line above the step's §7, mark its open
   issues **Decided**, commit `S<nn>: <title>`, then
   `Plan: record S<nn> commit` with the hash in the status table, push.
5. Ideas the owner raises mid-way are added as requirements (dated) to
   FUNCTIONAL_REQUIREMENTS, the plan's coverage table (§8) and the step that
   will build them, then committed when the owner says so.

**Never commit or push anything unless the owner says so in that turn.**

## 4. Decisions (the ones not obvious from the code)

Recorded in the docs; listed here so they aren't re-opened:

- **Tauri 2** over WPF + WebView2 after a spike (`spike/RESULTS.md`): both
  passed, Tauri started faster (0.44 s vs 0.84 s). `spike/` is frozen.
- Plain TypeScript, **no UI framework**; CodeMirror 6 + `@lezer/markdown`
  as the **single parser** for editor and rendered view; DOMPurify; Mermaid
  lazily; Lucide icons.
- The editor text is the only source of truth; all edits are CodeMirror
  transactions.
- Drafts are files in `<profile>\drafts`; invalid UTF-8 opens lossily with a
  notice on save (OI-06).
- No heading numbering anywhere; no in-document TOC; outline sidebar instead.
- No workspace / folder mode; tabs only.
- Formatting toolbar disabled in Rendered mode and inside code (S07).
- Keyboard (owner types on a **Hungarian** layout): no Ctrl+Alt (AltGr)
  shortcuts; digits by `KeyboardEvent.code`, except where the typed
  character is meant: **Alt+0** (paragraph) and **Ctrl+0 / Ctrl+Plus / Ctrl+Minus**
  (zoom) match the typed `0`, `+`, `-`. Headings are **Alt+1…6**. Avoid
  `` ` ``, `[`, `]`, `\`.
- Rendered fixed width 800 px ("about an A4 page at 11 pt" – the owner likes
  it). Width mode and theme are per app, not per tab.
- Settings the user sets (fonts, size, width) beat any style, built-in or
  custom; an empty font setting means "the style's font".
- Ctrl+N opens new documents in Split (you can't type in Rendered).
- Links: `http(s)` open in the default browser (needs
  `opener:allow-default-urls`, guarded by a Rust test).
- Release: unsigned (SignPath later), GitHub Releases + winget, CI on
  GitHub Actions without the e2e suites (plan §7, OI-01…07).

## 5. Rules for any session working in the repo

- **No Unicode glyphs in the UI** (they rendered as missing-glyph boxes):
  Lucide icons or CSS/SVG shapes only.
- Colours only as tokens in `src/styles/tokens.css` (both light and dark
  blocks); text pairs go into `tools/contrast.mjs`. `tools/colors.test.mjs`
  fails on a literal colour elsewhere. Rendered-view CSS lives in
  `@layer render` so custom styles win.
- A new Rust command must be registered in **both** handler lists in
  `src-tauri/src/main.rs` (normal and test mode); the cargo test
  `handler_lists_match` checks it. E2E tests run in test mode, so anything
  that differs in the real app (clipboard, opener, dialogs) must also be
  checked by hand on the release exe – S09's menu Paste passed every test
  and still failed in the real app.
- Don't call `navigator.clipboard.readText()` (WebView2 permission prompt
  hangs); use `host.clipboardText()`.
- Write files containing Windows paths or apostrophes with the editor
  tools, not shell heredocs (backslashes got mangled several times).
- If a running MdTiger locks `mdtiger.exe` or blocks the e2e run (single
  instance), **ask the owner to close it; never kill it.**

## 6. Machine setup on the VM

Versions on the previous machine: Node.js 26.13.1 (LTS, via winget), Rust
1.100.0, Windows 11. Needed:

1. Git, and a clone of `https://github.com/laszloban/MdTiger`.
2. Node.js LTS (`winget install OpenJS.NodeJS.LTS`).
3. Rust via rustup, MSVC toolchain, plus the Visual Studio Build Tools
   "Desktop development with C++" workload (Tauri prerequisite).
4. WebView2 Runtime (already present on Windows 11).
5. `npm ci` in the repo root.
6. `npm run check` once to prove the setup: typecheck, Vitest, the release
   build (`tauri build --no-bundle`), `cargo test`, then every e2e suite
   (`node --test --test-concurrency=1 tests/e2e/`). Expect about 386 Vitest,
   40 cargo and 116 e2e tests, all green.

Shell notes from the previous machine (check whether they still apply):

- Node wasn't on `PATH` in Claude Code's shells. Call it by full path,
  e.g. `& "C:\Program Files\nodejs\npx.cmd" tauri build --no-bundle` in
  PowerShell, and **check the exe timestamp** afterwards – a pipe once hid a
  failed build that reported exit 0.
- `core.autocrlf=true`; `.gitattributes` keeps sources LF and fixtures
  byte-exact.
- Logs: `%LOCALAPPDATA%\MdTiger\logs\mdtiger.log`. Settings:
  `%APPDATA%\MdTiger\settings.json` (+ `state.json`, `window.json`,
  `styles\`). The test template style is
  `docs/examples/default-template.css` (copy it into `styles\` to pick it in
  the View menu).

**Why the VM helps:** the e2e tests drive the real window over CDP and need
focus. Every intermittent e2e failure so far (S04, S06-11) came from the
owner using the machine during a run. On the VM, runs can go unattended –
still don't run them while the owner is working *inside* the VM.

## 7. Declined paths

| Path | Why not |
|---|---|
| Extending Zettlr | Slow startup, no code-block selection/copy, error dialogs after hibernate; upstream issues too deep. |
| WPF + WebView2 shell | Worked in the spike, but slower start and two UIs to maintain. |
| A second Markdown library for rendering | One Lezer tree for editor and view keeps offsets, scroll sync and live preview possible. |
| Folder/workspace mode, file tree | Tabs cover the use; FR-FILE-08 Won't. |
| In-document TOC generation, heading numbering | Outline sidebar instead; AI documents number their own headings. |
| `localStorage` for drafts | Lost with the WebView profile; drafts are files. |
| `tauri-plugin-window-state` | Didn't fit the off-screen rules; ~100 lines of own code (S09). |
| PowerShell `Get-Clipboard` for menu Paste | ~0.3 s and fragile; `clipboard-win` crate instead. |
| `navigator.clipboard` for Paste | WebView2 asks the user for permission and the call hangs. |
| Code signing for 1.0 | Cost; SignPath Foundation later (OI-03). |
| Per-tab width mode | Per app is simpler and what the owner wants (S08-02). |
| Ctrl+Shift+1…6 for headings | Ctrl+Shift+3 is `+` (zoom) on the Hungarian layout; moved to Alt+1…6. |

## 8. Open questions and things to watch

- **S10 next** – the owner already asked for detection of files changed
  outside MdTiger; that is S10 §3.1–3.2. Carry-overs into the S10 brief:
  - S08-05: the custom-styles folder is polled once a second; S10's watcher
    can take that over (and `settings.json`, also polled since S09).
  - S09-02: reopened session tabs all load at start; S10's performance
    work should measure it with many/large files and add lazy placeholder
    tabs if needed.
  - S04 e2e: the Split mode-switch and scroll-sync tests failed twice in
    one full run on 2026-12-10 and passed 10/10 alone. Re-check on the VM;
    if they still flake with nobody touching the machine, it's a real race.
- **S11** gets FR-EXPORT-04 (direct PDF) – read its §3.5.
- **S12**: the installer must register ProgId `MdTiger.md`
  (`system::PROG_ID`, S09-07). *Make default…* currently falls back to the
  general Default apps page until the app is registered.
- Phase 2 backlog (C items): live preview, paste rich text as Markdown
  (FR-EDIT-12), inline TeX math with MathJax (FR-MD-06), self-contained HTML export, copy as rich text, Mermaid
  colours from the theme tokens (S08-07), and the rest of plan §8's
  "Later" row.
- Not yet decided: nothing blocking. Each step's §7 holds its decided
  issues.

## 9. Starting the next step (S10)

Suggested brief for the S10 implementation session (adapt as needed):

> Implement step S10 of MdTiger: `Planning/steps/S10-resilience-and-performance.md`.
> Read first `Planning/HANDOFF.md`, `Planning/IMPLEMENTATION_PLAN.md` (§2–§7),
> the step file, and the §6 notes/gotchas of S07–S09. Carry-overs: S08-05
> and the S09 `settings.json` poll can move to the watcher; S09-02 lazy
> session tabs if the measurements need it; check the S04 e2e flake. Follow
> the rules in HANDOFF §5. Before the e2e run, make sure nobody is using the
> VM. Do NOT commit. Done when all S10 tests pass in `npm run check`, §6 and
> §7 are written, the status says *Done, awaiting verification*, and your
> final message lists test counts, deviations, open issues and manual checks.
