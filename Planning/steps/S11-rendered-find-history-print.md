# S11 – Find in Rendered view, link history, print

| | |
|---|---|
| **Depends on** | S10 |
| **Requirements** | FR-SEARCH-01 and FR-SEARCH-03 in Rendered mode, FR-LINK-03, FR-EXPORT-01, FR-EXPORT-04 (added 2026-12-02) |
| **Spike reference** | none |

## 1. Goal

Close the remaining functional gaps: Ctrl+F and Ctrl+H work the same in
Rendered mode as in Source mode, Back/Forward moves through link jumps and
opened documents, and documents print or save as PDF with the active style
and all diagrams.

## 2. Scope

**In:** the rendered find backend, replace from Rendered mode, navigation
history, print, and direct PDF export.

**Out:** search across tabs (FR-SEARCH-02), HTML export, rich-text copy
(later).

## 3. Design and tasks

### 3.1 Rendered find backend (`src/render/findRendered.ts`)

- Implements the S03 `FindBackend` for the rendered view: searches the
  **visible text** of the rendered document (text nodes under the content,
  excluding copy buttons, labels and Mermaid SVG internals; Mermaid
  *source* is searchable when the diagram is toggled to source).
- Highlights all matches with the **CSS Custom Highlight API**
  (`CSS.highlights`, supported in WebView2), the current match in a
  different color; no DOM changes, so it survives re-renders by
  recomputing.
- Match case, whole word, regex as in the source backend; counter, F3,
  Enter etc. identical (the bar is shared).
- Matches inside folded sections unfold them when they become current;
  matches in not-yet-highlighted code blocks still count.
- The bar picks the backend from the active view: Rendered → rendered;
  Source → source; **Split → the side that last had focus**.

### 3.2 Replace from Rendered mode (FR-SEARCH-03)

- Replacement always works on the **source text** (source backend), even
  when started in Rendered mode; the rendered view refreshes afterwards
  and the counter recomputes.
- Because rendered text and source text can differ (markup inside a match,
  escaped characters), the replace row shows the source-match count
  (`12 in source`) next to the rendered count when they differ. *Replace*
  (current) replaces the source match whose range contains the current
  rendered match's `data-from` block; if none matches unambiguously, the
  button switches to Split mode and selects the source match.
- *Replace all* is one undo step, reports the count (as in S03).

### 3.3 Navigation history (FR-LINK-03)

- Entries: `{ tabId, path, sourcePos }`. Pushed before following an
  `#anchor` link, opening a linked document, and outline jumps longer than
  one screen.
- **Alt+Left / Alt+Right**, mouse buttons 4/5, and Back/Forward toolbar
  buttons (disabled when empty). Going back to a closed tab reopens its
  file.
- History is per window session, max 100 entries.

### 3.4 Print and PDF (FR-EXPORT-01)

- Command *Print…* (Ctrl+P) prints the **rendered** document of the active
  tab via the WebView2 print dialog (`window.print()`), which also offers
  *Save as PDF*.
- Before printing: force-render everything lazy (all code highlighting, all
  Mermaid diagrams, all images loaded or placeholdered), unfold folded
  sections, then print.
- A print stylesheet: only the rendered content (no toolbar, tabs, outline,
  status bar, copy buttons), the active rendering style, light colors even
  in dark theme, code blocks wrap instead of scrolling, tables and diagrams
  avoid page breaks inside where possible, links show their URL after the
  text for `http(s)` links.
- Works from any mode (switches temporarily to a hidden rendered view if
  needed).

### 3.5 Export to PDF (FR-EXPORT-04)

- Command *Export to PDF…* (app menu next to *Print…*, palette; no default
  shortcut, bindable). A save dialog suggests `<document name>.pdf` in the
  document's folder (untitled: the user's Documents folder); the last used
  folder for PDF export is remembered in `state.json`.
- Same preparation and print stylesheet as §3.4 (shared function), so the
  PDF and the printout look the same.
- Rust command `export_pdf(path, options)`: WebView2's
  `ICoreWebView2_7::PrintToPdf` on the main webview (through
  `webview.with_webview` and the `webview2-com` bindings Tauri already
  uses; name any new crate in §6). No print dialog. Background graphics
  on, headers/footers off.
- Settings: `pdf.pageSize` (`"A4"` default, `"Letter"`), `pdf.margins`
  (mm, default 15), `pdf.orientation` (`"portrait"` default,
  `"landscape"`); add them to the settings panel (S09) under *Files* or a
  new *Export* group.
- `http(s)` links stay clickable in the PDF (Chromium keeps them);
  relative `.md` links don't need to work.
- When done: status hint "Exported to <name>.pdf" with an *Open* action
  (opens the PDF with the default app) and *Show in folder*. Failures (file
  locked by a PDF viewer, folder not writable) give a status hint and a
  log line, never a modal dialog. An existing file is overwritten after the
  save dialog's own confirmation.
- The window must not visibly change while exporting (no flash of the light
  print style on screen); keep the UI responsive.

## 4. Tests

### 4.1 Unit

- Rendered text extraction excludes UI chrome; match positions map to the
  right text nodes (happy-dom).
- History stack: push, back, forward, truncation of forward entries,
  max size.

### 4.2 End to end (`tests/e2e/s11-find-history-print.test.mjs`)

1. Rendered mode, Ctrl+F `mermaid` → counter matches the expected count of
   visible occurrences; `CSS.highlights` contains them; F3 scrolls the
   current one into view.
2. Regex and whole word in Rendered mode.
3. Ctrl+H in Rendered mode, *Replace all* `foo` → `bar` → source changed,
   rendered view refreshed, one Ctrl+Z restores.
4. A match whose source contains markup (`**fo**o`) is found in rendered
   text; the counts differ and the replace row says so.
5. Split mode: find follows the focused side.
6. Click `#anchor` link, open `other.md` via link, then Alt+Left twice →
   back at the original position in the first document; Alt+Right forward.
7. Print: in test mode, replace `window.print` with a recorder; Ctrl+P →
   recorder called after all Mermaid diagrams are SVG and all code blocks
   are highlighted; the print stylesheet hides the toolbar
   (`matchMedia('print')` emulation via CDP `Emulation.setEmulatedMedia`).
8. Export to PDF: in test mode the save dialog is bypassed by a test hook
   path; *Export to PDF…* writes a file that starts with `%PDF-`, is larger
   than a minimum size, and contains the text of the first heading and the
   URI of an `http(s)` link (PDF link annotation); A4 vs Letter changes the
   page size in the file (`/MediaBox`).
9. Earlier suites still pass.

### 4.3 Manual

- Print `showcase.md` to PDF in dark theme: light colors, diagrams present,
  no UI chrome, sensible page breaks.
- Mouse back/forward buttons work.
- Export `showcase.md` to PDF from Rendered, Source and Split, in dark
  theme: same look as the printout, links clickable in a PDF viewer,
  diagrams present, A4 pages; export again while the PDF is open in a
  viewer that locks it: a status hint, no dialog.

## 5. Done when

All tests pass with `npm run check`, manual checks done, open issues listed.

## 6. Implementation notes

- **No new crates.** `export_pdf` (`src-tauri/src/pdf.rs`) uses `ICoreWebView2_7::PrintToPdf` and `ICoreWebView2Environment6::CreatePrintSettings` from the already used `webview2-com` 0.39 / `windows-core` 0.62. `pick_pdf_path` and `export_pdf` are registered in both handler lists of `main.rs` (cargo test `handler_lists_match`).
- **Dark theme and PDF margins.** WebView2 paints the page margins with its default background colour, which was dark in the dark theme. `start_print` therefore sets `DefaultBackgroundColor` to white through `ICoreWebView2Controller2` and restores it in the completion handler and on the error path.
- **Print CSS** lives in `src/styles/print.css`. Print always shows `#pane-rendered` (in Source and Split too), hides all chrome, unlocks heights and overflow, sets `--zoom: 1`, opens folded sections, wraps code. The light colours come from `@media print { :root[data-theme] { ... } }` in `tokens.css` (selector without a value so `tools/contrast.mjs` does not read it as a dark block); `tools/printTokens.test.mjs` keeps it equal to the light block.
- **Mermaid in print.** In the dark theme a second, light-theme SVG (`.mermaid-print`) is rendered by `prepareForPrint`; it is hidden on screen and shown in print. Both print and PDF call `prepare()` first (all code highlighted, diagrams rendered, images loaded with a 6 s race, `ensureComplete()` for sliced big documents).
- **Rendered find** (`src/render/findRendered.ts`) walks the visible text block by block (skipping buttons, code chrome, SVG, diagram sources unless shown) and highlights with the CSS Custom Highlight API. A `FindRouter` chooses the backend: Rendered uses rendered, Source uses source, Split uses the side that last had focus. Replace always changes source text; the rendered match is mapped through the block's `data-from`/`data-to`. If counts differ inside a block the match is selected in the source and the hint "The match differs in the source: replace it there" is shown.
- **History** (`src/core/history.ts`): two stacks, max 100. Pushed on link follow, outline jumps longer than one screen and far jumps. Alt+Left/Right was removed from the CodeMirror keymap because it is Back/Forward now. Steps are queued so a second press during an opening file is not lost.
- **Mouse buttons 4/5**: CDP (and some drivers) deliver only `pointerdown` + `auxclick` and no `mouseup`, so the button is armed on `pointerdown` and fires on the first `mouseup` or `auxclick`.
- **Test hooks** in test mode: `handle.printing` (`prepare`, `print`, `exportPdf`), `handle.nav`, and `overrides.nextPdfPath` (replaces the Save dialog). The real print dialog, Save dialog and opener are not covered by e2e.
- The e2e PDF helper `tests/e2e/lib/pdf.mjs` parses the PDF without a library (MediaBox, link URIs, text through ToUnicode CMaps).
- **No static `::highlight()` rules.** Any `::highlight()` rule in a style sheet made scrolling the 2 MB rendered document about 12 ms per frame slower (found by deleting rule groups at run time in the S11 build and comparing against an S10 build). `RenderedFindBackend.paint()` therefore adds the rules (colours are the theme tokens, plus a transparent override in `@media print`) as a `<style>` element only while there are matches, and removes it otherwise. Do not move them back into a CSS file.
- **Forced light theme (owner feedback, manual check on the release exe).** The owner saw a dark printout and a dark PDF from the dark theme although the `@media print` token block and all e2e checks (print-media emulation, PDF colour operators) gave light colours; the difference between the test and the release exe could not be reproduced here. So print and export no longer depend on how the print engine evaluates `@media print`: `forceLightTheme()` (`src/ui/printing.ts`) sets `data-theme="light"` on the root for the duration. Ctrl+P keeps it until `afterprint` (or the next pointer/key event after 1.5 s, in case the event does not come) and then puts the theme back; Export to PDF restores it right after `PrintToPdf` returns, also on failure. The `@media print` block stays as a second line of defence. Tests: `printing.test.ts` (unit), e2e 10 (computed colours of body, headings, text, code with no media emulation, then restore on the next key) and e2e 11 (the PDF of a dark window contains `#ffffff`, `#1f2328`, `#f3f4f6` and neither dark background nor light text colour; `paintColors` in `tests/e2e/lib/pdf.mjs`).
- **Forced light theme, second round (physical host, fixed Dark).** The owner's host printed dark with the theme fixed to Dark, but not with "follow system" (both with a dark Windows); the VM (which is in dark mode too: `AppsUseLightTheme` and `SystemUsesLightTheme` were already 0, so nothing was changed in the registry) was fine in both. Not reproduced. Most likely cause: while a printout is made, `prefers-color-scheme` reports light (paper), the media-query `change` makes `mountTheme.apply()` write the theme again, and a fixed Dark answers `dark` where "follow system" answers `light`, which is why only the fixed Dark failed. So `forceLightTheme()` now has a `MutationObserver` on `data-theme` that puts `light` back at once while the printout is made; e2e 10 sets the attribute to `dark` by hand and lets the system scheme report light, dark, light (CDP emulation) and expects `light` throughout. I did not run the test against the build without the guard.
- **Fixed on the way:** hovering the rendered view cleared any status message (the link hover handler wrote an empty status on every mouseover), which hid the S10 "Reloaded - changed outside MdTiger" hint; it now clears only a link address it showed itself.

**Verified by the user (2026-12-18):** manual checks passed (rendered find, replace from Rendered, Back/Forward, Save dialog, Open and Show in folder, export while the PDF is locked), except print and PDF from the fixed Dark theme on the owner's physical host machine over Remote Desktop (S11-10; light at the physical console, accepted). On the VM, and on that host with "follow system", print and PDF are light.

## 7. Open issues

| ID | Issue | Proposal |
|---|---|---|
| S11-01 | The Save dialog starts in the document's folder; the "last used folder" (`state.pdfDir`) is used only for untitled documents. | **Decided (2026-12-18):** keep: next to the source is what a user expects; revisit if the owner prefers the last folder always. |
| S11-02 | The toast action "Show in folder" opens the folder but does not select the file. | **Decided (2026-12-18):** accept for v1; selecting needs `SHOpenFolderAndSelectItems` (small Rust command) if wanted. |
| S11-03 | Wide tables and long unbreakable lines can be cut at the page edge in print and PDF. | **Decided (2026-12-18):** accept for v1; add `overflow-wrap: anywhere` / scaling for tables if the owner meets it in real documents. |
| S11-04 | Alt+Left/Right no longer move the cursor by syntax node in Source mode (they are Back/Forward). | **Decided (2026-12-18):** accept; a different chord can be assigned in the keymap later if missed. |
| S11-05 | The PDF `/Title` is the window title, not the document's first heading. | **Decided (2026-12-18):** accept; trivial to change later if wanted. |
| S11-06 | With the replace row open, rendered find also sets the query on the hidden source editor, so source highlights exist while the rendered side is active. | **Decided (2026-12-18):** accept; harmless, and the "N in source" counter relies on it. |
| S11-07 | Replace in Rendered falls back to Split and selecting in the source when the rendered and source match counts differ inside a block (matches crossing formatting such as `**a**b`). | **Decided (2026-12-18):** accept; the hint tells the user what to do. |
| S11-08 | **Resolved.** Rendered scrolling of `big.md` was about 12 ms per frame slower than in S10 (2000 px per frame: 87 against 75 ms; 200 px per frame: about 24 against 17 to 22 ms). Cause: the two static `::highlight(find-match)` / `::highlight(find-current)` rules in `base.css`; as long as any `::highlight()` rule is in the page, every style recalculation of the big rendered document costs more, even with no search open. Fix: the rules are added as a `<style id="find-highlight-style">` by `findRendered.ts` only while a search has matches, and removed when the matches are gone. Measured against the S10 build in alternating runs: 2000 px median 77 / 77 ms (S10 / S11, five runs each side within 1.5 ms); 200 px median about 22 / 23 ms, equally noisy on both sides (S10 17 to 24, S11 21 to 25). | None left; the 200 px target is marginal on this machine for S10 as well. Later on 2026-12-18 the two big-document typing tests (S04 test 8, S06 test 9, p90 56 ms against 50) failed in a full run and on reruns; the S10 worktree build failed S04 test 8 the same way in the same minutes, and they had passed in the three earlier full runs, so they follow the load of the machine, not S11. |
| S11-09 | Because the light colours are put on the page itself, the window shows the light theme for the moment `PrintToPdf` runs (about a second) when exporting from the dark theme, and while the print dialog is open after Ctrl+P. | **Decided (2026-12-18):** accept: the alternative is a cover over the window, which flickers as well. If it bothers, cover the window with a screenshot of itself while exporting. |
| S11-10 | Print (Ctrl+P preview) and Export to PDF from the fixed Dark theme come out dark on the owner's physical host machine: code blocks and inline code keep the dark background; headings, body text and task labels are near-white on a white page. Mermaid diagrams and checkboxes are light. Same with the release exe of 2026-12-18 20:57, which has both forced-light rounds of section 6. With "follow system" (Windows in dark mode) it is light on the same host; on the VM it is light with both settings. Host: Windows in dark mode, WebView2 159.0.4402.55 per-machine (the same as the VM), reached over Remote Desktop. Never reproduced on the VM; every e2e check (print media emulation, PDF colour operators, theme re-applied during printing) is light. | The owner analyzes it in a session on the affected machine. **Update (2026-12-18):** on the same host at the physical console (no Remote Desktop), print and PDF from the fixed Dark theme are light. The failure is tied to the Remote Desktop session. **Decided (2026-12-18):** accept for v1; it only happens when printing over Remote Desktop. |
