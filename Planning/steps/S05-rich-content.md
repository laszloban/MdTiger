# S05 – Rich content: code blocks, Mermaid, images, links, checkboxes

| | |
|---|---|
| **Depends on** | S04 |
| **Requirements** | FR-CODE-01 … FR-CODE-05, FR-CODE-08, FR-MERMAID-01 … FR-MERMAID-04 (theme switching itself is S08), FR-LINK-01, FR-LINK-02, FR-LINK-05, FR-EDIT-10 |
| **Spike reference** | `spike/frontend/src/highlight.ts`, `spike/frontend/src/mermaid.ts`, `spike/frontend/src/main.ts` sections *rendered-view interaction* (`copyPlain`, `followLink`, `retryImages`, checkbox toggle); `spike/tests/shell-checks.mjs` checks S2, S4, S5 |

## 1. Goal

Everything in the rendered view that the user interacts with: code blocks
that highlight, select and copy as plain text; Mermaid diagrams; local and
remote images; working links; and task checkboxes that change exactly one
character of the source.

## 2. Scope

**In:** code-block rendering and highlighting, copy button, plain-text copy
rule, language label, horizontal scrolling; Mermaid rendering, errors and
source toggle; images (relative, absolute, remote) with placeholders; link
handling in Rendered and Source mode; clickable checkboxes.

**Out:** back/forward history (S11), retrying images after resume (S10),
Mermaid dark theme switching (S08: but read the theme from a function S08
can change), print (S11).

## 3. Design and tasks

### 3.1 Code blocks (`src/render/code.ts`)

- Fenced and indented code render as `<pre><code>` with the raw text.
  Highlighting uses the same Lezer parsers as the editor
  (`@codemirror/language-data`, `highlightTree` + `classHighlighter`),
  lazily: only when the block comes within 1000 px of the viewport
  (IntersectionObserver, spike `highlight.ts`). Unknown languages stay
  plain monospace (FR-CODE-01). Check that every language in FR-CODE-01 is
  covered; INI/TOML and Dockerfile may need legacy modes.
- **Language label** (FR-CODE-04): small, top-right, muted.
- **Copy button** (FR-CODE-03): appears on hover and on keyboard focus
  inside the block, in the top-right corner (next to the label), doesn't
  cover text in a way that blocks selection. Copies the raw code (no fence
  lines, no language tag, original line breaks and indentation) as plain
  text, then shows "Copied" for ~1.5 s.
- **Plain-text rule** (FR-CODE-08): a `copy` event handler on the rendered
  view. If the selection lies within one code block, put only `text/plain`
  on the clipboard: the selected text with `\n` line breaks (see S05-01).
  A selection that starts in a paragraph and runs into a code block is
  copied by the browser default for now (FR-EXPORT-03 is later), but must
  still keep the code's line breaks.
- Long lines scroll horizontally inside the block (FR-CODE-05). Setting
  `code.wrap` (default `false`) wraps them instead.
- Selecting text in code blocks works with mouse and keyboard, partially
  and fully (FR-CODE-02); nothing (copy button, label) is included in a
  selection (`user-select: none` on the chrome).

### 3.2 Mermaid (`src/render/mermaid.ts`)

- Load the Mermaid bundle lazily on the first ` ```mermaid ` block, never at
  startup. Render each diagram when it comes near the viewport.
- Theme comes from `currentMermaidTheme()` (returns `"default"` now; S08
  wires it to the app theme and re-renders on change).
- `securityLevel: "strict"`.
- A syntax error shows the error message and the source in a styled box;
  other diagrams and the rest of the document still render
  (FR-MERMAID-02).
- A toggle button (next to copy) switches between diagram and source; the
  copy button copies the Mermaid source (FR-MERMAID-03).
- Diagrams in a re-rendered block (S04 incremental rendering) are only
  re-rendered when their source changed (cache SVG by source text + theme).

### 3.3 Images (`src/render/images.ts`)

- Relative and absolute local paths resolve against the document
  (`resolvePath`) and load through Tauri's asset protocol
  (`convertFileSrc`); the asset scope must allow any local path the user
  opens (as in the spike).
- Remote `http(s)` images load natively (decision Q5). While loading and on
  failure, show a placeholder with the alt text and URL; failures are
  logged at `info`, never shown as errors. Keep a list of failed images so
  S10 can retry them.
- Never block rendering on images; set `loading="lazy"` and
  `decoding="async"`.
- The Markdown source is never changed.

### 3.4 Links (`src/render/links.ts`)

| Target | Action |
|---|---|
| `#anchor` | Scroll to the heading with that id in the active view(s). |
| Relative `.md` / `.markdown` (with optional `#anchor`) | Open in a tab (or switch to it), then jump to the anchor. |
| `http(s)`, `mailto:` | Default browser / mail app via the opener plugin. |
| Other local file | Open with the OS default app (opener plugin). |
| Missing local file | Status hint "File not found: …", no dialog. |

- Rendered mode: plain click follows. Source mode: Ctrl+click on a link in
  the editor follows (FR-LINK-02); the pointer shows a hand while Ctrl is
  held over a link.
- Link targets show in the status bar on hover.

### 3.5 Task checkboxes (`src/render/tasks.ts`)

Port the spike toggle (FR-EDIT-10): the checkbox carries the source offset
of the `[ ]` marker; a click dispatches one transaction replacing exactly
that one character (` ` ↔ `x`, keeping `X` if it was `X` before; untick
`X` → ` `, re-tick → `X` again by remembering the case per position until
the next save, as the spike did). One undo step; the document becomes
dirty; scroll position and outline stay put; the checkbox reflects the new
state immediately (optimistic), before the debounced re-render.

Works in Rendered and Split mode, including nested and numbered task items
(`1. [ ] item`).

## 4. Tests

### 4.1 Unit

- Code copy text for fenced, indented, tilde-fenced and nested-in-list
  blocks equals the raw content (no fences, indentation of the list
  container removed correctly).
- Checkbox toggle transaction: changes exactly one character for `- [ ]`,
  `* [x]`, `1. [X]`, nested items; case handling as described.
- Link classification: anchor, relative md with anchor, http, mailto,
  other file, Windows absolute path, UNC path.

### 4.2 End to end (`tests/e2e/s05-rich-content.test.mjs`)

Port the spike's S2, S4 and S5 checks and add:

1. Select part of a code block with real mouse drag → Ctrl+C (real key
   event) → clipboard has only `text/plain`, with line breaks and
   indentation intact.
2. Select from a paragraph into a code block → copy works, code line breaks
   kept.
3. Copy button: hidden until hover, copies raw code without fences, plain
   text only, shows "Copied".
4. Highlighting: blocks near the top are highlighted within 1 s; a block
   far below is not highlighted until scrolled near.
5. Mermaid: valid diagrams render as SVG; a broken one shows its error and
   the next diagram still renders; the toggle shows the source; Mermaid is
   not loaded for a document without diagrams (check that no Mermaid chunk
   was requested).
6. Images: relative SVG and PNG fixtures show (natural width > 0); a remote
   image URL pointing to an unreachable host shows the placeholder.
7. Links: `#anchor` scrolls; relative `other.md#section` opens a tab at the
   section; `https://example.com` calls the opener (in test mode the opener
   is replaced by a recorder in `window.__mdtiger`, so no browser opens).
8. Checkbox: tick → file bytes after save differ in exactly one byte;
   untick → identical to the original; Ctrl+Z after a tick restores it;
   `[X]` keeps its case.
9. Earlier suites still pass.

### 4.3 Manual

- Paste copied code into **Word, Outlook and Teams**: unformatted, original
  whitespace, no colors or background (carried over from the spike's manual
  list).
- Hover a code block: the copy button doesn't get in the way of selecting
  the first line.

## 5. Done when

All tests pass with `npm run check`, manual checks done, open issues listed.

## 6. Implementation notes

**Result:** `npm run check` passes: typecheck, 150 Vitest tests (55 new in `src/render/rich.test.ts`, the two
S04 snapshots regenerated, three S04 assertions adapted), 17 `cargo test` tests, release build and 54
end-to-end tests (9 S01, 14 S02, 10 S03, 10 S04, 11 S05). The full end-to-end run passed three times in a row,
including S04's 2 MB typing-performance test (it passed on this machine; S04's own pending check on the user's
local machine stays open). The manual checks (§4.3) are left to the user.
**Verified by the user (2026-11-30):** pasting copied code into Word, Outlook and
Teams gives plain text with the original whitespace (S05-01 confirmed).

**What was built**
- `src/render/rich.ts`: `RichContent`, one per `RenderedView` (`doc.rich`). It decorates the elements a render
  creates and owns the click, copy, keydown and hover handlers of the rendered pane. `RenderedView` got an
  `onElements(els)` hook (called after the DOM is updated: all top-level elements after a full render, only the
  fresh ones after an incremental render) and `elementById(id)`. S04's inert link handler is gone: the view only
  prevents navigation, `RichContent` follows the link.
- **Code blocks** (`src/render/code.ts`): the renderer emits `div.code-block[data-from][data-to][data-lang] > pre >
  code` (S04 had a bare `pre`). The language label and the copy button (`.code-chrome`) are added by `addChrome`
  after rendering, so they also work for code inside sanitised HTML groups (DOMPurify forbids `button`). The button is
  `opacity: 0` until the block is hovered or has keyboard focus inside it; label and button are `user-select: none`.
  Highlighting uses the editor's own Lezer parsers (`@codemirror/language-data`, `classHighlighter`) through an
  `IntersectionObserver` with a 1000 px margin; unknown languages stay plain. Tags the language data does not know get
  aliases (`ps1`, `pwsh`, `cs`, `c#`, `docker`, `ini`, `conf`, `patch`, `console`) and a file-extension fallback (`md`,
  `yml`, `toml`); a unit test checks that every language of FR-CODE-01 loads a parser. Long lines scroll
  (`overflow-x: auto`); the new setting `code.wrap` (default `false`) puts the class `code-wrap` on `<html>`.
- **Plain-text rule (FR-CODE-08):** a `copy` handler on the rendered pane. If the selection lies inside one code block
  (also when it only touches the block's edge, as after a triple click), only `text/plain` goes on the clipboard,
  clamped to the `pre` so label and button never come along. The copy button uses `navigator.clipboard.writeText`
  (plain text only). A selection from a paragraph into a code block is left to the browser default; the e2e test shows
  its plain text keeps the code's line breaks and contains neither the label nor the button text.
- **The raw text of a block** is built from the Lezer `CodeText` nodes, not sliced from the source. This removes list
  indentation and `>` markers, strips a fence's own indent (GFM) and keeps blank lines (at the start, inside, before the
  closing fence). S04's slice version left the container indentation in nested blocks.
- **Mermaid** (`src/render/mermaid.ts`): the renderer emits `div.mermaid-block[data-state=pending]`; the chrome adds
  the toggle ("Source" / "Diagram"), copy, label, an error box and a diagram area. Mermaid 12 is `import()`ed when the
  first diagram comes near the viewport (same observer and margin), never otherwise. `securityLevel: "strict"`,
  `suppressErrorRendering`. Renders run one after the other (Mermaid keeps global state). The SVG is cached by theme and
  source (200 entries). A syntax error shows `Mermaid error: …` plus the source, and the other diagrams still render.
  `data-state` is `pending | rendering | done | error`; `data-show=source` is the toggle. S08 hooks:
  `setMermaidThemeSource(fn)` and `doc.rich.rerenderDiagrams()`.
- **Images** (`src/render/images.ts`): `ImageLoader` turns each `.image-placeholder` into a wrapper with the label (alt
  text and URL) and a real `<img loading="lazy" decoding="async">`. Local paths (relative, `C:\…`, `\\server\…`,
  `file:` URLs, `%20`-encoded) resolve against the document and load through `convertFileSrc` (asset protocol enabled
  with scope `**`, `protocol-asset` feature). `http(s)` and `data:image/` load as they are. While loading and on failure
  the dashed placeholder with `alt (URL)` shows; failures are logged at `info` and kept in `rich.images.failed`
  (`retryFailed()` is ready for S10). Other schemes, and relative paths in an unsaved document, keep the placeholder.
- **Links** (`src/render/links.ts`, `src/editor/linkClick.ts`): `classifyLink(href, docPath)` is pure
  (`anchor | markdown | external | file | none`); `followLink` acts through small dependencies. In Rendered and Split a
  plain click follows; in Source, Ctrl+click on a link, image or bare URL (reference links too) follows, with a hand
  cursor (`.cm-ctrl-link`) while Ctrl is held. Hovering a link shows its target in the status bar. Anchors jump in the
  shown view(s) through the new `Panes.jumpTo(doc, pos)`; `.md` links open or switch to the tab, then jump once the tab
  switch has settled (two frames). A missing file gives the hint `File not found: …`. The Host got `fileUrl`,
  `openUrl`, `openPath` (Tauri: `tauri-plugin-opener`, capability `opener:allow-open-url` and `opener:allow-open-path`
  for `**`). In test mode `main.ts` replaces the opener by a recorder (`__mdtiger.opened`, entries `{kind: "url" |
  "path", target}`), so no browser or program starts.
- **Checkboxes** (`src/render/tasks.ts`): the renderer's `input.task-box` is no longer `disabled`; its `data-from` is the
  `[` of the marker. A click lets the browser tick the box (optimistic) and dispatches one transaction replacing the
  single character (`userEvent: "input.toggle-task"`). `TaskMemory` (`doc.tasks`) remembers `X` vs `x` per position,
  maps the positions through edits and is cleared on save. If the source at the offset is not a marker (stale
  rendering) nothing changes and the box is put back. After the click the rendered pane takes the focus and handles
  Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z itself (undo and redo on the hidden source editor); without this a checkbox click
  would not be undoable in Rendered mode. Works in Rendered and Split, for nested and numbered items.
- Settings: `code.wrap`. Workspace dependencies: `attachRendered`, `followLink`. Handles for tests: `.code-block`,
  `.code-chrome`, `.copy-btn`, `.code-lang`, `.mermaid-block`, `.mermaid-toggle`, `.mermaid-error`, `.mermaid-svg`,
  `.image-placeholder` (`.image-loaded`, `.image-failed`, `.image-label`, `img.md-image`), `__mdtiger.opened`,
  `__mdtiger.mermaidLoaded()`.
- New fixtures: `tests/fixtures/rich.md`, `linked.md`, `images/dot.png`. `tests/e2e/lib/app.mjs` got `key(combo,
  {commands})`, `clickAt`, `moveTo`, `dragPoints`.

**Deviations and decisions**
- **Links to programs and scripts are not opened.** A link whose target is an `.exe`, `.bat`, `.cmd`, `.ps1`, `.lnk`,
  `.js`, … (list in `links.ts`) only gives the hint "Not opened: … is a program or script". The spec says "other local
  file: open with the OS default app"; without this rule one click in a downloaded document could start a program.
  Raised as S05-02.
- **Code blocks are a `div.code-block` wrapper** around the `pre`, Mermaid blocks a `div.mermaid-block` (S04: bare
  `pre`). `data-from`/`data-to` moved to the wrapper; S04's unit tests and snapshots were adapted.
- **`safeUrl` keeps drive-letter paths (`C:\x.md`) and `file:` links.** Before, `C:` looked like a URL scheme and the
  `href` was dropped, so such links could never be followed.
- The red of the Mermaid error box is a literal colour for now (S08 moves the new colours into the theme variables).
- Ctrl+click on `#anchor` in Source mode renders the hidden rendered pane once (`renderNow`) to find the heading:
  instant for normal documents, one full render on a huge one.

**Gotchas for later steps**
- Post-processing hook: `RenderedView.onElements`. Every decoration is idempotent (`data-chrome`, `data-img`,
  `data-hl`), because kept elements of an incremental render are the same nodes.
- A tab's rendered DOM is detached while the tab is inactive; the `IntersectionObserver`s (root = the scroller) deliver
  again when the pane is attached, so highlighting and Mermaid catch up when the tab is shown.
- Highlighting rewrites `code.innerHTML`; the text content never changes, so copying, offsets and the plain-text rule
  stay valid. S11's find in Rendered must search `textContent`, not the HTML.
- `.code-block` is the element for the block's source range; its children carry no `data-from`, so `elementAt(pos)`
  returns the block.
- An anchor jump only puts the heading at the top of the pane if enough content follows it (no overscroll): S05-04.
- E2E timing: after `scrollIntoView` in Split mode, or right after a tab switch, wait about 700 ms before clicking by
  coordinates: the scroll sync and the tab's position restore move the page once more.
- CDP key events do not run editing commands: Ctrl+C in a test needs `app.key("Ctrl+C", { commands: ["copy"] })`.
- Do not write backslashes through a shell heredoc in this environment: `[\\/]` became `[\/]` once. Use the editor tools
  for source files.
- Measured for S05-01: after the copy button, the Windows clipboard holds the text with `CR LF` line breaks (the
  WebView converts the `\n` of `text/plain`); the e2e helper normalises them back to `\n`.

**S04 bug fixed during S05 (found in manual testing)**
- A document with CRLF line endings rendered as garbage in Rendered and Split mode (headings and paragraphs cut at
  the wrong places). `RenderedView.renderNow` read the text with `state.sliceDoc()`, which joins lines with the
  state's line separator (CRLF) and so is longer than the document positions the syntax tree uses. Every block
  offset drifted by one character per line. Fixed in `src/render/view.ts` by using `state.doc.toString()`, whose
  length equals the positions. Covered by a unit test that renders the same text with LF and with CRLF and expects
  identical output (`src/render/rich.test.ts`).
- Other copy and paste findings from the manual test, all outside S05: rich-text copy from the rendered view (font
  size, a table whose first line is bold turning the whole paste bold) is FR-EXPORT-03; themes, and so Mermaid in the
  dark theme, are S08 (see S05-07). Copying a diagram gives its source on purpose (FR-MERMAID-03).

**Dependencies added**
- npm runtime: `mermaid` (12.4.0; lazy chunks, `dist/` is about 8 MB now, none of it loaded at startup),
  `@tauri-apps/plugin-opener`.
- Rust: `tauri-plugin-opener`; `tauri` feature `protocol-asset`.
- No new Lucide icons (the buttons are text: "Copy", "Source").

## 7. Open issues

| ID | Issue | Proposal |
|---|---|---|
| S05-01 | Line breaks in copied code: `\n` or `\r\n` on Windows? | **Decided (2026-11-30):** **Keep `\n`.** Measured: the WebView already turns it into `CR LF` on the Windows clipboard, so Word, Outlook and Teams get native line breaks and nothing extra is needed. Confirm in the manual paste test; only if a paste shows doubled or missing breaks, convert explicitly in `copyPlain` and `onCopyEvent`. |
| S05-02 | Links to programs and scripts (`.exe`, `.bat`, `.ps1`, `.lnk`, …) are refused with a hint instead of opened (deviation from FR-LINK-02's "other local files open with the default app"). | **Decided (2026-11-30):** Keep: a click in a downloaded document must not start a program. If the user wants them, ask for confirmation in a dialog instead of refusing. |
| S05-03 | `dist/` grew to about 8 MB with Mermaid 12 (lazy chunks, never loaded without diagrams; the exe is larger by the same amount). | **Decided (2026-11-30):** Accept for phase 1; S12 can decide whether to drop diagram types nobody uses (e.g. the large `elk` layout chunk). |
| S05-04 | An anchor jump cannot put a heading at the top when little content follows it (no overscroll), so the heading ends up lower. | **Decided (2026-11-30):** Add bottom padding to the rendered document (about 60 % of the pane height) in S06 together with the outline jumps. |
| S05-05 | Failed images are kept (`rich.images.failed`, `retryFailed()`), but nothing calls the retry yet. | **Decided (2026-11-30):** S10: call `retryFailed()` of every open document on `online` and on resume (NFR-10). |
| S05-06 | A plain click on a link follows it at once, so link text can only be selected by dragging. | **Decided (2026-11-30):** Accept (as in browsers and in the spec: "clicking it in rendered mode opens it"). |
| S05-07 | Mermaid follows the theme only through `setMermaidThemeSource` and `rerenderDiagrams`, nothing is wired; code highlight colours and the Mermaid error box use the light palette. | **Decided (2026-11-30):** S08 wires both to the app theme (FR-MERMAID-04) and re-renders open documents' diagrams; hidden tabs re-render when shown. |
