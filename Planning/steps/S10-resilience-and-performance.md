# S10 – External changes, resilience, performance

| | |
|---|---|
| **Depends on** | S09 |
| **Requirements** | FR-FILE-04, NFR-01, NFR-02, NFR-10, NFR-11 (review) |
| **Spike reference** | `spike/tauri/src-tauri/src/main.rs` `watch_file`/`unwatch_file`; `spike/frontend/src/main.ts` section *external changes & resume* (`checkExternal`, `onResumed`, timer-gap check), `retryImages`; `spike/tests/scroll-experiment.mjs`, `spike/tests/profile-typing.mjs`, `spike/measure-startup.ps1` |

## 1. Goal

MdTiger stays correct and quiet when the world changes underneath it
(files edited elsewhere, sleep and hibernate, network loss, a dying web
engine), and it meets the startup and big-document targets with the full
feature set, measured, not assumed.

## 2. Scope

**In:** file watching and the reload/keep-mine flow, deleted and renamed
files, resume handling, image retry, a review of error handling, the
performance suite and any fixes it needs.

**Out:** diff view for conflicts (FR-FILE-04 marks it C).

## 3. Design and tasks

### 3.1 Watching (Rust `watcher.rs`)

- Port the spike: watch the **folder** of each open file (editors often save
  by writing a temp file and renaming), filter events to the open paths,
  debounce 200 ms per path, emit `changed` / `removed` host events.
- Own saves: the front end ignores a `changed` event whose mtime equals the
  one returned by its own `write_file`.
- Unwatch when the last tab of a folder closes.

### 3.2 Reacting (`src/core/external.ts`) (FR-FILE-04)

| Situation | Behavior |
|---|---|
| Changed, no local edits | Reload silently, keep the scroll position (by source offset of the top block, clamped) and cursor as near as possible; status hint "Reloaded – changed outside MdTiger". Undo history: the reload is one undoable transaction. |
| Changed, local edits | Non-blocking banner on that tab: "Changed on disk. *Reload* (lose my edits) / *Keep mine*". *Keep mine* re-bases: the next save overwrites, and the draft's base mtime is updated (spike lesson). Only the banner's tab is affected. |
| Deleted or renamed away | Banner: "Deleted on disk. *Save* to recreate / *Close*". The text stays; the tab is dirty. |
| Recreated after deletion | Treat as changed. |
| Tab not active | Same rules; the banner shows when the tab is activated, and the tab title gets a small indicator. |

### 3.3 Resume and network (NFR-10)

- Resume detection: the spike's timer-gap check (a 1 s interval; a gap
  > 5 s means the machine slept). Optionally add a Rust-side
  power-broadcast listener (`WM_POWERBROADCAST` / `PBT_APMRESUMEAUTOMATIC`)
  if it's cheap; both funnel into one `resumed` handler, debounced.
- On resume: `stat` every open file and run §3.2 for changed ones (watcher
  events may have been missed); re-arm watchers; retry failed images.
- On the `online` event: retry failed remote images.
- Retrying an image means re-setting its `src` with a cache-busting
  fragment only for previously failed ones; the Markdown is unchanged.

### 3.4 Error-handling review (NFR-11)

Go through every `await host.*` call and every Rust command: each failure
path logs and, where the user needs to know, shows a status hint or banner;
none throws into the console unhandled, none shows a dialog. Add the list
of failure paths and their handling to the implementation notes.

### 3.5 Performance suite (`tests/perf/`, `npm run perf`)

| Measure | Target | Method |
|---|---|---|
| Warm startup, `showcase.md` | ≤ 1 s, aim ≤ 0.6 s | `tools/measure-startup.ps1 -Runs 10 -Document tests/fixtures/showcase.md` |
| Warm startup, no document | ≤ 0.5 s | same, no document |
| Open `big.md` (2 MB) | ≤ 3 s to first paint | open via command line, read `ready` |
| Typing in `big.md`, Source / Split | p90 < 50 ms | 200 keystrokes, spike method |
| Scrolling `big.md`, Rendered | median frame ≤ 20 ms | spike `scroll-experiment.mjs` method |
| Outline click → heading visible, `big.md` | ≤ 200 ms | |
| Memory with 10 tabs incl. `big.md` | report only | WebView2 process working set |

- Write results to `tests/perf/results.md` (date, machine, numbers) on each
  run, keeping history.
- Fix what misses a target; typical suspects: Mermaid loaded eagerly,
  code-language parsers loaded at startup, outline rebuilt too often,
  unnecessary full re-renders.
- Add a check to `npm run check` that fails if the main JS bundle grows
  beyond a budget (set it at the current size + 15 %, note it).

## 4. Tests

### 4.1 Unit

- Reload decision table (§3.2) as a pure function.
- Scroll-position mapping after a reload (offset clamping, same block
  found by content when offsets move).
- Timer-gap resume detector with a fake clock.

### 4.2 End to end (`tests/e2e/s10-resilience.test.mjs`)

1. Change the open file on disk without local edits → content reloads, top
   heading still in view, status hint shown, no banner.
2. Same with local edits → banner; *Keep mine* → save overwrites the
   outside change; and a fresh run with *Reload* → outside content shown.
3. Save from another "editor" by temp-file + rename → detected as a change.
4. Delete the file → banner; *Save* recreates it.
5. Own save → no reload, no banner.
6. Simulated resume (test hook advancing the gap detector, or a real
   suspend of the timer) with a file changed while "asleep" and the watcher
   stopped → change detected after resume.
7. A failed remote image is retried on the `online` event (CDP
   `Network.emulateNetworkConditions` offline → online with a local test
   HTTP server serving the image).
8. Renderer kill with dirty tabs in several modes, outline folds and an
   open banner → everything restored except the banner, which is
   re-derived.
9. `npm run perf` meets the targets in §3.5.
10. Earlier suites still pass.

### 4.3 Manual

- Real hibernate and resume with a file changed on another machine via a
  network share while asleep.
- Unplug the network with a document full of remote images, plug it back
  in: images appear, no dialogs.
- Cold start after a reboot ≤ 2 s (NFR-01).

## 5. Done when

All tests pass with `npm run check` and `npm run perf`, manual checks done,
open issues listed.

## 6. Implementation notes

**Result (2026-12-11):** typecheck, **410 Vitest** (386 earlier + 24 new), **45 `cargo test`** (40 + 5), release build and bundle budget green; **128 end-to-end tests** (116 earlier + 12 in `tests/e2e/s10-resilience.test.mjs`). In the one full e2e run, 124 passed and 4 failed for reasons outside S10; on re-runs S09-3 and S09-10b passed, S01-7 passes in a whole-file run (it needs test 6's app, see below), and S09-13b still fails on `Set-Clipboard` (VNC clipboard transfer, see below). `npm run perf` meets every target (table below). The manual checks are left to the owner.

**What was built**
- **Watcher** (`src-tauri/src/watcher.rs`, crate `notify` 8): the front end names the files; the shell watches their *folders* (a save by temp file + rename is seen), keeps events for the named files, waits 200 ms after the last event per path (one debouncer thread, 50 ms tick) and emits `file-event` `{type: "changed", path, mtime}` or `{type: "removed", path}` (`removed` = the file does not exist at that moment). A folder's watcher is dropped with the last file in it. Commands `watch_file`, `unwatch_file`, `watch_rearm` (both handler lists) and the test-only `test_pause_watcher`. Host: `watchFile`, `unwatchFile`, `watchRearm`, `onFileEvent` (`host.ts`; one `listen` for all handlers in `tauri.ts`).
- **Reacting** (`src/core/external.ts`): `decideExternal` (the decision table, pure), `mapTopPosition` (reading position after a reload: same offset if the line is still there, else the nearest identical line, else clamped, always a line start), `ExternalChanges` (watches exactly the open tabs' files, one check at a time per tab, `recheckAll` for resume). Changed + no local edits: `Workspace.applyDisk` replaces only the differing middle part in **one undoable transaction** (cursor and undo history stay; Ctrl+Z after a *Reload* banner brings the edits back), the tab becomes clean, the draft goes, status hint "Reloaded – changed outside MdTiger" (with the tab name for a hidden tab). A different line separator rebuilds the editor state instead (history is lost then; rare). Same text on disk: only the modification time is adopted. Changed + edits: banner with **Reload (lose my edits)** / **Keep mine** (`#banner-reload`, `#banner-keep`); *Keep mine* takes the file's current mtime as the base and rewrites the draft. Deleted/renamed away: `Doc.missing` (new; `isDirty = missing || edited`), banner **Save** / **Close** (`#banner-save`, `#banner-close`), a draft is written at once; *Save* recreates the file and re-arms its watcher; *Close* closes silently unless there are edits too. A file that comes back is just a change. Own saves are ignored because the event's mtime equals `doc.mtime`; a same-text read is the safety net. Hidden tabs follow the same rules; a tab with a changed/deleted banner shows a red dot (`.tab-external`, CSS shape) and the banner appears on activation. Banners carry their own buttons (`BannerState.actions`, rendered by `views.ts`).
- **Resume and network** (`src/core/resume.ts`, wired in `main.ts`): `ResumeDetector` (1 s interval, gap > 5 s = resume, injected clock). On resume: re-arm watchers, `stat` every open file and run the rules for changed ones, re-check the active custom style and `settings.json`, retry failed images. `window` `online`: retry failed images (`ImageLoader.retryFailed`, which S05 had already written). Test hook `__mdtiger.simulateResume(ms)` skews the detector's clock.
- **Carry-overs taken over by the watcher:** the 1-second poll of the custom style file (S08-05, `appearance.ts`: `recheck()`, no interval) and of `settings.json` (S09, `main.ts`: `checkSettings`, which waits while a settings write is pending). No polling timers are left in the app except the resume detector.
- **Big documents** (`src/render/view.ts`): see *Performance* below. A document with at least `LARGE_BLOCKS` (1500) top-level blocks gets `data-large` and goes into the page in slices.
- **Bundle budget** (`tools/check-bundle.mjs`, run by `npm run check:ci` after the build): the JavaScript loaded at startup (the entry script and its preloaded chunks of `dist/index.html`) was 819,587 bytes; the budget is 940,000 (+15 %). Lazy chunks (Mermaid, language parsers) are not counted.
- **Performance suite** (`tests/perf/perf.mjs`, `npm run perf`, `--only startup,typing,scroll,outline,memory,session`, `--no-write`): runs the exe, appends date, machine (CPU, threads, RAM, Windows build, no host name) and numbers to `tests/perf/results.md`, exits 1 if a target is missed. `big.md` is generated by `tools/make-big.mjs` if missing.

**Performance (this VM, `tests/perf/results.md` has the run)**

| Measure | Target | Result |
|---|---|---|
| Warm startup, no document | <= 0.5 s | ~0.40 s |
| Warm startup, `showcase.md` | <= 1 s (aim 0.6) | ~0.50 s |
| Open `big.md` (2 MB), first paint | <= 3 s | 1.25 s (3.34 s before the fix) |
| Typing in `big.md`, Source / Split, p90 | < 50 ms | 16 ms / 16 ms (event-timing resolution; max 24 ms) |
| Scrolling `big.md`, Rendered, wheel speed (200 px/frame) | median <= 20 ms | 19.2 ms (24.8 ms before the fix; p90 ~75 ms, see S10-01) |
| Outline click to heading visible | <= 200 ms | 6 ms |
| Memory, 10 tabs incl. `big.md` | report only | ~0.8 GB (all WebView2 processes + app; ~0.4 GB with one small document) |
| Session restore, 8 small tabs / big.md + 8 / 5 x big.md | report only | all tabs in after 0.3 s / 2.0 s / 1.5 s; the window is shown after 0.5 s / 1.4 s / 1.5 s (when the *active* tab is ready) |

- **What the profile showed** (opening `big.md`): 1.8 s in the browser's own layout (`focus()` forces it), 0.7 s rendering the blocks, the rest startup. Layout cost is spread over all 27,000 blocks (no block type dominates). `content-visibility: auto` makes opening fast but scrolling 5x slower (100 ms per frame: the spike already found this), so it is **not** used. Instead a big document gets (a) `will-change: transform` on `.rendered-doc[data-large]`: its own compositor layer, scrolling no longer repaints blocks each frame (median frame 25 to 14-20 ms), and (b) **slice-wise insertion**: the first `ATTACH_LEAD` (250) blocks go into the page at once, the rest follows in slices of `ATTACH_SLICE` (400) from `setTimeout(0)`, so the first screen is painted long before all layout is done and the main thread stays free in between. Anything that needs the whole page calls `flushTail()` first: every `renderNow`, `elementById` (heading ids are numbered over the whole document), `elementAt` for a position that is not in the page yet (jump, outline, scroll sync). `topSourcePos` looks only at blocks that are in the page. `applyFolds` and `assignHeadingIds` run again when the last slice is in. Unit tests: `src/render/large.test.ts`; e2e 9.
- **S09-02 (lazy session tabs): not needed.** Background tabs are only read and parsed, not rendered, so they add 0.1 to 0.6 s to the time *until all are in*, not to the time the window is shown (5 x `big.md` shows the window as late as one `big.md`: 3.5 s before the slicing fix, now ~1.5 s). No placeholder tabs were built.
- The CPU of this VM is slow and its WebView2 uses software rendering: scroll numbers (esp. p90) are probably better on real hardware; they are the reason for S10-01.

**Error-handling review (§3.4): every failure path**

| Where | Failure | Handling |
|---|---|---|
| `host.readFile` (open, reload, session restore) | missing, locked, no permission | open: log + hint "Cannot open X: reason"; session restore: log only; reload on event: log, the next event or resume tries again; a vanished file becomes the deleted banner |
| `host.writeFile` (save) | no permission, folder gone, disk full | log + hint "Cannot save X: reason", tab stays dirty (existing) |
| `host.pickFiles` / `pickSavePath` | dialog fails | **new:** log + hint "Cannot show the Open/Save dialog" (was an unhandled rejection that only the global handler logged) |
| `host.stat` | any | treated as "file not there" everywhere (`.catch(() => null)`), incl. link following (**new** catch in `follow`) |
| `host.watchFile` / `unwatchFile` / `watchRearm` | folder gone, too many watches | log (warn) only; resume and the next save re-arm |
| `host.initialFiles` | IPC fails | **new:** log, start with no files (was: "startup failed" and an empty window) |
| `host.openPath` for settings file, log folder, styles folder (commands, panel buttons) | no handler, missing | **new:** log + hint "Cannot open the X" (panel buttons: log) |
| `host.settingsRead/Write`, `stateRead/Write`, drafts | corrupt, locked | log, defaults / next save retries (existing; unchanged) |
| `host.clipboardText`, `defaultAppStatus`, `isDebugBuild` | any | hint / log / false (existing) |
| `host.styleRead` / `stylesList` / `stylesDir` | missing, unreadable | log; a missing active style falls back to GitHub with a hint (existing) |
| images | network, 404, blocked | placeholder with alt text, log at `info`, retried on `online` and on resume |
| Rust commands | all return `Result<_, String>` or `Option`; no `unwrap`/`expect` outside tests; the panic hook logs | nothing is shown |
| Uncaught errors / unhandled rejections in the page | | `installLogging` logs them, no dialog (existing) |
| A command that throws | | `commands.run` logs it (existing) |

**Deviations from the step text**
- No Rust-side power-broadcast listener (`WM_POWERBROADCAST`): the timer-gap check alone is used (the step makes the listener optional; see S10-03).
- The perf suite is `tests/perf/perf.mjs` (Node, CDP) and also starts the exe itself for the startup numbers instead of calling `tools/measure-startup.ps1` (same method: throw-away profile, the app's own `ready ProcessMs=` log line; first run per profile is not counted). The PowerShell tool stays.
- Scrolling target is judged at wheel speed (200 px per frame, the spike's `S8` method); 2000 px per frame (dragging the scroll bar) is reported only: median ~72 ms on this VM.
- e2e 9 of the step ("`npm run perf` meets the targets") is `npm run perf` itself, not part of the node:test run (it takes ~6 min and needs a quiet machine).
- e2e 7 (online): CDP's offline/online emulation does not refetch an image that Chromium has cached, so the test starts with a refused connection (a local server that is not listening), starts the server, toggles the emulation and waits for the image; if the emulation does not fire a native `online` event in this build, the test sends one itself and says so only through `window.__onlineSeen`.
- e2e 8: the killed renderer shows B's *changed on disk* banner as the existing *stale draft* banner (the draft is older than the file), see S10-04.
- New in `Doc`: `missing`, `edited` (`isDirty` is now `missing || edited`); `Workspace.touch()`, `applyDisk`, `adoptDisk`; `BannerState.actions`.

**Gotchas for later steps**
- **Python on Windows writes CRLF.** Editing source files with a Python `open(p, "w")` script turned them into CRLF and broke `handler_lists_match` (it matches `\n` in `include_str!("main.rs")`). Use the editor tools, or `newline="\n"`; check with `git ls-files --eol`. (Git normalises on commit, the cargo test does not.)
- A new `Host` method needs both `tauri.ts` and `browser.ts`; a new Rust command goes in both handler lists.
- Big documents are only partly in the page for the first ~1.5 s: code that walks `rendered.doc.children` or `querySelectorAll` directly sees a prefix. Go through `elementAt`, `elementById`, `renderNow` (they flush) or call a flush first. **S11's Find in the Rendered view must do this** (add a public `ensureComplete()` that calls `flushTail()` if it needs it).
- `will-change: transform` on `.rendered-doc[data-large]` makes the document a containing block for `position: fixed` descendants; nothing in the rendered view uses fixed positioning.
- Watching: `ExternalChanges.syncWatches` runs on every workspace change and only touches the host for added/removed paths. `host.onFileEvent` has several listeners (tabs, settings, custom style); each filters by path.
- A second launch right after a renderer kill can lose its open event (S01-7 race, see below).

**Flake report (S04, S01)**: the S04 Split mode-switch and scroll-sync tests passed in the full run and in the S10 perf/dev runs. **S01 test 7** ("second launch hands its file to the first instance") failed once in the full run: test 6 kills the renderer, the shell reloads the page, and the second launch's `open` event arrives while the new page has not registered its listener yet (the log shows the event emitted 120 ms after the renderer failure). It passes in a whole-file run (the test depends on test 6's app, so running it alone is meaningless). This is a race in the shell (events emitted to a page that is reloading are lost), not in S10; see S10-05.

**Environment**: in the full run S09-13b failed on `Set-Clipboard` ("Requested Clipboard operation did not succeed", also S09-10b once, which passed on re-run). S09-3 (rebinding Bold, real keyboard) failed once in the full run and passed on re-run.

**Clipboard fix in the e2e harness (coordinator, 2026-12-14):** the `Set-Clipboard` failures came from the TightVNC server (`tvnserver`) on the VM, which opens the clipboard briefly after every change to read it, whatever the viewer's clipboard setting is (a probe saw 12 of 40 writes fail, each time with `tvnserver` holding the clipboard). `tests/e2e/lib/app.mjs` now has one `setClipboard(text)` next to `clipboard()`; both run their PowerShell clipboard call in a retry loop (20 tries, 100 ms apart) and, if every try fails, exit with an error that names the process holding the clipboard (`GetOpenClipboardWindow`), so a hold by MdTiger itself would still show. The S05 and S09 suites use it instead of their own one-shot `Set-Clipboard` helpers. The text goes through an environment variable, so quotes and `$` need no escaping. Result: S05 + S09 36/36 with the VNC viewer connected.

**Manual checks for the owner** (things the tests cannot see; the real exe, not test mode)
- Real hibernate or sleep and resume with a file changed meanwhile (on another machine via a network share if possible): the tab reloads or the banner shows, no dialog; the log has "resume detected".
- Unplug the network with a document full of remote images, plug it back in: the images appear, no dialogs (also: is a native `online` event what triggers it? the log line is "network is back: retrying failed images").
- Edit an open file in your own editor (VS Code, Notepad, Zettlr): save in place and (if the editor can) by temp file + rename; delete it in Explorer; rename it in Explorer; restore it from the Recycle Bin. Rename away is shown as *Deleted on disk*.
- A file on a network share or a synced folder (OneDrive): changes are noticed (watchers on network drives can be unreliable; resume re-checks).
- Cold start after a reboot <= 2 s (NFR-01), with the exe on the disk it will be installed on.
- Open the 2 MB document in Rendered: the first screen appears at once; scroll right away and with the scroll bar; the scroll bar thumb shrinks for the first second (the rest of the document is still being added), then stays. Click outline entries during the first second after opening.
- Scrolling feels smooth on real hardware (this VM draws in software): S10-01.
- Open 10 real files, restart: no slowdown at start.
- The tab dot and the two banners in light and dark theme (the colours are the `--danger` token).
- With a changed-on-disk banner open, edit the text, save (Ctrl+S): the file is overwritten and the banner goes.

**Verified by the user (2026-12-17):** manual checks passed; real hibernate and resume with a file changed meanwhile on an SMB share reloads it. Files on a Remote Desktop redirected drive (`\\tsclient`) are never reloaded (S10-08, accepted). Find in the Rendered view only moves the outline: expected, it is S11 §3.1.

## 7. Open issues

| ID | Issue | Proposal |
|---|---|---|
| S10-01 | Scrolling a 2 MB document in Rendered: median frame 19.2 ms at wheel speed (target <= 20), but p90 ~75 ms and ~72 ms median when the scroll position jumps 2000 px per frame. This VM has no GPU. | **Decided (2026-12-17):** accept. If it feels bad on real hardware, the next step is real virtualisation of the rendered blocks (only the blocks near the viewport in the DOM), a bigger change that touches scroll sync and the outline. |
| S10-02 | Big documents (>= 1500 blocks) are put into the page in slices; for the first ~1.5 s the scroll bar is too short and a jump past the loaded part completes the loading synchronously (up to ~1.7 s on this VM, only if the user acts in that window). | **Decided (2026-12-17):** accept (the alternative misses NFR-02's 3 s). S11's Find in Rendered must flush first (see gotchas). |
| S10-03 | No Rust power-broadcast listener for resume; the timer-gap check (gap > 5 s) is the only trigger. Windows may throttle a hidden page's timer to once a minute, which can report a resume without a sleep (harmless: one extra re-check). | **Decided (2026-12-17):** leave as is; add the listener only if a missed resume shows up in practice. |
| S10-04 | After a killed renderer the *Changed on disk* banner is not restored as such: the tab comes back with the existing *An older unsaved draft exists* banner (the draft is older than the file; *Use draft* applies it). If both an older-draft banner and an outside change apply, the changed banner replaces the draft banner (its *Use draft* button is gone, the draft file stays). | **Decided (2026-12-17):** accept: nothing is lost and the user can still choose. |
| S10-05 | A `host-event` (second launch, drop) that the shell emits while the page is reloading after a renderer failure is lost (S01 test 7 flaked once). | **Decided (2026-12-17):** fix in S12: the shell queues events until the page reports ready (a few lines in `main.rs`). |
| S10-06 | Bundle budget 940,000 bytes for the startup JavaScript (current 821,569, +15 %). | **Decided (2026-12-17):** 15 % headroom is right; raising it is a one-line change in `tools/check-bundle.mjs` with a reason. |
| S10-07 | Memory: ~0.8 GB for 10 tabs including `big.md` (all WebView2 processes and the app); ~0.4 GB with one small document. Report only. | **Decided (2026-12-17):** fine for now; if it matters, the rendered DOM of tabs that are not shown could be dropped and rebuilt on activation. |
| S10-08 | Files on a Remote Desktop redirected drive (`\\tsclient\...`) are not reloaded when changed on the client machine: the folder watcher gets no events there, and after a resume the drive is often not reconnected yet when the files are re-checked (the log shows "cannot re-arm"). SMB shares work, including after hibernate. | **Decided (2026-12-17):** accept; no polling fallback for such drives. |
