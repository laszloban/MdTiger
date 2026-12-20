# S17 – Editing extras: table structure, search all tabs, autosave, spelling

| | |
|---|---|
| **Depends on** | S12 (v1.0); builds on the S07 table tools and the S03/S11 find bar |
| **Requirements** | FR-TABLE-04 (simple structural table edits), FR-SEARCH-02 (search across all open tabs), FR-FILE-09 (autosave, off by default), FR-EDIT-09 (spell checking, English and Hungarian, off by default); open issue S11-02 ("Show in folder" selects the file) |
| **Spike reference** | none |

## 1. Goal

Four small things that make everyday editing smoother, and one carry-over:
tables can be reshaped without retyping them, a word can be found in every
open tab at once, documents can save themselves, the editor can underline
misspelled words, and "Show in folder" after a PDF export points at the file
instead of only opening its folder.

## 2. Scope

**In:** row and column commands for the GFM table under the cursor (toolbar
table menu, context menu, palette); an "all open tabs" option of the find bar
with a result list; autosave with two triggers and its settings; spell
checking in the source editor with its setting; a host call that reveals a
file in the system file manager, used by the PDF toast and a new "Show in
folder" command for the active document.

**Out:** editing tables in the Rendered view (the source is the only thing
edited, plan §3), tables inside lists or quotes (as Standardize, S07), replace
across tabs (find only), searching closed files or folders (FR-FILE-08 is
Won't), spelling suggestions in MdTiger's own context menu (see §3.4), custom
dictionaries, spell checking in the Rendered view (it is not editable).

## 3. Design and tasks

### 3.1 Table structure (`src/editor/tableEdit.ts`, FR-TABLE-04)

Pure functions on `EditorState`, like `tables.ts` (S07). Each finds the
top-level `Table` node under the main cursor, splits its lines with
`splitRow` (the Lezer cell rule: `\|` and pipes in code spans do not split),
changes the grid, and writes the table back **in the standardized form**
(`formatGrid`, factored out of `standardizeLines`), so columns stay aligned.
One transaction, `isolateHistory`, one undo step; the cursor goes to the
start of the text of the cell it was in (or the new cell). Cell text is kept
byte for byte.

| Command | Label | Rule |
|---|---|---|
| `table.rowAbove` | Insert row above | On the header or the delimiter row: becomes the first body row. |
| `table.rowBelow` | Insert row below | On the header or the delimiter row: the first body row. |
| `table.deleteRow` | Delete row | Body rows only (the header cannot go). |
| `table.colLeft` / `table.colRight` | Insert column left / right | The new column has no alignment. |
| `table.deleteCol` | Delete column | Not the last remaining column. |
| `table.moveColLeft` / `table.moveColRight` | Move column left / right | Cells and alignment move together; nothing at the edge. |
| `table.alignLeft` / `Center` / `Right` / `None` | Align column … | Rewrites the delimiter cell (`:---`, `:---:`, `---:`, `---`). |

The column under the cursor is the number of unescaped pipes before it (the
leading pipe not counted), clamped to the table's columns. The commands are
registered with the formatting commands and follow their rules: not in
Rendered mode (OI-02), not inside code, and greyed outside a table. No default
shortcuts (the free chords are taken or need AltGr on the owner's layout;
the user can bind them in Settings).

UI: the toolbar's table menu gets a "Table structure" block (rows, columns,
move, alignment with the current one checked) under Standardize; the editor
context menu, in a table, gets Insert row below, Insert column right, Delete
row and Delete column next to Standardize table.

### 3.2 Search all open tabs (`src/editor/findAll.ts`, `src/ui/findAll.ts`, FR-SEARCH-02)

- The find bar gets a toggle button "Search all open tabs" (Lucide `Files`)
  and the command `find.allTabs` "Find in all tabs", **Ctrl+Shift+F**, which
  opens the bar with the toggle on.
- With the toggle on, a result list opens under the find row: one group per
  tab (title, match count), one row per match (line number and the line with
  the match marked). The search runs on the **source text** of every tab with
  the bar's options (match case, whole word, regex), through CodeMirror's
  `SearchQuery`, so it finds exactly what Source-mode find finds. Capped at
  200 matches per tab and 1000 in all ("1000+").
- The list refreshes (debounced like the counter, `COUNT_DELAY_MS`) when the
  query, an option, a document or the tab list changes.
- Clicking a row (or Enter on it) activates the tab, selects the match in the
  source and scrolls both views to it (the panes' `jumpTo`), and the bar
  stays open so the next row can be picked; F3 then continues in that tab.
- The current-tab behaviour of the bar (counter, Next/Previous, replace) is
  unchanged.

### 3.3 Autosave (`src/core/autosave.ts`, FR-FILE-09)

- Settings: `autosave` = `"off"` (default) | `"delay"` | `"focus"`, and
  `autosave.delay` (seconds, 1 to 600, default 5). In the settings panel under
  Files: "Autosave" (Off / After a pause in typing / When leaving the tab or
  the window) and "Autosave pause (s)".
- `delay`: a document is saved `autosave.delay` seconds after its last change.
  `focus`: a document is saved when another tab is activated and every
  document when the window loses focus.
- **Never autosaved** (most conservative): untitled documents (Save As would
  need a dialog), a document with a banner (changed or deleted on disk, a
  restored draft, a stale draft: the user must decide first), a lossy file
  (saving replaces invalid UTF-8 bytes for good, OI-06), a document whose
  last autosave failed until its text changes again (no retry storm; the
  failure is the usual status hint of `Workspace.save`).
- It saves through `Workspace.save`, so drafts, the file watcher, the recent
  list and source fidelity (FR-FILE-03) behave as for Ctrl+S. Closing a tab or
  the window still asks about unsaved changes, as before.

### 3.4 Spell checking (`src/editor/spelling.ts`, FR-EDIT-09)

- Setting `editor.spellcheck` (default `false`), "Spell checking" under
  Editor in the settings panel; applies to the open tabs at once (a
  compartment, like line numbers).
- When on, the editor's content element gets `spellcheck="true"` and the
  webview's own spell checker underlines words. Code spans, fenced and
  indented code, URLs, autolinks, HTML and front matter get
  `spellcheck="false"` decorations, so code is not underlined.
  `autocorrect` and `autocapitalize` stay off: the platform must never change
  the text by itself (FR-FILE-03).
- **Languages follow the platform** (no dictionaries are bundled):
  - Windows (WebView2): the Windows spell checker, for the languages of the
    WebView2 language list (the Windows display languages). Hungarian works
    when Hungarian is added in Windows' language settings.
  - macOS (WKWebView): the system spell checker; with System Settings,
    Keyboard, Spelling set to "Automatic by language" it checks English and
    Hungarian side by side.
  - Linux (WebKitGTK): spell checking is off in WebKitGTK unless the shell
    enables it on the web context; not done in this step (open issue S17-02).
- The built-in context menu never appears (FR-APP-07), so the webview's
  spelling suggestions are not offered; MdTiger's menu has no suggestions
  either (a page cannot ask the webview which word is misspelled). Open issue
  S17-01.

### 3.5 Show in folder (S11-02)

- `Host.revealPath(path)`: Tauri's opener plugin `revealItemInDir` (Windows:
  `SHOpenFolderAndSelectItems`; macOS: Finder selects the file; Linux: the
  file manager over D-Bus, else the folder). Capability
  `opener:allow-reveal-item-in-dir`. In test mode the recorder logs
  `{ kind: "reveal", target }`.
- The PDF toast's "Show in folder" reveals the exported file. A new command
  `file.showInFolder` "Show in folder" (palette, File menu) reveals the active
  saved document.

## 4. Tests

### 4.1 Unit

- Table structure: every command on a table with alignment, escaped pipes,
  inline code with pipes and wide characters; header and delimiter rows;
  edge columns; one undo step; the cursor cell; nothing outside a table or
  inside a list.
- Find all: matches per document with case, whole word and regex options,
  line numbers and snippets, the caps, an invalid regex.
- Autosave: the delay trigger, the focus trigger, skipping untitled, banner,
  lossy and missing documents, no retry after a failure until the next edit,
  off by default, settings changes apply at once.
- Spelling: the content attribute follows the setting; code nodes get
  `spellcheck="false"`.
- Settings: the new keys' defaults and validation.

### 4.2 End to end (`tests/e2e/s17-editing-extras.test.mjs`, Windows)

- Table menu: insert row below, insert column right, delete row, move column
  and alignment change the source as expected; one Ctrl+Z each.
- Ctrl+Shift+F with three tabs lists matches per tab; clicking a row in
  another tab activates it with the match selected.
- Autosave `delay` writes the file after the pause; `off` does not; an
  untitled tab is not saved.
- With spell checking on, `.cm-content` has `spellcheck="true"`, inline code
  has `spellcheck="false"`.
- The PDF toast's Show in folder and the `file.showInFolder` command record a
  reveal of the file.

### 4.3 Manual

- Spell checking in English and Hungarian on Windows (with the Hungarian
  language added) and on macOS; no autocorrection.
- Show in folder selects the file in Explorer and Finder.
- Autosave with another editor open on the same file (no conflicts beyond
  the usual changed-on-disk banner).

## 5. Done when

All tests in §4 pass, earlier suites stay green, and the owner has checked
§4.3.

## 6. Implementation notes

Built on 2026-12-20 on macOS (the coordinator's worktree session). What a later
session needs to know:

- **Files.** New: `src/editor/tableEdit.ts` (+ test), `src/editor/findAll.ts`
  (+ test, which also covers `src/ui/findAll.ts`), `src/ui/findAll.ts`,
  `src/core/autosave.ts` (+ test), `src/editor/spelling.ts` (+ test),
  `tests/e2e/s17-editing-extras.test.mjs`. Changed, each in a small, local
  place: `tables.ts` (`parseGrid` / `formatGrid` factored out of
  `standardizeLines`, same output), `formatCommands.ts` (the twelve table
  commands), `formatToolbar.ts` (structure rows),
  `contextMenu.ts`, `findBar.ts` (toggle, list, `refreshAll`), `createEditor.ts`
  (one compartment), `settings.ts`, `settingsPanel.ts`, `printing.ts`, the host
  files, `main.ts` (wiring only), `base.css` (one block next to the find bar's
  rules, one rule for the table menu), the capability file and its cargo test.
- **Settings added:** `autosave` (`"off"` | `"delay"` | `"focus"`, default
  `"off"`), `autosave.delay` (seconds, 1 to 600, default 5),
  `editor.spellcheck` (default `false`). All three are in the settings panel
  (Files and Editor).
- **Commands added:** `table.rowAbove`, `table.rowBelow`, `table.deleteRow`,
  `table.colLeft`, `table.colRight`, `table.deleteCol`, `table.moveColLeft`,
  `table.moveColRight`, `table.alignLeft` / `Center` / `Right` / `None` (no
  shortcuts); `find.allTabs` (Ctrl+Shift+F); `file.showInFolder` (File menu
  and palette). The table commands are greyed outside a table; the palette
  then shows the generic "Not available now" (a detailed reason would need
  the lazy module at startup).
- **Table edits** write the table back in the standardized form, like
  Standardize table: the first structural edit of a ragged table also aligns
  it. The structure rows appear in the toolbar's table menu only while the
  cursor is in a table, so the S07 menu is unchanged elsewhere. The current
  alignment is marked with `.fmt-current` (accent text and a bar). The menu's
  `aria-checked` had no style of its own (the heading menu has the same gap;
  left as it is). A cursor inside inline code in a cell disables the table
  commands, by the S07-11 rule for every formatting command.
- **GFM detail met in the tests:** a pipe inside a code span splits the cell
  (`` `x|y` `` is two cells), so a header with such a span has one cell more
  than its delimiter row and is not a table at all. Escape it (`` `x\|y` ``).
- **All-tabs search** runs `SearchQuery` over every tab's `EditorState`, so it
  counts source matches even in Rendered mode (the bar's own counter there
  counts rendered text, S11, and can differ). Picking a row activates the tab,
  selects the match, jumps both views there (`panes.jumpTo`, with the flash),
  and adds a Back step when it switches tabs or jumps far. The tab switch gives
  its view the focus; the bar puts the focus back on the picked row once the
  jump is done (after two animation frames), so Arrow Up and Down keep
  working. The list refreshes on every workspace change, debounced like the
  counter.
- **Autosave** reads the workspace through a small interface, so it is unit
  tested with fake timers. It never calls Save As. Closing a tab or the window
  still asks about unsaved changes as before.
- **Spell checking:** `EditorView.contentAttributes` overrides CodeMirror's own
  `spellcheck="false"` (facet values win over the built-in attributes); code,
  URLs, HTML, front matter and link and footnote labels get
  `spellcheck="false"` marks, built for the visible ranges only. Whether a
  webview underlines a word could not be seen here: the desktop app's browser
  pane shows no underlines at all (its own spell checker is off), and the
  macOS build could not be started because another session's MdTiger was
  running (single instance). S17-04 lists what is still to be checked.
- **Show in folder:** `revealItemInDir` from `@tauri-apps/plugin-opener`
  2.7.3 (already a dependency; Windows `SHOpenFolderAndSelectItems`, macOS
  Finder, Linux the FileManager1 D-Bus interface) needs only the
  `opener:allow-reveal-item-in-dir` permission, no path scope. No new Rust
  command. The test-mode opener records `{ kind: "reveal", target }`.
- **Earlier suites touched:** `s09-settings.test.mjs` test 10b pinned the
  editor context menu's entries; it now expects the four table entries before
  Standardize table and walks seven rows down instead of three. The README's
  shortcut table got the Ctrl+Shift+F row by hand (`tools/shortcuts-md.mjs`
  needs the Windows exe; run it with `--check` on Windows).
- **Startup bundle (second round, after S13 merged).** Everything that only
  runs on a command or a setting loads with `import()`: `tableEdit.ts` (the
  edits, and the toolbar's structure rows, which are filled in when the
  module arrives), `ui/findAll.ts` + `editor/findAll.ts` (search, list and its
  keys), `core/autosave.ts` (loaded when `autosave` is not `"off"`; its
  wiring is `autosaveFor(ws, settings)`), `editor/spelling.ts` (loaded when
  `editor.spellcheck` is on; new tabs get it through `ws.onChange`). Only the
  command list, the settings, the find-bar toggle and the panel rows stay at
  startup. **Lesson:** a lazily loaded module must not import an app module
  that lives in the entry chunk. `spelling.ts` importing `spellSlot` from
  `createEditor.ts` made rolldown move about 10 kB of shared library code
  (`@lezer/lr`) into the entry, even though S17's own code there was about
  5 kB. The compartment is now passed in as a parameter. The entry chunk's
  size depends on rolldown's grouping as much as on the code, so measure with
  `tools/check-bundle.mjs` and attribute it with source maps before guessing.
  Measured: startup JavaScript 851,401 bytes, +4,817 over the phase-2
  baseline of 846,584 (the rule in `tools/check-bundle.mjs` since S13-01 was
  decided); the entry chunk is 490,118 bytes.
- **Tests run here (macOS):** `npm run typecheck` clean; Vitest 529 of 529
  after the S13 merge (44 files); `cargo test` 53 of 53; `vite build` and
  `tools/check-bundle.mjs` pass. The end-to-end suites, the new one included, run only
  on Windows and **were not run**. The table menu, the all-tabs list, picking
  a row, autosave and the spell-check attribute were also tried by hand in the
  Vite dev build (browser host).

## 7. Open issues

| ID | Issue | Proposal |
|---|---|---|
| S17-01 | No spelling suggestions: the built-in context menu never appears (FR-APP-07), and a page cannot ask the webview which word is misspelled, so MdTiger's own menu cannot offer them. Misspelled words are only underlined. | Accept for now. If wanted: on Windows handle WebView2's `ContextMenuRequested` in the shell and show only its spelling items (Rust, `webview2-com`), and on macOS the same through WKWebView's menu delegate. |
| S17-02 | Linux: WebKitGTK checks spelling only after the shell turns it on for the web context (`webkit_web_context_set_spell_checking_enabled`, with languages such as `en_US` and `hu_HU` and the hunspell dictionaries installed). Not done: it is Linux-only native code that cannot be built or tried here. The setting has no effect on Linux. | Accept for 1.1 (the most conservative option); add it in the Linux shell when someone can test it. |
| S17-03 | Spelling languages follow the platform; MdTiger has no language choice. On Windows, WebView2 uses its language list (the Windows display languages): Hungarian is checked only if Hungarian is added in Windows' language settings. On macOS, "Automatic by language" in the system's spelling settings checks English and Hungarian side by side. | Accept; the settings hint says "with the system's dictionaries". Check on the owner's machine (§4.3). |
| S17-04 | Not verified in a real webview: the underlines (WebView2, WKWebView), that `spellcheck="false"` on code spans is honoured, that macOS's "Correct spelling automatically" does not change text, and that Show in folder selects the file in Explorer and Finder. The S17 e2e suite and the earlier suites were not run. | Run `npm run e2e` on the Windows VM and the manual checks in §4.3. |
| S17-05 | The table commands have no default shortcuts (the free chords are taken or need AltGr on a Hungarian layout). | Accept; they can be bound in Settings, and they are in the toolbar menu, the context menu and the palette. |
| S17-06 | A structural edit rewrites the whole table in the standardized form (like Standardize table), so a ragged table is aligned by its first edit. Tables inside lists or quotes are not edited (as S07). | Accept: the table is the edited part (FR-FILE-03), and keeping a ragged layout while adding a column is not well defined. |
| S17-07 | Autosave does not change closing: a dirty tab or window still asks, also with autosave on. A change on disk that arrives in the moment between the watcher's event and its banner can be overwritten by an autosave, as by Ctrl+S. | Accept; the drafts keep unsaved text either way. |
| S17-08 | Search across tabs is find only: no replace in all tabs. | Accept (FR-SEARCH-02 asks for search); replace across tabs can be a later requirement. |
