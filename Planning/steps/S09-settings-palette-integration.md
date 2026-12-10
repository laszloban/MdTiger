# S09 – Settings, command palette, window and default app

| | |
|---|---|
| **Depends on** | S08 |
| **Requirements** | FR-APP-01, FR-APP-02 (UI), FR-APP-03, FR-APP-04, FR-APP-05 (the prompt; registration is S12), FR-FILE-07, FR-CODE-09 (added 2026-12-01), FR-APP-07 (added 2026-12-01) |
| **Spike reference** | `spike/frontend/src/main.ts` section *default app* (`checkDefaultApp`); `spike/tauri/src-tauri/src/main.rs` `default_app_status`, `open_default_apps_settings` |

## 1. Goal

Make MdTiger feel like a finished app: every command findable in a palette,
settings editable in a panel, shortcuts customisable, window and layout
remembered, recent files, an About box, and the polite "make MdTiger your
default Markdown app?" question.

## 2. Scope

**In:** command palette, settings panel, shortcut customisation, window
state, recent files, reopen-last-session option, default-app check and
prompt, About.

**Out:** installer-side file association (S12).

## 3. Design and tasks

### 3.1 Command palette (FR-APP-01) (`src/ui/palette.ts`)

- **Ctrl+Shift+P** (and F1) opens a centred overlay: input + list of all
  enabled commands with their current shortcuts. Fuzzy match on label
  (and id), recent commands first when the input is empty. Up/Down,
  Enter runs, Escape closes and returns focus.
- Disabled commands (e.g. formatting in Rendered mode) are listed greyed
  with the reason, not hidden.

### 3.2 Settings panel (FR-APP-02) (`src/ui/settingsPanel.ts`)

- Opened by **Ctrl+,** and from the app menu. An in-app overlay panel
  (not a tab, not a separate window), grouped: *Appearance* (theme, style,
  fonts, size, content width, width mode, zoom), *Editor* (default mode, line numbers,
  code wrap), *Files* (reopen last session, recent files count),
  *Keyboard shortcuts* (§3.3), *System* (default-app check, open settings
  file, open styles folder, open log folder).
- Every control writes through `settings.set` and applies live.
- *Open settings file* opens `settings.json` with the OS default editor
  (opener). When the file changes on disk, settings reload live (watch it).
- Invalid values in the file fall back to defaults per key and log a
  warning; the file isn't rewritten until the user changes something.

### 3.3 Shortcut customisation (FR-APP-03)

- In the panel: a searchable table of commands with their shortcut; click a
  shortcut cell, press the new combination, Enter to keep, Escape to
  cancel, a reset button per row and *Reset all*.
- Conflicts are shown inline ("Already used by Bold") and must be resolved
  before saving (replace or cancel).
- Stored in settings as overrides only: `{"keys": {"format.bold": "Mod-b"}}`;
  `null` unbinds.
- Recording follows the keyboard-layout rule (physical key codes, no
  Ctrl+Alt: refuse it with a hint).

### 3.4 Window and layout state (FR-APP-04)

- Rust saves window position, size and maximised state on move/resize
  (debounced) and on close, and restores them at startup **before showing
  the window**. If the saved position is off every current monitor, center
  on the primary monitor. Use `tauri-plugin-window-state` if it fits these
  rules, otherwise ~50 lines of own code.
- Sidebar visibility/width (S06), split ratio (S04) and last used mode
  (new tabs open in the last used mode when `defaultMode` is `"last"`) are
  already settings; make sure they survive restarts.
- A new empty document (Ctrl+N) never opens in Rendered: with `defaultMode`
  `rendered` it opens in Split (`modeForNewDoc`, added 2026-12-01 at the
  user's request); Source and Split are kept. Keep this when adding `"last"`.

### 3.5 Recent files and last session (FR-FILE-07)

- The app menu gets *Open recent* with the last 10 files (setting
  `recent.max`), most recent first, with *Clear list*. Missing files are
  shown greyed and removed when clicked (status hint).
- Setting `session.reopen` (default **true**): on app start without file
  arguments, reopen the tabs of the last session (paths, order, active
  tab, modes). Files that no longer exist are skipped silently (logged).
  With file arguments, open only those.
- Keep startup within budget: open the active tab first, the others lazily
  when first activated.

### 3.6 Default Markdown app (FR-APP-05)

- 3 s after startup (never delaying the first paint), check
  `default_app_status` for `.md` (and `.markdown`). If MdTiger isn't the
  default and `defaultApp.ask` is true, show a **non-blocking banner**:
  "MdTiger isn't your default app for Markdown files." with *Make default…*,
  *Not now*, *Don't ask again*.
- *Make default…* opens Windows' Default apps page for MdTiger
  (`ms-settings:defaultapps?registeredAppUser=MdTiger` if supported, else
  the general page) and shows a hint on what to pick.
- *Not now* hides it until the next start; *Don't ask again* sets
  `defaultApp.ask = false` (re-enable in Settings → System).
- Detection must recognise MdTiger's ProgId as registered by the S12
  installer (`MdTiger.md` or whatever S12 defines: keep the ProgId in one
  constant in Rust and reference it in S12).

### 3.7 Code block language hints (FR-CODE-09) (`src/editor/fenceLanguages.ts`)

- In Source and Split, with the cursor in the info string of an opening
  fence (```` ``` ```` or `~~~`, after the fence characters), offer a
  CodeMirror autocompletion list (`@codemirror/autocomplete`) of the
  languages in `@codemirror/language-data`, plus the extra aliases S05
  added for highlighting. Each entry shows the canonical tag and its
  aliases (e.g. `csharp` — *C#, also cs, c#*). Filter by prefix and fuzzy
  match; Enter or Tab accepts, Escape closes. Opening by typing; Ctrl+Space
  reopens it.
- One shared function resolves a tag to a language (the one S05's
  highlighter uses), so the list and the highlighting never disagree.
- An unrecognised tag in an opening fence gets a subtle dotted underline
  (a CodeMirror decoration) with the tooltip "Unknown language: no
  highlighting". `mermaid` counts as known.
- The Code block command (S07, Ctrl+Shift+K) leaves the cursor in the info
  string, so the list opens there right away.
- Must not slow typing in big documents: only look at the line under the
  cursor and the visible fences.

### 3.8 Context menu (FR-APP-07) (`src/ui/contextMenu.ts`)

WebView2's built-in menu offers *Reload* (which would throw away the
front-end state and unsaved edits), *Open link in new window* (does
nothing in Tauri), *Save as*, *Print* and *Inspect*. Replace it everywhere.

- `contextmenu` is prevented app-wide (capture phase), in every build,
  including dialogs and the toolbar. In debug builds Shift+right-click
  still shows the built-in menu for *Inspect*.
- An own menu at the pointer (or at the cursor for the Menu key and
  Shift+F10), built from registered commands so labels, shortcuts and the
  disabled state match the palette. Up/Down, Enter, Escape; closes on
  click outside, scroll, window blur.
- Entries by spot, only the matching groups shown, separated:
  - **Link** (rendered, or a link in the editor): *Open link* (same as
    clicking it, FR-LINK-02), *Copy link address* (the target as written,
    or the resolved absolute path for local files).
  - **Editor** (Source / Split): *Cut*, *Copy*, *Paste*, *Select all*;
    inside a table also *Standardize table* (S07).
  - **Rendered text:** *Copy* (only with a selection), *Select all*
    (selects the document, not the app chrome).
  - **Code block** (rendered): *Copy code* (same plain-text copy as the
    hover button).
  - **Image** (rendered): *Copy image address*, *Open image* (local:
    default app; remote: browser).
- Right-clicking inside an existing selection keeps it; outside, the
  editor moves the cursor there first (like VS Code).
- Paste uses the same path as Ctrl+V (S05 plain-text rules).
- No Unicode glyphs; Lucide icons optional.

### 3.9 About

App menu → *About MdTiger*: icon, version, licence, link to the GitHub
repo (opens in the browser), WebView2 version, log folder link.

## 4. Tests

### 4.1 Unit

- Fuzzy matcher ranking.
- Shortcut overrides: merge with defaults, unbinding, conflict detection,
  Ctrl+Alt refused.
- Recent list: dedupe (case-insensitive paths), max length, order.
- Fence languages: `c#`, `csharp`, `cs` resolve to C#; every FR-CODE-01
  language is in the completion list; completion only inside an opening
  fence's info string; unknown tags flagged, `mermaid` not flagged.
- Window position sanity: off-screen rectangles are corrected.
- Context menu: the entries for each spot (link, editor, editor table,
  rendered text with and without selection, code block, image).

### 4.2 End to end (`tests/e2e/s09-settings.test.mjs`)

1. Ctrl+Shift+P → palette lists commands with shortcuts; type `bold` →
   *Bold* first; Enter runs it (in Source mode).
2. Ctrl+, → panel; change theme and font size → applied live and present in
   `settings.json`.
3. Rebind *Bold* to Ctrl+Shift+B → the new combination works, Ctrl+B no
   longer does; conflict with an existing shortcut is reported; reset
   restores Ctrl+B.
4. Edit `settings.json` on disk (theme dark) → app switches without restart.
5. Recent files: open three files, restart with no arguments and
   `session.reopen=false` → *Open recent* lists them in order.
6. Session reopen: with `session.reopen=true`, restart with no arguments →
   same tabs, order, active tab and modes.
7. Window state: move/resize via Tauri API in test mode, restart → same
   bounds.
8. Default-app banner appears when the test profile says it isn't default
   (in test mode `default_app_status` can be forced via
   `MDTIGER_TEST_DEFAULT_APP=0|1`); *Don't ask again* persists across a
   restart.
9. Fence language hints: type ```` ``` ```` + `cs` in Source → the list
   shows C#; Enter inserts the tag; the block highlights in Split. An
   unknown tag shows the underline.
10. Context menu: right-click a link in Rendered → own menu (no built-in
    one: `contextmenu` was default-prevented); *Open link* records the URL
    (test-mode opener); *Copy link address* puts it on the clipboard.
    Right-click in Source inside a table → *Standardize table* works.
    Escape closes it and focus returns.
11. Earlier suites still pass.

### 4.3 Manual

- *Make default…* opens the Windows Default apps page (open from the spike's
  manual list).
- Window restore on a two-monitor setup, then with the second monitor
  unplugged.

## 5. Done when

All tests pass with `npm run check`, manual checks done, open issues listed.

## 6. Implementation notes

**Result:** `npm run check` passes: typecheck, 379 Vitest tests (298 earlier + 81 new), 39 `cargo test` tests (25 earlier + 14 new), release build, 109 end-to-end tests (91 earlier + 18 in `tests/e2e/s09-settings.test.mjs`), all green in one full run. The first S09 run found the clipboard permission hang and four test slips, fixed. The manual checks (§4.3 and the list at the end of these notes) are left to the user.

**What was built**
- **Command palette** (`src/ui/palette.ts`): Ctrl+Shift+P and F1 (F1 moved here from *About*). Fuzzy match on label and id (`src/core/fuzzy.ts`, shared with the
  language list); empty input shows the commands used from the palette last (kept in `state.json`), then the rest by label. Commands that are unavailable are listed
  greyed with a reason (`Command.whyDisabled`, set in `main.ts`; formatting uses `formattingBlocker` and `codeBlocker`); Enter on one does nothing. Availability is read
  *before* the overlay holds the commands still. Ids: `#palette #palette-input #palette-list .palette-item[data-command]`.
- **Overlays count as dialogs**: `holdOverlay()` (dialog.ts) raises the same counter as `showDialog`, so `isDialogOpen()` is true and every `idle` command stands still
  behind the palette, the settings panel and About. The commands `palette.open`, `settings.open` and the `edit.*` commands have no `enabled` check on purpose
  (Ctrl+, and Ctrl+Shift+P must also close their overlay; Cut/Copy/Paste/Select all serve text fields inside overlays).
- **Settings panel** (`src/ui/settingsPanel.ts`, Ctrl+, and the app menu): sections Appearance (theme, style, body and mono font, font size, content width, width mode,
  zoom), Editor (default mode incl. *The mode used last*, line numbers, code wrap), Files (reopen session, recent count, clear list), Keyboard shortcuts, System
  (ask about default app, Make default…, open settings file / styles folder / log folder). Every control writes through `settings.set` and follows later changes of its
  key (an edit of the file). Width mode and zoom go through `main.ts`'s `setWidthMode` / `setZoom` so the reading position is kept. Line numbers are now live
  (`setLineNumbers`, a CodeMirror compartment in `createEditor.ts`). Ids: `#settings #settings-nav-<section> #set-<name>`.
- **Settings keys added:** `session.reopen` (true), `recent.max` (10, 1 to 50), `defaultApp.ask` (true), `keys` (`{}`), `defaultMode` now also accepts `"last"`.
  `SettingsStore.reload(stored)` takes over an edited file: only keys whose value changed notify their listeners, nothing is written, a bad value falls back for that
  key (logged). `savePending` tells the poller to wait while a change of ours is about to be written.
- **Live reload of settings.json** (`main.ts`): polled once a second via the new `host.settingsMtime()` (like the custom styles, S08-05) and read with
  `settingsRead({reload: true})`, which in Rust does **not** move an unusable file to `settings.json.bad` (a half-typed line must not make the file vanish). The first
  read at startup still does.
- **Shortcut customisation** (`src/core/keys.ts`, `CommandRegistry.setOverrides`): overrides live in the `keys` setting (a string replaces all of a command's
  shortcuts, `null` unbinds, only changes are stored). `recordShortcut(event)` turns a keydown into the registry's syntax: Mod, Alt, Shift order; letters by the typed
  character; digits by `code` (`Digit`/`Numpad`), **except a digit key whose `code` is not that digit**, which is recorded as `@<digit>` (the Hungarian 0 key,
  code Backquote); punctuation by `code`; the keys ` [ ] \ and Ctrl+Alt are refused with a hint; a printable key needs Ctrl or Alt (F-keys do not); the Windows key is refused.
  Conflicts (`findConflict`) name the other command; a reserved list (Ctrl+C/X/V/A/Z/Y, Ctrl+Shift+Z, the zoom keys) cannot be taken. The editor in the panel:
  click the cell, press the combination, Enter keeps it (not while a conflict is shown: *Replace* or *Cancel*), Escape cancels (the first Escape only cancels the
  recording), a reset button per changed row, a remove button, *Reset all*. Menus read `registry.shortcutOf`, so tooltips and menus follow (`onShortcutsChange`).
- **Window state** (`src-tauri/src/window.rs`, ~100 lines, no plugin): `window.json` next to `settings.json` holds the normal (not maximised) outer position,
  inner size and the maximised flag in physical pixels. Saved 0.5 s after the last move or resize and on close request; restored right after the window is built,
  before it is shown. `place()` centres on the primary monitor when less than 120 x 30 px of the title bar lies on any monitor, and cuts the size to the primary
  monitor in that case; sizes below 640 x 400 are raised. Test hooks (test mode only): `test_set_window`, `test_get_window`.
- **State file** (`state.json`, `src-tauri/src/state.rs`, `src/core/state.ts`): the recent files, the last session, the last used mode and the palette history.
  Kept apart from `settings.json` so that stays what the user wrote.
- **Recent files and session** (`workspace.ts`): `recentFile` hook on every non-quiet open and on every save under a new name; `persistSession` hook next to the
  sessionStorage one (only tabs with a file; untitled documents stay in the drafts). `restorePersisted(session)` opens the active tab first, then the others in the
  background (`ws.restored` resolves when all are in), then restores the tab order with `reorder`; a file that is gone is skipped with a log line and no hint (`quiet`
  opens now also skip the hint). The half-built session is not stored while restoring. File arguments win over the stored session. The app menu has an *Open recent*
  section (file name, folder at the right, tooltip with the path; *Clear list*); missing files (found with `stat` when the menu opens) are greyed and struck through,
  and clicking one removes it with a status hint.
- **Default app** (`src/ui/defaultAppBanner.ts`, `src-tauri/src/system.rs`): 3 s after startup; reads `HKCU\...\FileExts\.md\UserChoice\ProgId` (and `.markdown`) with
  `reg query` (no crate, no console window). `PROG_ID = "MdTiger.md"` is the one constant for S12; any ProgId that contains `mdtiger` counts too. `MDTIGER_TEST_DEFAULT_APP=0|1`
  forces the answer in test mode. *Make default…* spawns `explorer ms-settings:defaultapps?registeredAppUser=MdTiger`, falling back to the general page, and shows a
  toast saying what to pick. The banner is `#app-banner`, above the document banner; *Not now* hides it until the next start.
- **Code block language hints** (`src/editor/fenceLanguages.ts`): the one `languageFor` (moved here from `render/code.ts`, which re-exports it) resolves tags for the
  highlighter, the list and the marker. The list is every language of `@codemirror/language-data` plus Mermaid; the tag offered is the lower-cased name if it is a plain word
  (`python`), else the first alias (`csharp`, `cpp`); the detail shows the name and the other spellings (`C#, also cs, c#`: aliases, file extensions and S05's extra aliases).
  Matching is fuzzy over tag, name and spellings; accepting inserts the canonical tag over the typed word. It opens only in the info string of an *opening* fence (checked
  with the syntax tree: the first `CodeMark` of the `FencedCode` is on this line), also in a list item or quote. Tab accepts as well as Enter; Ctrl+Space reopens; the Code
  block command calls `showFenceLanguages`. Unknown tags get `.cm-unknown-lang` (dotted underline, tooltip *Unknown language: no highlighting*) for the visible fences only.
  CodeMirror's icons are off (they are Unicode glyphs); the list is styled with the tokens.
- **Context menu** (`src/ui/contextMenu.ts`): `contextmenu` is cancelled in the capture phase everywhere, in every build; Shift+right-click passes only when the shell says it is
  a debug build (`is_debug_build`). `contextEntries(spot)` is the pure table of entries (unit-tested per spot). Menu key and Shift+F10 open it at the caret. The menu never takes
  focus (mousedown cancelled; arrow keys, Enter, Escape through a capture handler), so the editor keeps its selection; Escape gives the focus back. Right-click outside the editor's
  selection moves the cursor there first. Entries that are commands: `edit.cut|copy|paste|selectAll` (new commands, they also appear in the palette) and `table.standardize`;
  link, image and code-block entries are actions on the clicked element (they need a target, so they are not palette commands). Text fields get Cut/Copy/Paste/Select all too.
  Rendered *Select all* (and Ctrl+A in the rendered view) selects the document only (`selectRenderedDocument`).
- **Paste reads the clipboard in Rust** (`clipboard_text`, the `clipboard-win` crate): WebView2 asks the user for permission before a page may call
  `navigator.clipboard.readText()`, and the call hangs until answered (found by the first e2e run). Instant, plain text only.
- **About** (`src/ui/about.ts`): icon, version, licence, GitHub repository link, WebView2 version (from the user agent), log folder link.

**Deviations from the step text**
- *Open recent* is a section of the app menu, not a flyout submenu (the menu component has sections, no nesting).
- The step says the other tabs open "lazily when first activated": they are read in the background right after the active tab instead (a lazy tab would need a
  placeholder doc; see S09-02).
- Link, image and code-block context entries are not registered commands (see above); the step says every entry is a command.
- `F1` no longer shows the version in the status bar (the palette has it); *About* has no shortcut.
- The recent list, session and last mode are in `state.json`, not in `settings.json` (the step names only the setting `recent.max`).

**Gotchas for later steps**
- Settings changed on disk are reloaded by polling; `settings.reload` never writes. A later step that adds a setting just adds it to `Settings`, `DEFAULTS` and (if it has
  a range) `valid()`.
- `settingsRead()` still moves an unusable file to `.bad` (startup); only `settingsRead({reload: true})` leaves it.
- New commands appear in the palette automatically. Give a command with a non-obvious unavailability a `whyDisabled`; `main.ts` adds a generic one to every command that has none.
- Shortcut tests: `shortcuts.test.ts` still reads `shortcut: "..."` from `main.ts`, now including `palette.open` (Ctrl+Shift+P, F1) and `settings.open` (Ctrl+,). Overrides
  are applied by the registry only; CodeMirror's own keymap (Ctrl+Z, Ctrl+C, ...) cannot be rebound (the recorder refuses those keys).
- Overlays: use `holdOverlay()` from dialog.ts so commands stand still. A new overlay must release it on every way out.
- In e2e, `waitFor` must return a primitive: `!!window.__mdtiger.workspace.active`, not the object (CDP "Object reference chain is too long").
- Do not call `navigator.clipboard.readText()`: use `host.clipboardText()`.
- `window.json` and `state.json` sit in the profile folder in tests (`MDTIGER_PROFILE_DIR`); `tests/e2e/s09-settings.test.mjs` shows how to restart on the same profile.
- Heredocs with apostrophes or backslashes in shell commands break again: use the editor tools for files.
- Text that names a shortcut (tooltips, hints) must not be static: use `shortcutTitle(el, base, command)` or `data-kbd-command` from `src/ui/shortcutTitles.ts`.
- **Settings win over styles** (2026-12-02): `appearance.ts` appends `<style id="user-overrides">`, always last in `<head>`, with `!important` rules for what the user set
  (fonts, size, zoom, content width, full width). A default value or an empty font means "the style's own". A font set on a single element inside a style stays the style's.
  Documented in `docs/custom-styles.md`; `docs/examples/default-template.css` and its copy in `%APPDATA%\MdTiger\styles` were updated.
- A context menu closes on scroll only when the scroller it was opened in scrolls (Split's sync scroll of the other pane used to close it).

**Verification fixes (2026-12-02):** menu Paste via `clipboard-win` (`system.rs`); *Make default…* runs `cmd /c start "" "ms-settings:defaultapps?registeredAppUser=MdTiger"`
(opens the Settings app; `explorer.exe <uri>` opened an Explorer window); new e2e tests 13 (menu Paste in Source, Split, palette and shortcut filter), 14 (menu stays open in
Split), 15 (every Appearance control, with `github` and with `default-template`), 16 (tooltips follow a rebinding). FR-EDIT-12 (paste rich text as Markdown) added as C / phase 2.

**Second verification round (2026-12-10)**
- Menu Paste failed in the real app because `system::clipboard_text` was only in the *test-mode* `invoke_handler` list in `main.rs` ("Command clipboard_text not found",
  now logged by `paste()`); every e2e test runs in test mode and passed. Fixed; the cargo test `handler_lists_match` keeps the two lists equal, and e2e 13b runs
  the shell with test mode off and clicks the menu item with the real mouse (Source, Split, a text field). **Gotcha:** a new shell command goes into BOTH lists.
- The text cursor follows the theme: token `--caret` (light `#1f2328`, dark `#f4f6f8`, in `tools/contrast.mjs`), applied to `.cm-cursor`, `.cm-dropCursor` and `caret-color`
  of every input and textarea; e2e 17.

**Dependencies added:** `@codemirror/autocomplete` (already installed as a dependency of `lang-markdown`; now direct). Crate `clipboard-win` 5 (Windows only). Lucide icons used: `X`, `RotateCcw`.

**Manual checks for the user (§4.3 and more)**
- *Make default…* (banner, and Settings → System) opens the Windows Default apps page; check whether `registeredAppUser=MdTiger` is accepted (before S12 registers MdTiger it falls back to the general page).
- Window restore on two monitors, then with the second monitor unplugged; maximised state; restart after dragging the window half off screen.
- Right-click everywhere (toolbar, tabs, outline, status bar, a dialog, a link, an image, a code block, the source editor, the find field): no Windows menu (*Reload*) ever appears.
- Menu key and Shift+F10 on the Hungarian keyboard; Paste from the context menu with text copied from Word and from a browser.
- Shortcut editor on the Hungarian layout: record Alt+0 (the key left of 1), Ctrl+Shift+8, Ctrl+, ; Ctrl+AltGr combinations are refused; a rebinding survives a restart.
- Type a fence in a real document: the list opens, Enter and Tab accept, Escape closes; typing speed in a big document stays normal.
- Edit `settings.json` in your editor and save: the app follows within a second; leave it half-typed: nothing breaks.
- Open 5 to 10 real files, close the app, start it without arguments: tabs come back, active tab first; delete one file first.
- On a machine where MdTiger is not the default app: the banner appears 3 s after start.

**Verified by the user (2026-12-10):** manual checks 1–9 passed; menu Paste (from Word and a browser) and the dark-theme caret confirmed on the rebuilt exe.

## 7. Open issues

| ID | Issue | Proposal |
|---|---|---|
| S09-01 | `session.reopen` default. | **Decided:** true. |
| S09-02 | Reopened tabs are all read at start (active first, the rest in the background), not lazily when first activated. With many or very large files this costs memory and time after the first paint. | **Decided (2026-12-02):** accept for now; S10's performance step measures it and can add placeholder tabs if it matters. |
| S09-03 | *Open recent* is a section of the app menu, not a flyout. | **Decided (2026-12-02):** accept; a nested menu can replace it if the 10 entries make the menu too long. |
| S09-04 | Tooltips of the mode switch showed the default Ctrl+1/2/3 even after a rebinding. | **Fixed (2026-12-02):** every tooltip or hint that names a shortcut reads it from the registry (`src/ui/shortcutTitles.ts`) and follows a rebinding. |
| S09-05 | Paste in the context menu read the clipboard through PowerShell and was broken. | **Fixed (2026-12-02):** direct read with the `clipboard-win` crate, plain text, instant, one undo step. |
| S09-06 | The window position is saved in physical pixels: moving the profile to a monitor with another scale factor restores the same pixel size. | **Decided (2026-12-02):** accept; rare. |
| S09-07 | The default-app check parses `reg query` output and treats any ProgId containing `mdtiger` as MdTiger's. S12 must register `MdTiger.md` (`system::PROG_ID`) for `.md` and `.markdown`. | **Decided (2026-12-02):** S12 uses the constant; adjust the check if S12 chooses another ProgId. |
| S09-08 | Rebinding applies to registry commands only; keys CodeMirror owns (Ctrl+Z, Ctrl+F, ...) and the zoom keys cannot be rebound. | **Decided (2026-12-02):** accept (the recorder reports them as reserved). |
