# S20 – Folder browser: a Files tab in the side panel

| | |
|---|---|
| **Depends on** | S06 (the outline panel), S10 (the file watcher) |
| **Requirements** | FR-FILE-08 (browse a folder in a file tree). It was *Won't* for 1.0 (Q3); the owner asked for it on 2026-12-22. |
| **Spike reference** | none |

## 1. Goal

The owner's words: "create a folder browser tab on the left, as in vscode;
when opening a file it should show the folder it is in, if opening a folder it
should show that".

## 2. Scope

**In:** two tabs in the left panel, Outline and Files; a tree that reads each
folder when it is expanded; opening a folder from the menu, the panel, the
command line, a second launch and drag and drop; following the active tab;
refresh when a shown folder changes on disk.

**Out:** creating, renaming, moving or deleting files (browsing only);
filtering or searching the tree; several root folders; a list of recent
folders; a context menu on the rows.

## 3. Design

### 3.1 The side panel (`src/ui/sidePanel.ts`)

- Tabs "Outline" and "Files" at the top of the panel. The choice is the
  setting `panel.tab` (`"outline"`, the default, or `"files"`).
  `outline.visible` and `outline.width` keep their names and now mean the
  whole panel, so existing settings files stay valid.
- **Ctrl+Shift+O** and **Ctrl+Shift+E** (`outline.toggle`, `files.toggle`) show
  the panel with that tab, or hide the panel if that tab is shown already. The
  toolbar button (`panel.toggle`) hides and shows the panel and leaves the tab.
- The "Outline" title is now the tab, and the filter shares a row with the
  outline's buttons, so the panel is no taller than before.

### 3.2 Which folder is shown (`src/files/rules.ts`)

| Situation | Root |
|---|---|
| A folder is opened | That folder, and the Files tab comes up. |
| The active file is inside the opened folder | The opened folder; the way to the file is expanded. |
| The active file is outside it | The folder the file is in. The opened folder is kept and comes back with the next file inside it. |
| No folder was opened | The folder the active file is in. |
| A file in a subfolder is opened **from the tree** | No change: the tree does not jump away under the pointer. |
| The file is behind a hidden (dot) folder of the root | The folder the file is in, because the root's tree cannot show it. |
| An untitled document, or the last tab closes | No change. |

Opening a file never switches to the Files tab; it only decides what the tab
shows. *Close folder* forgets the opened folder. The opened folder is stored in
`state.json` (`folder`) and comes back at the next start with the session's
tabs; with "Reopen the last session" off it does not.

### 3.3 What is listed (`src-tauri/src/folders.rs`)

- Folders, and the file types MdTiger opens: `.md` and `.markdown`. A folder
  without Markdown files is listed too: finding out would mean reading
  everything below it.
- Not listed: names starting with a dot, entries hidden by the system (the
  hidden attribute on Windows, the Finder flag on macOS), broken links. A
  symlink counts as what it points to.
- Folders first, then by name: case ignored, numbers by value ("Chapter 2"
  before "Chapter 10"), accents as in the system's language.

### 3.4 The tree (`src/files/model.ts`, `src/files/files.ts`)

- A click on a folder expands or collapses it, a click on a file opens it (a
  Back step, like a link). The active file is highlighted.
- Keyboard as in the outline: Up, Down, Home, End; Right expands or goes in;
  Left collapses or goes to the parent; Enter or Space opens and keeps the
  focus in the tree.
- Only the folders on screen are watched (`watch_dirs`, event `dir-event`,
  200 ms after the first change) and read again. A listing that did not change
  draws nothing. While the tab is hidden nothing is read or watched; showing it
  reads everything again, and so does resume from sleep.
- Rows are a windowed list, as in the outline.

### 3.5 Shell

Commands `list_dir`, `initial_folder`, `pick_folder`, `watch_dirs`. A path from
a second launch or a drop that is a folder arrives as a `host-event` of type
`folder`; `initial_files` leaves folders out. `list_dir` and `watch_dirs` run
off the main thread, so a slow network folder does not freeze the window.

## 4. Tests

### 4.1 Unit

- Rules: root for every row of §3.2, sorting, paths of both systems.
- Model with a fake disk: lazy reading, watching exactly the shown folders,
  revealing a deep file, changes on disk, a change during a read, errors.
- Side panel and tree in a DOM: tabs, mouse, keyboard, empty and error states.
- Rust: listing, hidden entries, links, errors, event types, folder watching.

### 4.2 End to end (`tests/e2e/s20-folder-browser.test.mjs`, Windows)

A folder on the command line; opening a file from the tree; a file outside the
folder and back; Open folder through the test hook; a dropped folder; a change
on disk; the panel's shortcuts; everything back after a restart.

### 4.3 Manual

- Open folder… shows the system's dialog and the picked folder.
- A folder dragged from Explorer or Finder onto the window opens.
- A folder on a network drive.

## 5. Done when

All tests in §4 pass, earlier suites stay green, and the owner has checked
§4.3.

## 6. Implementation notes

- **Settings added:** `panel.tab`. **State added:** `folder`. **Commands
  added:** `file.openFolder`, `file.closeFolder` (menu and palette, no
  shortcut), `files.toggle` (Ctrl+Shift+E), `panel.toggle` (no shortcut).
- The outline's toolbar button, width handle and visibility moved from
  `outline.ts` to `sidePanel.ts`; their element ids are unchanged. The button's
  tooltip is now "Side panel"; "Outline (Ctrl+Shift+O)" is on the tab, and the
  S09 e2e test 16 reads it there.
- `src/files/` loads with `import()` when the tab is first shown. Startup
  JavaScript grew by about 3.2 kB (the panel, commands and wiring): phase 2 is
  at +14.3 kB of 20 kB.
- `WorkspaceDeps.fileOpened` is new: `recentFile` also fires on a save, and a
  save must not move the tree.
- Dev host: `/__list` in `vite.config.ts` lists `tests/fixtures`; Open folder…
  always picks `tests/fixtures/tree`; `?folder=tree` stands for a folder on the
  command line. It polls every 2 s in place of a watcher.
- **Tried by hand on macOS** (debug build with its own identifier and profile):
  a folder on the command line, expanding, opening, files added and renamed on
  disk, a file and a folder from a second launch, the Open folder dialog
  (opened and cancelled), and the state after a restart. **Not tried:** dragging
  a folder onto the window, anything on Windows or Linux. The e2e suites were
  not run (Windows only).

## 7. Open issues

| ID | Issue | Proposal |
|---|---|---|
| S20-01 | The e2e suite and the earlier suites have not run with this change. | Run `npm run e2e` on the Windows VM before the release. |
| S20-02 | On Windows a watched folder may refuse to have its parent renamed while the Files tab shows it (an open handle, as in other editors). | Check on Windows; accept if so. |
| S20-03 | A file opened through "All files" in the Open dialog that is not Markdown is not in the tree, so nothing is highlighted. | Accept. |
| S20-04 | If an expanded folder is deleted and made again at once, its new watcher is missing on Windows and Linux until it is collapsed or the tab is shown again; its rows are still read again. | Accept. |
