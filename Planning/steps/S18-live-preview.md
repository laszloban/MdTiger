# S18 – Live preview

| | |
|---|---|
| **Depends on** | S13–S17 (phase 2); builds on the NFR-09 groundwork of S03 (`src/editor/livePreview.ts`) and the renderer of S04/S05 |
| **Requirements** | FR-EDIT-04 (live preview, Zettlr-like), NFR-09 (room for live preview: (a) widgets in the editor, (b) one parser, (c) the source is the only truth), §7.1 Q2; FR-EDIT-05 (the mode switch), FR-EDIT-10 (task checkboxes "in (later) Live preview") |
| **Spike reference** | `spike/frontend/src/livePreview.ts` (already ported in S03) |

## 1. Goal

Edit in a view that looks rendered. The line or block under the cursor shows
its Markdown; everything else is drawn rendered in place: headings without
`#`, emphasis without `*`, links as link text, images, task checkboxes, list
bullets, quotes, rules, and as whole blocks the code blocks, tables, Mermaid
diagrams, math (S13) and alerts (S14). Typing, undo, find, folding, the
outline, the formatting toolbar and the clipboard work exactly as in Source,
because it **is** the Source editor with decorations on top.

## 2. Scope

**In:** a fourth view mode **Live** (per tab, in the mode switch, the palette
and the default-mode setting), the decoration extension (inline marks and
block widgets), the rules for which text shows raw, the keyboard and mouse
rules for entering a rendered block, live-mode typography, and the lazy
loading of all of it.

**Out (scope cut of this step, see §7):** rendering raw HTML blocks and
`<details>` groups in place (they stay raw Markdown, which is safe and
editable), front matter (stays raw), footnote definitions and reference-style
link definitions (raw), tables, code and math nested inside lists or quotes
(drawn as raw text with the inline rules; only top-level blocks become
widgets), editing a table cell inside the rendered table (the table shows raw
while the cursor is in it, and the S07/S17 table tools work on that), heading
folding chevrons in the gutter (folding works through the commands and the
outline as in Source).

### 2.1 Decision: a fourth mode, not an option of Source

Live preview is a **fourth mode** ("Live", Ctrl+4), not a switch inside
Source mode. Reasons:

- FR-EDIT-04 calls it a mode, and FR-EDIT-05 says every mode is one click or
  keystroke away with its button visibly pressed. A hidden option of Source
  would make the current view ambiguous ("Source" pressed while the text looks
  rendered).
- The mode is per tab and is already stored in the session, the "last used
  mode" and `defaultMode`; an option would need a second per-tab state with
  the same plumbing.
- Internally it costs little: Live shows the same CodeMirror view as Source
  (the same `doc.view`, the same `EditorState`, the same history); the panes
  only add a compartment with the live-preview extension while a tab is in
  Live. Everything that asks "is the editor shown?" already treats any mode
  other than Rendered alike; "is the rendered pane shown?" becomes a helper
  (`showsRendered`) instead of `mode !== "source"`.

The S03 setting `experimental.livePreview` is removed (an old value in
`settings.json` is ignored and kept, as for any unknown key).

## 3. Design and tasks

### 3.1 Mode plumbing

- `Mode` gains `"live"`; `showsRendered(mode)` and `showsEditor(mode)` in
  `core/doc.ts` replace the scattered `mode !== "source"` / `!== "rendered"`
  checks (find, clipboard, width switch, print source, panes).
- Mode switch: a fourth button "Live" (Lucide `PenLine`), command `view.live`,
  shortcut **Ctrl+4** (physical key, like Ctrl+1…3). `defaultMode` accepts
  `live`; the settings panel lists it; the session and the "last mode" keep it.
  Ctrl+N from `live` stays `live`.
- Panes: Live lays out like Source (`#workarea[data-mode="live"]`); the
  rendered pane stays inactive (not rendered, no cost). On entering Live the
  panes call `setLivePreview(view, true)`, on leaving `false`; both are
  idempotent and re-applied on every workspace change (a reload replaces the
  editor state, which resets compartments).
- Find in Live searches the source (it is the source editor); a match inside
  a rendered block puts the cursor there, which reveals the block's Markdown.
  Formatting, the table tools, Ctrl+click on links, the outline, folding,
  undo and the S15 clipboard need no change.

### 3.2 The extension (`src/editor/livePreview.ts`, loaded lazily)

Loaded with a dynamic `import()` the first time a tab enters Live; the
startup bundle only gets the compartment and the switch (NFR-01, phase-2
budget).

**What shows raw.** A line shows its Markdown when a selection range touches
it (the cursor's line, every line of a multi-line selection). A block widget
(below) shows its Markdown while a selection range touches the block, so the
whole table or code block is raw while the cursor is in it.

**Inline layer (ViewPlugin, visible ranges only).** Walks the syntax tree
over `view.visibleRanges` and, on lines that do not show raw:

| Markdown | Drawn as |
|---|---|
| ATX heading | `#` marks hidden; the line gets heading size and weight (`lp-h1`…`lp-h6`), also while raw. Setext: the text line gets the heading style, the underline is hidden. |
| `*em*`, `**strong**`, `~~del~~` | marks hidden (the highlighter already styles the text) |
| `` `code` `` | backticks hidden, monospace with the code background |
| `[text](url)`, `[text][ref]`, `<url>` | only the text, link-coloured; Ctrl+click follows (S05) |
| `![alt](src)` | the image (resolved like the rendered view: relative to the document, `host.fileUrl`), an alt-text box when it fails |
| `$…$` inline math | the typeset formula (MathJax, lazily, cached); the TeX on error |
| `- [ ]` task | a real checkbox; a click toggles the marker in one transaction (FR-EDIT-10, same rules and case memory as the rendered view) |
| `-`, `*`, `+` bullets | a bullet drawn by CSS (no Unicode glyph) |
| `>` quote marks | hidden; the line gets the quote bar (also while raw) |
| `---` rule | a drawn rule |
| `\*` escapes | the backslash hidden |

**Block layer (StateField).** Top-level `FencedCode` / `CodeBlock`
(including Mermaid and ```` ```math ````), `Table`, `BlockMath` and alert
quotes (`> [!NOTE]`, S14) are replaced by one block widget each, unless the
selection touches them. The widget's HTML comes from the **same renderer**
(`renderBlock`, one parser, NFR-09 b), goes through DOMPurify like the rendered
view, and gets the same decoration as there: code chrome and highlighting,
Mermaid (theme-coloured, zoom, copy), math, images inside tables. The widget
compares by its source text, so an edit elsewhere does not redraw it, and
gives CodeMirror a height estimate from its line count, so scrolling a big
document does not jump. Block replacements must come from a state field (a
CodeMirror rule); the field walks only the top-level nodes of the already
parsed tree, does no DOM work, and the widgets' DOM is built only when
CodeMirror draws them (visible range). Lines of a raw (active) block get a
monospace class so a table or code block lines up while it is edited.

**Entering a block.** A click on a block widget puts the cursor at the source
offset of the element clicked (`data-from`, mapped through the widget's
current position), which reveals that block. Buttons inside (Copy, Mermaid
Source/Zoom) keep their own action. ArrowDown on the line above a widget and
ArrowUp on the line below it move into the block (its first or last line)
instead of jumping over it.

**Typography.** In Live the editor uses the body font, size and the
`--render-width` column of the rendered view (the width switch applies:
fixed, tables, full); code, raw blocks and inline code use the mono font.
Colours only as tokens.

### 3.3 Not changed

The renderer, the rendered view, Split, Source and the outline are unchanged.
The Source mode stays exactly as it was (the experimental decorations are
gone from it).

## 4. Tests

### 4.1 Unit (Vitest)

- `livePreview.test.ts`: on an `EditorView` in happy-dom with the extension:
  heading marks hidden off the cursor line and shown on it; emphasis, code,
  link marks; bullets and checkboxes; a checkbox click toggles the source in
  one undo step; a table, a code block and a Mermaid block become widgets and
  show raw when the cursor enters; an edit elsewhere keeps the widget
  (`eq`); ArrowDown/ArrowUp enter a block; a click on a widget places the
  cursor; the extension decorates only visible ranges (big document: only
  lines near the viewport get inline decorations); `setLivePreview` is
  idempotent and the source text never changes by itself.
- Mode plumbing: `showsRendered` / `showsEditor`; state and settings accept
  `live`; `modeForNewDoc("live")`.

### 4.2 End to end (`tests/e2e/s18-live-preview.test.mjs`, Windows)

- Ctrl+4 and the Live button switch the mode; the button stays pressed; the
  session restores Live.
- A fixture with headings, emphasis, a link, an image, a task list, a table, a
  code block, Mermaid and math: in Live the `#` is not visible, the table is a
  rendered `<table>`, the diagram an SVG, the formula an SVG.
- Clicking the table shows its Markdown; typing changes the source; Ctrl+Z
  undoes it; leaving the table renders it again.
- A checkbox click ticks the task in the source (one undo step).
- Find (Ctrl+F) finds text inside a rendered table and reveals it; the outline
  jumps; the formatting toolbar is enabled; Ctrl+B wraps the selection.
- The live-preview chunk is not loaded at startup.

### 4.3 Manual

- Daily editing in Live on a real AI-written document: the cursor never
  jumps, typing feels as fast as Source.
- Light and dark themes; zoom; the three width modes.
- A big document (the perf fixture) scrolls smoothly in Live.
- On the Hungarian layout: Ctrl+4 is a plain key.

## 5. Done when

All tests in §4 pass, earlier suites stay green, `npm run perf` meets the
S10 targets, the startup JavaScript stays within the phase-2 budget, and the
owner has checked §4.3.

## 6. Implementation notes

- **Mode plumbing.** `Mode` has `"live"`; `core/doc.ts` has `MODES`, `isMode`, `showsRendered` and `showsEditor`, used by
  the state file, the session restore and every place that asked `mode !== "source"` (panes, find, clipboard, print
  position, link jumps). `view.live` (Ctrl+4, Lucide `PenLine`) is registered right after `view.split`, so the README
  shortcut table gets one row (edited by hand: `tools/shortcuts-md.mjs` needs the Windows exe). The width switch stays
  enabled in Live (`mode !== "source"`), and the full-width rule in `appearance.ts` also lifts the Live column's limit.
  Messages that said "Switch to Source or Split" now name Live too (formatting blocker, TeX help Insert); the S07 and S09
  e2e suites were updated to match. The S03 setting `experimental.livePreview` is gone; the S03 e2e test 8 now switches
  to Live instead.
- **Switching.** `createEditor.ts` keeps an empty `liveSlot` compartment in every editor and exports `setLivePreview(view,
  on, deps)`. It is idempotent, checks the compartment's content (not a flag, because a reload or a draft replaces the
  editor state and with it the compartment), and remembers the wanted state per view, so a first load that finishes after
  the tab left Live does not switch it on. `panes.ts` calls it on every workspace change for the active tab.
- **One parser, one renderer.** A block widget renders its own source text with `markdownLanguage.parser.configure(
  lezerMarkdownExtensions)` (the editor's parser configuration) and `renderBlock`, so `data-from` offsets are relative to
  the block; a click adds them to the widget's current position (`posAtDOM`). Raw HTML in a block goes through
  `blockElements` (new in `render/view.ts`), the rendered view's DOMPurify configuration. Code chrome, highlighting,
  Mermaid, math and images are the rendered view's own classes (`Highlighter`, `MermaidRenderer`, `MathRenderer`,
  `ImageLoader`), one set per editor, rooted at the editor's scroller. Theme changes re-render Live diagrams through
  `rerenderLiveDiagrams` (main.ts calls it only if the module is loaded).
- **Performance (NFR-02).** Measured in the dev build in Chromium (browser host) on the 2 MB `big.md`, typing in the middle:
  Source 5.1 to 6.7 ms per keystroke (median), Live first 13.5 ms. Two causes, both fixed:
  1. CodeMirror compares the old and new decoration sets over the whole document after each edit; fresh block widgets
     (about 4,900 in `big.md`) were compared by text. Unchanged blocks now keep their decoration object (mapped through
     the change), and widgets read their text lazily.
  2. The walk over all top-level nodes (about 6 ms). Block widgets are now made only inside a **window** around the
     viewport (60,000 characters each side, a state field moved by the inline plugin when the viewport nears its edge),
     so a block turns into a widget long before it scrolls into view. The inline layer only ever looks at
     `view.visibleRanges`.
  After both: Live 10.2 ms median, 11.8 ms p90 against Source 6.7 / 7.3 ms (same run, same machine, hidden browser pane,
  so absolute numbers are rough). `npm run perf` was **not** run: it drives the Windows exe.
- **CodeMirror rules that shaped the design.** Replacing decorations that span line breaks (block widgets) must come from a
  state field, not a view plugin. Widgets ignore events by default, so the widgets attach their own `mousedown`
  listeners: a press on a block puts the cursor at the clicked element's source; a task checkbox toggles on the press
  (`preventDefault`, so the cursor does not move and the line does not turn raw under the pointer). In jsdom
  `moveVertically` needs layout; the unit test stubs it, and also gives `Range` empty client rects.
- **Bundle.** Startup JavaScript 856,870 bytes: +148 bytes for S18 (phase 2 total +10,286 of 20,000). The extension is the
  lazy chunk `livePreview-*.js` (about 13 kB); Vite now splits a few shared modules into their own preloaded chunks
  (15 startup files instead of 10), which the total already counts.
- **Tests.** Unit: `livePreview.test.ts` (19), plus mode cases in `doc.test.ts`, `settings.test.ts`, `state.test.ts`.
  Vitest 624 (was 602), cargo 67. E2E: `tests/e2e/s18-live-preview.test.mjs` (5 tests, fixture `tests/fixtures/live.md`)
  written but **not run** (Windows only; this session ran on a Mac).
- **Visual check.** The browser host (Vite dev server, Chromium) in light and dark: everything in §3.2, clicking into the
  table, typing and undo, ArrowDown/ArrowUp into and out of blocks, Find into a drawn table, the checkbox, the outline.
  The macOS app (`tauri build --bundles app`, started with `MDTIGER_PROFILE_DIR` on a scratch folder and
  `defaultMode: "live"`) in WKWebView: the document opens in Live; headings, emphasis, inline math, bullets, checkboxes,
  quotes, the alert, the table, the code block, the Mermaid diagram and display math are drawn; an outline click jumps
  to a heading; a click into the table shows its Markdown. No errors in the log.

## 7. Open issues

| ID | Issue | Proposal |
|---|---|---|
| S18-01 | Scope cut: only **top-level** code blocks, tables, display math and alerts become widgets. Inside lists and quotes they stay raw text (with the inline rules). Raw HTML blocks, `<details>` groups, front matter, footnote and link-reference definitions stay raw Markdown. | Accept for 1.1; nested blocks are rare in the AI-written documents MdTiger is for. A later step can render them as widgets of the enclosing list item. |
| S18-02 | Reference-style links (`[text][ref]`) are drawn as link text, and Ctrl+click follows them (S05), but a table or alert drawn as a widget renders on its own, so a reference link *inside* it shows as plain text. | Accept; or give `renderLiveBlock` the document's link references. |
| S18-03 | Revealing a block changes its height (rendered table to raw lines), so the text under the pointer moves after a click into a table or diagram. Zettlr behaves the same. | Accept. |
| S18-04 | A selection that covers several lines shows all of them raw (Ctrl+A shows the whole document raw). This follows the rule "what the selection touches shows raw". | Accept. |
| S18-05 | Typing on the 2 MB document costs about 3.5 ms more per keystroke in Live than in Source (§6), far inside the 50 ms p90 target of S03, but `npm run perf` has no Live case and was not run. | Add a Live typing and scrolling case to `tests/perf/perf.mjs` and run it on the VM before verifying. |
| S18-06 | Clicking a link in Live puts the cursor into it (its Markdown shows); following needs Ctrl+click, as in Source. | Accept: a plain click must be able to edit the link text. |
| S18-07 | Nested list items show their indentation as spaces before the drawn bullet, so nesting is visible but narrower than in the rendered view. | Accept; a later polish can indent with a line decoration. |
| S18-08 | Not checked on Windows at all (WebView2, the e2e suite, `npm run perf`); macOS was checked by eye only (§6). | Run `tests/e2e/s18-live-preview.test.mjs`, the earlier suites (S03, S07, S09 texts changed) and `npm run perf` on the VM. |
