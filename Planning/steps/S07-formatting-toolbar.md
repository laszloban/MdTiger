# S07 – Formatting toolbar and table tools

| | |
|---|---|
| **Depends on** | S06 |
| **Requirements** | FR-EDIT-07 (now M), FR-EDIT-11, FR-TABLE-02, FR-TABLE-03 |
| **Spike reference** | none (new) |

## 1. Goal

Toolbar buttons and shortcuts for the main Markdown formatting (at least
bold, italic, lists, table, as the user asked), each a clean edit of the
source text and a single undo step.

## 2. Scope

**In:** formatting commands as pure functions on `EditorState`, the
formatting group of the toolbar, its overflow menu, heading-level dropdown,
table insert picker, *Standardize table* / *Standardize all tables*, task
toggle in Source mode.

**Out:** rich-text editing in the rendered view (that is live preview,
phase 2), structural table editing (FR-TABLE-04, later).

## 3. Design and tasks

### 3.1 Commands (`src/editor/formatting.ts`)

Each command is `(state: EditorState) => TransactionSpec | null`, so it can
be unit-tested without a DOM, and is registered in the command registry.

| Command | Shortcut | Behavior |
|---|---|---|
| Bold | Ctrl+B | Wrap selection in `**`; if already bold (markers just inside or outside the selection), remove them. Empty selection: insert `****` with the cursor in the middle, or un-bold the word under the cursor if it is bold. |
| Italic | Ctrl+I | Same with `*` (recognise `_` as existing italic when removing). |
| Strikethrough | Ctrl+Shift+X | `~~`. |
| Inline code | Ctrl+Shift+C | `` ` ``; if the selection contains a backtick, use a longer fence. |
| Code block | Ctrl+Shift+K | Wrap the selected lines in ```` ``` ```` fences (cursor after the opening fence to type a language); inside a block: remove the fences. |
| Link | Ctrl+K | `[selection](url)` with `url` selected; if the selection looks like a URL, `[](selection)` with the cursor in the brackets. |
| Heading 1–6 / Paragraph | Alt+1…6, Alt+0 (moved from Ctrl+Shift+1…6 / 0 in S08, S08-03) | Set the level of the current line(s); same level again removes it. |
| Bulleted list | Ctrl+Shift+8 | Toggle `- ` on the selected lines (convert from numbered/task). |
| Numbered list | Ctrl+Shift+7 | Toggle `1. `, `2. `, … on the selected lines. |
| Task list | Ctrl+Shift+9 | Toggle `- [ ] `. |
| Toggle task | Ctrl+Enter | FR-EDIT-11: on task lines, tick/untick (`[ ]` ↔ `[x]`, keeping `X`); on plain list items, make them tasks; on other lines, nothing. |
| Quote | Ctrl+Shift+Q | Toggle `> ` on the selected lines. |
| Horizontal rule | none | Insert `---` on its own line with blank lines around it. |
| Insert table | none (button) | §3.3. |
| Standardize table / all | none (button, menu) | §3.4. |

- Multiple selections: apply to each range.
- Each command is **one transaction** (one undo step) and keeps a sensible
  selection afterwards.
- Lines inside code blocks and front matter are left alone by line-based
  commands.
- **Shortcut conflicts:** Ctrl+Shift+O (outline), Ctrl+1/2/3 (modes) and
  Ctrl+E are taken. Follow the keyboard-layout rule in IMPLEMENTATION_PLAN
  §3 (no Ctrl+Alt, digits by physical key). Before finalising, list all
  registered shortcuts and check for duplicates (add a unit test that fails
  on duplicates).

### 3.2 Toolbar group (`src/ui/formatToolbar.ts`)

- After the mode switch: Heading dropdown, Bold, Italic, Strikethrough,
  Inline code, Code block, Link | Bulleted, Numbered, Task list, Quote |
  Table, Rule. Lucide icons, tooltips with name and shortcut.
- **Rendered mode:** the formatting buttons are disabled, with the tooltip
  "Switch to Source or Split to edit" (open issue OI-02 in the plan; keep
  the logic in one function so the decision can change it easily).
- Buttons that reflect state (Bold, Italic, list type, heading level) show
  a pressed look when the cursor is inside such formatting, using the same
  pressed style as the mode switch (S04).
- Narrow windows: buttons that don't fit move into a `…` overflow menu, in
  order from the right. No wrapping to a second row.
- Clicking a button keeps the editor's focus and selection.

### 3.3 Insert table (FR-TABLE-03)

A grid picker (up to 8 × 8, hover to choose, click to insert) plus "Custom…"
(two number fields). Inserts a standardized empty table with a header row
at the start of the next empty line, cursor in the first header cell.

### 3.4 Standardize table (FR-TABLE-02) (`src/editor/tables.ts`)

- Uses the Lezer `Table` node. Rewrites the table under the cursor (or every
  table, for *all*) to canonical GFM: leading and trailing pipes, one space
  padding, columns padded to the widest cell, separator row matching each
  column's alignment (`:---`, `:---:`, `---:`, `---`).
- Escaped pipes (`\|`) and pipes inside code spans are preserved.
- Width = count of code points, with East Asian wide characters counted as
  2 (note in the implementation notes which rule was used).
- Rows with fewer cells get empty cells; extra cells are kept (the column
  count becomes the widest row).
- One transaction for the whole command; a table that is already standard
  produces no change (and no dirty marker).

## 4. Tests

### 4.1 Unit

- Every command in §3.1: apply, apply again (toggles back to the original
  text exactly), empty selection, multi-line, multiple selections, inside a
  code block (no change).
- Shortcut uniqueness across the whole registry.
- Standardize: the cases in `spike/samples/tables.md`; escaped pipes; code
  spans with pipes; alignment rows; uneven rows; idempotence (standardizing
  twice equals once); Hungarian accented text widths.
- Table insert output for 3 × 2.

### 4.2 End to end (`tests/e2e/s07-formatting.test.mjs`)

1. In Source mode, select a word, click Bold → `**word**`; click again →
   original; Ctrl+Z after the first click restores the original (one undo
   step).
2. Ctrl+B / Ctrl+I / Ctrl+Shift+8 / Ctrl+Shift+7 / Ctrl+Enter work with real
   key events.
3. Bold button shows pressed when the cursor is inside bold text.
4. Rendered mode: formatting buttons disabled with the tooltip; Split mode:
   enabled, and the rendered side updates.
5. Insert a 3 × 4 table via the picker → the rendered view shows a table
   with 3 columns and 4 rows (header + 3).
6. *Standardize all tables* on `tables.md` → the file content equals the
   expected fixture `tables.standard.md`; second run changes nothing.
7. Window width 700 px → overflow menu appears and contains the hidden
   buttons; they work from there.
8. Earlier suites still pass.

### 4.3 Manual

- Formatting feels predictable on real documents (selection after the
  command, no surprises at line starts or inside lists).

## 5. Done when

All tests pass with `npm run check`, manual checks done, open issues listed.

## 6. Implementation notes

**Result:** `npm run check` passes: typecheck, 276 Vitest tests (92 new: 69 in `src/editor/formatting.test.ts`, 17 in
`src/editor/tables.test.ts`, 6 in `src/core/shortcuts.test.ts`), 17 `cargo test` tests, release build, 80 end-to-end tests
(69 earlier + 11 in `tests/e2e/s07-formatting.test.mjs`). The end-to-end suites were run twice in a row (inside `npm run check`
and again with `npm run e2e`), green both times. The manual checks (§4.3 and the list at the end of these notes) are left to the user.

**What was built**
- `src/editor/formatting.ts` (pure, `(state) => TransactionSpec | null`): `toggleBold`, `toggleItalic`, `toggleStrike`,
  `toggleInlineCode`, `insertLink`, `toggleCodeBlock`, `setHeading(n)` (0 = paragraph), `toggleList(kind)`, `toggleQuote`,
  `toggleTask(state, memory?)`, `insertRule`, and `formatStateAt` (what surrounds the cursor, for the pressed buttons). Each
  command is one transaction with `isolateHistory.of("full")`, so it is always its own undo step, even right after typing.
  Applying a command a second time gives the original text back (unit tests check this per command).
- `src/editor/tables.ts` (pure): `standardizeLines`, `standardizeTableAt`, `standardizeAllTables`, `insertTable`, `tableLines`,
  `insertBlock` (shared with the rule), `splitRow`, `displayWidth`, `inTable`.
- `src/editor/formatCommands.ts`: the table `FORMAT_COMMANDS` (id, label, shortcut, function), `registerFormatCommands` and
  `applyFormat` (run on the active editor, then give it the focus back). The toolbar, the registry and the shortcut test read
  this one list.
- `src/ui/formatToolbar.ts`: the toolbar group (`#format-bar`), `formattingBlocker` (the one function that decides when
  formatting is unavailable, OI-02), the heading dropdown, the table picker, the overflow menu.
- `src/editor/createEditor.ts`: `editorKeymap` is CodeMirror's default keymap without **Ctrl+I** (select parent syntax),
  **Ctrl+Enter** (insert blank line) and **Ctrl+Shift+K** (delete line), which the formatting shortcuts own. `normalizeKeyName`
  compares key names regardless of modifier order (CodeMirror writes `Shift-Mod-k`).
- `src/main.ts`: registers the commands, mounts the toolbar group after the mode switch, and refreshes it (one
  `requestAnimationFrame`, only the DOM that changed) on `ws.onChange` and `ws.onSelection`.

**Shortcuts** (all by `KeyboardEvent.code` for digits; no Ctrl+Alt; none uses `` ` [ ] \ ``)

| Command | Shortcut | | Command | Shortcut |
|---|---|---|---|---|
| Bold | Ctrl+B | | Bulleted list | Ctrl+Shift+8 |
| Italic | Ctrl+I | | Numbered list | Ctrl+Shift+7 |
| Strikethrough | Ctrl+Shift+X | | Task list | Ctrl+Shift+9 |
| Inline code | Ctrl+Shift+C | | Toggle task | Ctrl+Enter |
| Code block | Ctrl+Shift+K | | Quote | Ctrl+Shift+Q |
| Link | Ctrl+K | | Heading 1 to 6 / Paragraph | Alt+1 to 6 (by code) / Alt+0 (by the typed "0": on a Hungarian layout that key has code Backquote and Digit0 types "ö") (2026-12-01: was Ctrl+Shift+1 to 6 / 0; moved in S08, S08-03: on a Hungarian layout Ctrl+Shift+3 types "+" = zoom in) |

Rule, Insert table, Standardize table and Standardize all tables have no shortcut. Command ids: `format.bold`, `.italic`,
`.strike`, `.code`, `.codeBlock`, `.link`, `.paragraph`, `.heading1` to `.heading6`, `.bullet`, `.numbered`, `.task`,
`.toggleTask`, `.quote`, `.rule`, and `table.insert` (3 x 3), `table.standardize`, `table.standardizeAll`.
`src/core/shortcuts.test.ts` fails on a duplicate across `main.ts` and the formatting table, on Ctrl+Alt and forbidden keys,
and on any formatting shortcut that CodeMirror's own keymap still binds.

**Toolbar layout (S04-07 decided: the mode switch stays left, the formatting group follows it)**
- Order: app menu, outline toggle, mode switch, a thin divider, then Heading dropdown, Bold, Italic, Strikethrough, Inline
  code, Code block, Link | Bulleted, Numbered, Task, Quote | Table dropdown, Rule, and `…` when something overflows.
  The active mode button keeps its accent background (unchanged); pressed formatting buttons use the same accent look.
- The Heading button shows the level of the cursor's heading next to its icon (`H` icon plus `2`) and is pressed in a heading.
  Pressed look also for bold, italic, strikethrough, inline code, link, bulleted, numbered, task, quote.
- **Narrow window, decision: overflow, never wrap.** The group never wraps. `relayout()` measures all buttons and hides the ones
  that do not fit from the right; they appear in the `…` menu (`#fmt-more`, rows `#fmt-more-<id>`), which also holds the
  heading rows and the table picker if those are hidden. With the mode switch's labels hidden below 760 px (S04) everything
  fits down to about 665 px; at the window's minimum of 640 px the Table button and the Rule move to the `…` menu (spec
  said 700 px, see S07-01). The measurement runs from a `ResizeObserver` and when the heading label's width changes.
- Buttons and the popups never take the focus: `mousedown` is cancelled on the bar and on the popups (except in the custom-size
  number fields), so the editor keeps its focus and selection. A click calls `view.focus()` and then runs the command.
- Ids for tests: `#format-bar #fmt-heading #fmt-bold #fmt-italic #fmt-strike #fmt-code #fmt-codeblock #fmt-link #fmt-bullet
  #fmt-numbered #fmt-task #fmt-quote #fmt-table #fmt-rule #fmt-more`, menus `#fmt-heading-menu #fmt-table-menu #fmt-more-menu`,
  `.tp-cell[data-cols][data-rows]`, `#tp-custom-cols #tp-custom-rows #tp-custom-insert`, `#fmt-standardize
  #fmt-standardize-all`, `.fmt-level`, `.fmt-hidden`.

**Behaviour decisions (inside the spec's room)**
- **Inline** (bold, italic, strikethrough): leading and trailing blanks of a selection stay outside the markers. Detection of
  existing markers is by runs of the marker character just inside or just outside the selection: an italic run counts only
  when its length is odd, so `**x**` is bold but not italic and `***x***` is both; `_`/`__` count as italic/bold when removing.
  An empty selection inside a word that is bold removes the markers; elsewhere it inserts the empty pair with the cursor between.
- **Inline code**: the fence is one backtick longer than the longest run inside; a text that starts or ends with a backtick gets one
  blank of padding on each side (removed again on toggle).
- **Link**: inside a link, the command removes the link (the label stays; an empty label gives the URL as text). A selected URL
  (`http(s)://`, `www.`, `mailto:` and other schemes) becomes `[](url)` with the cursor in the brackets. An empty selection inserts
  `[](url)` with `url` selected.
- **Code block**: wraps the lines of the main selection (blank line: an empty block), cursor right after the opening fence. A
  fence is lengthened if the text contains fences. Inside a block (also with the cursor on a fence line) both fence lines go. Only
  the main selection range is used.
- **Lists**: removing happens when every non-blank selected line already has the type; otherwise every line is converted
  (numbered, bullet or task markers are replaced, a task box is kept for the task type, dropped for the others). Numbering counts
  per indent level. Blank lines inside a multi-line selection are skipped; one blank line gets a marker.
- **Quote**: blank lines inside a multi-line selection get a bare `>` so the quote stays one block; removing takes it away again.
- **Toggle task**: on one line it flips the box; on several lines, if any task is unticked all get ticked, otherwise all get
  unticked; plain list items (bullet or numbered) become `[ ]` tasks; other lines are ignored. An `X` that was unticked is
  restored on the next tick through the document's `TaskMemory` (the same as clicking in the rendered view).
- **Protected lines**: (also see "Formatting inside code" below) line-based commands skip fenced code, indented code, front matter and comment blocks (from the Lezer
  tree). The rule and the table insert are refused there.
- **Horizontal rule / Insert table**: placed on the cursor's line if it is empty, else after it, with a blank line before and
  after. Insert table: cursor in the first header cell; dimensions clamp to 50 columns and 500 rows.
- **Selection after a line command**: a cursor ends after an inserted marker, a selection keeps the marker inside it. Only the
  front of a line is edited (the text after it is untouched), so the cursor inside a line does not move.

**Formatting inside code (S07-11)**
- Decided from the Lezer tree, not from text: `FencedCode` and `CodeBlock` (inclusive of the fence lines), `InlineCode`
  (strictly inside: a cursor right before the opening or after the closing backtick is outside the span).
- `codeContext(state)` looks at both ends of the main selection (a range ending at a line start does not count that line):
  `block` (both ends in the same code block), `inline` (both in the same span), `partial` (one end in code, the other outside, or in a
  different code), `none`. A code block wholly inside a range whose ends are in text is `none`: the range is formatted and the
  code is skipped.
- `codeBlocker(state)(commandId)` is the one decision. Disabled: every formatting and insert command (bold, italic, strikethrough,
  link, headings, lists, task, toggle task, quote, rule, table insert and both standardize commands). Enabled: only *Code block* in
  a block, only *Inline code* in a span. Not available inside inline code: *Code block*; not in a block: *Inline code*.
- **Partly overlapping code** (decision): everything is disabled, except *Code block* when the cursor end (the head) is in a fenced
  block (it removes the fences). If the head is in the text and the anchor in the fence, the fence would be wrapped, so it stays disabled.
- Buttons and menu rows show disabled with the title "Not available inside code"; shortcuts and the picker do nothing and their
  keys are still swallowed (like every disabled command). The Code block button shows pressed inside a block.
- *Code block* in an indented block removes the indent (up to 4 spaces or a tab per line), so it turns back into text.
- *Inline code* with the cursor or selection inside a span removes that span's own backticks (found by the tree, padded spans too).
- Defence in depth: the pure inline commands also skip every selection range that is in code (with several cursors the other
  ranges are still formatted).

**Selection over several blocks (S07-10)**
- An inline command over a multi-line selection works per block: one piece for each paragraph (soft-wrapped lines stay one piece, so
  `one` / `two` on two lines becomes `**one` / `two**`), list or task item, quote paragraph and heading, each without its `- `, `1. `,
  `[ ] `, `> ` or `# ` prefix. Blank lines, bare list markers, rules, setext underlines, code, front matter, comments, HTML and
  tables are skipped. Blanks around a piece stay outside the markers.
- Toggling: when every piece already has the markers they come off everywhere; otherwise the markers go on the pieces that lack
  them (so `**a**` and `b` give `**a**` and `**b**`).
- Applies to bold, italic, strikethrough, inline code and link (a link per piece with the `url` placeholder; the first one is selected).
- The selection afterwards takes in the first opening and last closing marker, so the same command or shortcut toggles it off again.
- One transaction, one undo step.

**Table standardizing (`tables.ts`)**
- Cells are split with the same rule as Lezer's GFM table parser (an unescaped `|` ends a cell, even inside a code span; `\|` does
  not), so what the renderer sees as a cell is what gets aligned. Cell text is kept byte for byte.
- Width rule: **one column per code point, two for East Asian wide and fullwidth characters (Hangul, CJK, kana, fullwidth
  forms, emoji blocks), none for combining marks U+0300 to U+036F** (a decomposed accent shares its letter's column; the spec
  said "code points", this is the one deviation; precomposed Hungarian letters count 1). Minimum column width is 3 (`---`).
- Output: `| cell |` rows, one space of padding, header cells padded by the column's alignment, separator row `:---`, `:---:`,
  `---:` or `---` filled to the column width. A column that exists only in a longer row gets alignment `none` and an empty
  header cell; short rows are filled with empty cells.
- Tables inside lists or quotes (a `Table` node whose parent is not the document) are skipped: the line prefix is not ours to rewrite.
- A table that is already standard produces no transaction at all (no dirty marker; e2e test 6 checks this).
- Fixture `tests/fixtures/tables.standard.md` is `tables.md` standardized (unit test and e2e test 6 compare byte for byte).

**Deviations**
- Narrow-window test runs at 640 px, not 700 px: the group fits at 700 px (S07-01).
- Code block, rule and table insert use the main selection range only; the other commands apply to every range.
- Combining marks have width 0 in tables (see above).
- Formatting shortcuts are disabled while a text field has the focus (find bar, outline filter, the table picker's number fields), so
  Ctrl+B in the find bar does nothing (the key is still swallowed, like every disabled command's key).

**Gotchas for later steps**
- CodeMirror's `defaultKeymap` is only used through `editorKeymap` in `createEditor.ts`; bind new editor shortcuts there and
  add them to `FORMAT_COMMANDS` or `main.ts` so `shortcuts.test.ts` sees them. It reads the shortcuts of `main.ts` with a regex
  on `shortcut: "..."` and `altShortcuts: [...]`, so keep that spelling when registering commands.
- `formattingBlocker(hasDoc, mode)` is the one place that decides when formatting is off; S09's palette should use the commands'
  `enabled`, which calls the same function plus `codeBlocker(state)(commandId)` (formatting.ts) for the code rule; `FormatHost.enabled` takes the command id.
- The toolbar group is built once and refreshed by `sync()` (cheap, guarded by a per-button key); it needs the commands to
  be registered before `mountFormatToolbar` (it reads their shortcuts for the tooltips).
- Popups (`.fmt-popup`) are appended to `document.body` with `position: fixed`, so the toolbar does not clip them.
- Scripts that rewrite source files with Python on Windows turn LF into CRLF (text mode); the repo wants LF. Strip with `sed -i 's/\r$//'`.
  Backslash sequences in heredocs were mangled again (as in S03, S04): use the editor tools for source files.
- Typing in the 2 MB document: unchanged in the earlier suites (S03 p90 32 ms, S04 Split 40 ms, S06 with the outline 40 ms); the
  toolbar refresh is one `requestAnimationFrame` per burst and a Lezer `resolveInner`.

**Dependencies added:** none. Lucide icons used: `Bold`, `Italic`, `Strikethrough`, `Braces`, `SquareCode`, `Link`, `Heading`,
`List`, `ListOrdered`, `ListTodo`, `Quote`, `Table`, `Minus`, `Ellipsis`, `ChevronDown` (all new except `ChevronDown`).

**Manual checks for the user (§4.3 and more)**
- On a real Hungarian keyboard: Ctrl+Shift+C, Ctrl+Shift+Q, Ctrl+Shift+K, Ctrl+Shift+X, Ctrl+K, Ctrl+B, Ctrl+I, Ctrl+Enter
  and Alt+0 to 6 (headings, moved from Ctrl+Shift in S08) and Ctrl+Shift+7 to 9 reach MdTiger (WebView2 may keep some for itself, see S07-02).
- Formatting feels predictable on real documents: selection after each command, line starts, inside nested lists.
- The toolbar at the window's minimum width and at a width where only some buttons overflow.
- Insert a table with the picker and with Custom; standardize one table and all tables on a real document; Hungarian text and a
  table with wide characters line up in the monospace source.
- Undo after each command is one step.
- Inside a fenced block, an indented block and an inline code span: the buttons are off, Ctrl+B and the others do nothing, the code toggle works.
- Bold over a selection of several paragraphs, list items and quotes gives valid Markdown, and the same shortcut takes it off again.

## 7. Open issues

| ID | Status | Issue | Resolution |
|---|---|---|---|
| S07-01 | Decided | The spec expects the `…` overflow menu at a window width of 700 px. With 28 px buttons and the mode labels already hidden below 760 px, everything still fits down to about 665 px; the first things to move are the Table button and the Rule, at the 640 px window minimum. | Accept: no overflow at 700 px is better than an early one. The e2e test uses 640 px. |
| S07-02 | Decided | Some Ctrl+Shift+letter combinations are browser accelerators (Chrome: Ctrl+Shift+C opens the element picker, Ctrl+Shift+Q quits, Ctrl+Shift+K and Ctrl+Shift+X are used by Firefox). Our handler cancels the key event, and the tests prove MdTiger gets them over CDP, but a real keyboard may differ (as S02-06, S06-08). | **Confirmed by the user (2026-12-01):** Ctrl+Shift+C, Q, K and X reach MdTiger on a real keyboard. |
| S07-03 | Decided | Bold, italic and strikethrough find existing markers by text (marker runs next to or inside the selection). A selection that spans two separate emphasized pieces (`*a* and *b*`) is read as one italic piece. | Accept (rare); a syntax-tree based check can replace it if it bothers. |
| S07-04 | Decided | Tables inside lists and block quotes are not standardized. | Accept for phase 1; they are rare and the prefix handling is easy to get wrong. |
| S07-05 | Decided | Code block, rule and table insert act on the main selection range only, not on every range of a multi-selection. | Accept. |
| S07-06 | Decided | CodeMirror's Ctrl+I (select parent syntax), Ctrl+Enter (insert blank line below) and Ctrl+Shift+K (delete line) are gone from the editor. | Accept; S09's command palette can offer "Delete line" and "Insert blank line" under other shortcuts if wanted. |
| S07-07 | Decided | Formatting shortcuts do nothing while a text field has the focus (find bar, outline filter, picker fields), and their keys are still swallowed. | Accept (the other disabled commands behave the same). |
| S07-08 | Decided | Setext headings (`Title` over `====`) are read by the state (heading level shown) but the heading commands only add or remove ATX `#` markers. | Accept. |
| S07-09 | Decided | Table width counts combining marks as 0, which differs from the spec's "code points". | Accept; it only matters for decomposed accents. |
| S07-10 | Done | Inline commands did not look at line breaks: bold over a selection that spans paragraphs wrapped the whole text in one pair of markers (invalid Markdown across blocks). | Fixed after the first verification: a multi-line selection is cut into one piece per paragraph, list item, quote paragraph or heading (see §6, "Selection over several blocks"). Unit tests cover each case. |
| S07-11 | Done | Formatting buttons and shortcuts were enabled inside code, and bold, italic, strikethrough and link inserted markers into it. | New rule: inside a fenced or indented code block, or inside an inline code span, every formatting and insert command is disabled except the matching code toggle (see §6, "Formatting inside code"). Unit tests and e2e test 8 cover it. |
