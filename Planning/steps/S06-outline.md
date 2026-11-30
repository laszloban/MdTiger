# S06 – Outline sidebar and heading folding

| | |
|---|---|
| **Depends on** | S05 |
| **Requirements** | FR-NAV-01 … FR-NAV-10 |
| **Spike reference** | `spike/frontend/src/main.ts` section *outline* (`buildTree`, `renderOutline`, `rowByFrom`, `highlightCurrentHeading`, `outlineCommand`); `spike/frontend/src/render.ts` `headingsFromState` |

## 1. Goal

The Zettlr-like outline: a foldable tree of the document's headings,
**exactly as written, with no numbering added**, that jumps, follows the
scroll position, survives edits without losing its fold state, and can be
filtered, resized and hidden. Plus folding of whole sections inside the
document.

## 2. Scope

**In:** the outline sidebar and its controls, current-section highlight,
filter, width and visibility, per-tab fold state, section folding in the
editor and in the rendered view.

**Out:** nothing else; this is self-contained.

## 3. Design and tasks

### 3.1 Data (`src/outline/headings.ts`)

- Headings come from the editor's syntax tree in **every** mode
  (`headingsFromState`, incremental, no rendering needed), ATX and Setext,
  H1–H6. Headings inside code blocks, front matter or HTML are not
  headings (the tree already knows).
- Entry text: the heading's source text with the `#` markers / Setext
  underline removed and inline Markdown reduced to plain text (`**b**` →
  `b`, `` `c` `` → `c`, `[t](u)` → `t`) (FR-NAV-10). **Nothing is added**:
  no numbers, no prefixes (FR-NAV-02).
- Tree by level; a jump in levels (H1 → H3) nests the H3 under the H1
  without inventing an H2.
- Rebuild debounced (150 ms) on document changes; diff against the
  previous tree to keep fold state (§3.3).

### 3.2 Sidebar UI (`src/outline/outline.ts`)

- Each node with children has a chevron to fold/unfold (FR-NAV-03). Rows
  are indented by level; long text is truncated with an ellipsis and a
  tooltip with the full text.
- Header controls: *Collapse all*, *Expand all*, *Expand to level*
  (dropdown 1–6), and a filter field (FR-NAV-08): substring,
  case-insensitive, accent-sensitive; matching rows show with their
  ancestors; Escape clears.
- Click (or Enter on a focused row) jumps to the heading in the active
  view(s) and briefly highlights the heading there (FR-NAV-04). In Split
  mode both sides move. Keyboard: Up/Down move, Left/Right fold/unfold.
- **Current section** (FR-NAV-06): the row of the heading at the top of the
  primary view is highlighted and kept scrolled into view (spike: binary
  search, update only when the current heading changes, at most once per
  animation frame).
- Show/hide with **Ctrl+Shift+O** and a toolbar button (whose pressed state
  reflects visibility); width by dragging the sidebar edge (min 160 px,
  max 50 % of the window). Both stored in settings (`outline.visible`,
  `outline.width`) (FR-NAV-07).
- Empty state: "No headings".

### 3.3 Fold state across edits (FR-NAV-05)

- Key each node by its path of heading texts from the root
  (`Intro/Install/Windows`) plus an occurrence index for duplicates. After a
  rebuild, nodes whose key still exists keep their folded flag; new nodes
  start expanded.
- Fold state is per tab (`doc.fold.outline`) and survives tab switches and
  renderer reloads (store it with the session, S02).
- An external reload (S10) is a document change like any other.

### 3.4 Section folding in the document (FR-NAV-09)

- **Source mode:** fold a heading's section (up to the next heading of the
  same or higher level) via CodeMirror folding (`foldService`, or
  lang-markdown's own heading folding if it provides it). Fold markers in a
  narrow gutter; folded sections show a `…` placeholder.
- **Rendered mode:** a chevron appears on hover left of each heading;
  clicking collapses the following content up to the next heading of the
  same or higher level (CSS on the rendered blocks, no re-render).
- Commands `fold.section`, `unfold.section`, `fold.all`, `unfold.all`,
  reachable from the gutter/chevrons and the command palette (S09). **No
  default shortcuts**, and don't install CodeMirror's `foldKeymap`: its
  Ctrl+Shift+[ and Ctrl+Alt+[ don't work on a Hungarian layout (see the
  keyboard-layout rule in IMPLEMENTATION_PLAN §3). Users can bind them in
  S09. In Rendered mode they act on the heading at the top of the view.
- Outline clicks and links into a folded section unfold it first.

## 4. Tests

### 4.1 Unit

- Headings from fixtures: ATX, Setext, headings in code blocks/front matter
  ignored, inline formatting stripped, **`## 4.3 Foo` → `4.3 Foo`** and
  `## Foo` → `Foo` (no numbering).
- Tree building with level jumps.
- Fold-state keys: rename a heading → only that node loses its state;
  insert a new section → others keep theirs; duplicates handled.
- Filter matching includes ancestors.

### 4.2 End to end (`tests/e2e/s06-outline.test.mjs`)

1. Outline rows equal the expected heading texts of `showcase.md`, with no
   digits added (compare text exactly).
2. Fold a node → its children hidden; *Expand all* / *Collapse all* /
   *Expand to level 2* give the expected visible rows.
3. Click a row in Rendered, Source and Split → the heading is at the top of
   the view(s) and highlighted.
4. Scroll the document → the highlighted row follows and stays visible.
5. Fold a node, then type a new paragraph elsewhere → fold state kept; add
   a new heading → it appears, others keep their state.
6. Filter `install` → only matching rows and their ancestors; Escape
   restores.
7. Ctrl+Shift+O hides/shows; width drag persists across an app restart.
8. Section folding: fold a section in Source and in Rendered mode; an
   outline click into it unfolds it.
9. 2 MB document: typing p90 still < 50 ms with the outline visible.
10. Earlier suites still pass.

### 4.3 Manual

- The outline of a long real document is easy to scan; the current
  section highlight doesn't flicker while scrolling.

## 5. Done when

All tests pass with `npm run check`, manual checks done, open issues listed.

## 6. Implementation notes

**Result:** `npm run check` passes: typecheck, 184 Vitest tests (33 new: 21 in `src/outline/headings.test.ts`, 12 in
`src/editor/folding.test.ts`), 17 `cargo test` tests, release build, 69 end-to-end tests (54 earlier + 15 in
`tests/e2e/s06-outline.test.mjs`). The end-to-end suites were run twice in a row, green both times. The manual checks (§4.3 and the list at the end of these notes) are left to the user.

**What was built**
- `src/outline/headings.ts` (pure): `headingsFromState` (ATX and Setext from the Lezer tree, in every mode; returns `null`
  while the parse is not finished), `plainHeadingText` (inline Markdown to plain text, nothing added), `buildTree`
  (a level jump nests, no heading is invented), the fold keys (path of heading texts plus occurrence index among
  equal siblings), `visibleRows` (folds and filter), `reconcileFolds`, `collapseAllKeys`, `expandToLevelKeys`,
  `currentHeadingIndex`.
- `src/outline/outline.ts`: the sidebar. Header with *Collapse all*, *Expand all* and the *Expand to level* dropdown
  (H1 to H6; it jumps back to its label after use), a filter field, the tree, the edge to resize, the toolbar toggle
  button. **The rows are a windowed list** (fixed 24 px rows, only the rows in view are in the DOM): the 2 MB test
  document has 9,871 headings. The tree is rebuilt 150 ms after the last edit and only when a heading's level or text
  changed; for an edit elsewhere only the offsets in the existing nodes are refreshed (`stats.offsetOnly`), no DOM
  work. A tab switch rebuilds at once (cached per tab otherwise).
- Fold state: `doc.fold.outline` (a `Set` of keys), per tab, written to the session (`SessionTab.fold`) on every change,
  restored by `restoreSession` (survives a killed renderer, test 5b). Keys of nodes that no longer exist are dropped at
  each rebuild; new nodes start expanded.
- Current section: the last heading at or before `panes.topPos()` (the first visible line) or, when the cursor moved last, at or before the caret. `Workspace.onSelection` reports every selection change; a selection change makes the cursor the driver, a scroll makes the scroll the driver again, except for scrolls within 250 ms of a selection change (those keep the caret in view) and an outline jump (resets to the scroll). Test 4b. Recomputed on scroll (any scroll inside `#content`,
  one `requestAnimationFrame` at most), after a rebuild, on tab and mode changes; DOM work only when the current
  heading changes; the row is scrolled into view only then. A heading hidden by an outline fold or the filter is
  shown by its nearest listed ancestor.
- Jumping: `Panes.jumpTo(doc, pos, { flash })` now unfolds whatever hides `pos` (`revealPosition`), renders the pane if
  it is behind, scrolls both views and flashes the heading (`.flash` on the rendered heading, `.cm-flash-line` in the
  editor, 1.5 s). Link anchors use the same function, so they unfold too. A mouse click moves the focus to the
  document, Enter in the tree leaves it in the tree (so you can go on with the arrows).
- Keyboard in the tree: Up/Down, Home/End, Left (fold, else to the parent), Right (unfold, else to the first child),
  Enter or Space (jump). Filter: Escape clears (and does not reach anything else), Down moves to the tree.
- Width and visibility: `outline.width` / `outline.visible` (existing settings keys); drag the edge (`#outline-resizer`),
  clamped to 160 px and half the window while dragging, saved on release. Command `outline.toggle` (**Ctrl+Shift+O**)
  and the toolbar button `#outline-toggle` (`aria-pressed` follows the setting; it sits right after the menu button,
  S07 decides the final toolbar layout together with S04-07).
- **Section folding is CodeMirror's fold state** (`src/editor/folding.ts`): a `foldService` (a heading's section runs to
  the next top-level heading of the same or a higher level; blank lines before it stay visible; an empty section is
  not foldable), `codeFolding` with the `…` placeholder, `foldGutter` (▾ / ▸), no `foldKeymap`. The rendered view
  reads the same ranges (`RenderedView.applyFolds`, called after every render, when the pane is shown, and when a
  transaction carries a fold effect): the heading gets `.folded`, the blocks up to the next heading of the same or a
  higher level get `.fold-hidden` (CSS only, no re-render). So **Source and Rendered show one fold state** and the
  ranges follow edits by themselves. `applyFolds` returns at once while nothing is folded.
- Commands: `fold.section`, `unfold.section`, `fold.all`, `unfold.all` (no shortcuts), `outline.toggle`. In Rendered
  mode `fold.section` / `unfold.section` act on the heading at the top of the view, in Source and Split on the caret.
  `fold.section` folds the innermost section holding the position, `unfold.section` opens the outermost folded one
  (the one that hides the position).
- Rendered chevron: drawn by CSS (`::before`, outside the heading's box, opacity 0 until hover; a fixed 16 x 16 px click box with the chevron as a CSS mask inside, so the target neither rotates nor shrinks; the Source gutter marker, `.fold-chev`, is the same box) so the heading's text
  (and with it the slug ids) is untouched; a click left of the heading's box toggles its section
  (`toggleSectionOfHeading`, handler in `main.ts` `attachRendered`). Only top-level headings have sections.
- **S05-04:** `.rendered-pane` is a size container and `.rendered-doc` has `padding-bottom: max(64px, 100cqh)` (raised from 60 % after the first verification, S06-01: a full pane height, so that every heading can reach the top, also in the narrower rendered pane of Split; test 3 checks the last heading in Rendered and in Split).
  In Source mode CodeMirror's `scrollPastEnd()` does the same (an addition, so that outline jumps near the end work
  there too).
- Element ids and classes for tests: `.outline-head #outline-collapse #outline-expand #outline-level #outline-filter
  #outline-tree #outline-empty #outline-resizer #outline-toggle`, rows `.ol-row` (`title` = text, `data-index`,
  `aria-expanded`, `.current`, `.focused`, `.dim`), `.ol-chev`, `.rendered-doc > .folded`, `.fold-hidden`, `.flash`,
  `.cm-flash-line`, `.cm-foldPlaceholder`, `.cm-foldGutter`. `window.__mdtiger.outline` (test mode): `rowTexts()`,
  `refresh()`, `stats`, `toggle()`.

**Deviations and decisions**
- **One fold state for both views** instead of two separate mechanisms: simpler, free position mapping through edits,
  and it keeps Split consistent. A section folded in Source is folded in Rendered too (test 8).
- **`.fold-hidden` is a zero-height box, not `display: none`**: `topSourcePos` binary-searches block bottoms, which
  must keep increasing.
- **Indent by nesting depth**, not by heading level (an H3 straight under an H1 is indented one step). *Expand to
  level N* uses the heading level (nodes of level N or deeper fold), which is the same for well-formed documents.
- **Filter shows ancestors dimmed** (class `dim`); folds are ignored while a filter is active.
- **A renamed parent resets its descendants' keys** (path-based keys, as specified): only a leaf rename leaves
  everything else untouched (S06-02).

**Gotchas for later steps**
- `ws.onChange` fires for every document change; the outline only compares `doc.view.state.doc` with its model and
  restarts a 150 ms timer, nothing else. Keep it that way.
- **Never repaint the outline rows on `focus` / `mousedown`**: replacing the row elements between the press and the
  release loses the click (found by test 2).
- `Doc.fold` is `{ outline: Set<string> }` (readonly object); `Workspace.saveSession()` writes the session after a fold
  change. S09's settings or session work should keep `SessionTab.fold`.
- Fold effects inside the editor (`foldEffect` / `unfoldEffect`) are the only way to change section folds; anything
  that replaces the editor state (`setState`, "Use draft") drops them.
- `RenderedView.applyFolds(force)` compares a signature of the folded offsets, so it is cheap to call often.
- Typing p90 on 2 MB in Split mode measured **48 ms** here with and without the outline, and without the folding
  extension (the machine is slower now than at S03: 32 ms); it is a narrow pass against the 50 ms limit (S06-06).
- E2E: the outline's rows are virtual; use `__mdtiger.outline.rowTexts()` for the full list and the DOM rows for
  what is visible. Wait about 300 to 900 ms after an outline click in Split mode before measuring positions.
- **CSS `content` escapes were mangled to control characters** (`\25BE` became U+0015 + `BE`), which showed as strange characters in the rendered chevrons (S06-09); fixed, the chevrons are `\25BE`, `\25B8` and `\2026`.
- **Typing in Split (fix after the first verification):** the user saw the outline and the rendered pane jump while
  typing. Causes found: (1) the outline's current-row driver flipped back to *scroll* on any scroll event more than
  250 ms after a cursor move, and the Split sync scrolls the panes after edits, so the highlighted row alternated
  between the caret's section and the top line's section and the outline scrolled to each (test 4d fails without the
  guard); now scroll events within 800 ms of a key press never hand the decision back to the scroll
  (`lastKeyAt` in `outline.ts`). (2) `panes.ts` re-aligned the rendered side on *every* `keyup`, i.e. after each typed
  character; the rendered side now follows navigation keys only (printable keys without Ctrl/Alt/Meta are skipped), as
  S04-04 decided. The outline row is scrolled into view only when the current row changes (nearest edge, as before).
  Regression tests 4c (20 characters mid-line in Split: neither pane's nor the outline's `scrollTop` moves, the row
  stays) and 4d. A one-time shift of about 100 px on the first keystroke on the 2 MB document (the editor's height
  map settling, the rendered side following) was seen once and is not changed here (S06-12).
- Shell heredocs with backslashes or quotes were mangled again; use the editor tools for source files.

**Dependencies added:** none. Lucide icons used: `ChevronDown`, `ChevronRight` (already used), `ChevronsDownUp`,
`ChevronsUpDown`, `PanelLeft`. CodeMirror: `scrollPastEnd`, and folding from `@codemirror/language` (both already
installed).

## 7. Open issues

| ID | Issue | Proposal |
|---|---|---|
| S06-01 | With 60 % of the pane under the document (S05-04) a heading with less than about 40 % of a pane of text after it cannot reach the top: the last heading of `showcase.md` stops about 28 % down. | **Done:** raised to `max(64px, 100cqh)`, test 3 checks the last heading in Rendered and Split. |
| S06-02 | Fold keys are paths, so renaming a *parent* heading also resets the state of its descendants (only a leaf rename keeps everything else, as the spec test asks). | **Decided** (accepted / kept as proposed). |
| S06-03 | Section folds (the editor's fold state) are not stored in the session: a renderer restart forgets them; the outline's fold state is kept. | **Decided:** accept for phase 1; S10 can add folded heading keys to the session next to `fold`. |
| S06-04 | Source and Rendered share one section-fold state (the spec described two mechanisms). | **Decided** (accepted / kept as proposed). |
| S06-05 | Headings inside block quotes or lists show in the outline but have no section to fold and no chevron in the rendered view. | **Decided** (accepted / kept as proposed). |
| S06-06 | Typing p90 in the 2 MB Split test is 48 ms on this machine at the moment, with or without S06 code, so it passes the 50 ms limit narrowly (S04's pending check applies too). | **Decided** (accepted / kept as proposed). |
| S06-07 | A mouse click on an outline row moves the focus into the document, Enter keeps it in the tree. | **Decided** (accepted / kept as proposed). |
| S06-08 | Ctrl+Shift+O is a browser accelerator in WebView2 (bookmark manager in Chrome); the tests prove our handler gets it over CDP, a real keyboard may differ (as S02-06). | **Confirmed:** works on a real keyboard. |
| S06-09 | Fold chevrons in the rendered view showed strange characters: the CSS `content` escapes were corrupted into control characters while writing the file. | **Fixed** (SVG mask in a fixed 16×16 px click box); confirmed by the user at verification (2026-11-30). |
| S06-10 | The highlighted outline row follows the cursor when it moved last, the scroll otherwise. | **Done** (test 4b). |
| S06-11 | **Intermittent end-to-end failures** (each seen once, none reproduced; the suites were green on the final build in two further full runs and each file passed alone). Seen: **S02-8** (Save As): tab title `● copy.md` instead of `copy.md`, a stray edit was in the document. **S03-2** (Ctrl+F takes the selected word): the find field was empty instead of `alpha`. **S03-10** (Enter continues a list): document `- a\n  - b4` instead of `- a\n  - b`, an extra character typed. **S04-2** (mode keys): timed out waiting for `data-mode === "split"` after Ctrl+3. **S04-5** (Split scrolling): timed out waiting for the editor's `scrollTop < 20`. **S06-6b** (outline keyboard): one failure, text not kept, passed on two reruns. **S04-5** failed a second time in a full run (the editor's `scrollTop` stayed above 20 after the rendered pane was scrolled to 0): it passed 6 of 6 alone and 4 of 4 as a whole file, so it needs the context of a full run (machine busy after the build, or state left by earlier suites). The pattern (stray or missing keystrokes, mode keys not taking effect) points to the window not having the keyboard focus, or to keys from another process (the user, a second test run) reaching the window; the tests send keys through the OS, not CDP. | **Decided:** cause found by the user: they were using the machine during the runs, and clicks landed while test windows popped up. Run the e2e suites without using the machine. Keep the focus-wait idea for later if failures appear on an idle machine. |
| S06-12 | On the 2 MB document the first keystroke after placing the caret shifted the editor by about 100 px (CodeMirror's height map settling for lines it had only estimated) and the rendered side followed once; later keystrokes did not move anything. The user's report (jumping at every character) could not be reproduced in the test environment beyond the two causes fixed above (outline highlight flip, keyup re-alignment). | **Resolved:** the user retyped in Split after the fix; the jumping is gone (2026-11-30). |
