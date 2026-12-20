# S14 – Rendering extras: alerts, Mermaid colours and zoom

| | |
|---|---|
| **Depends on** | S12 (v1.0) |
| **Requirements** | FR-MD-07 (GitHub alert blocks), FR-MERMAID-05 (zoom and pan, export one diagram as SVG or PNG), FR-NAV-10 (inline formatting in headings as plain text in the outline); Mermaid colours from the theme tokens (S08-07) |
| **Spike reference** | none |

## 1. Goal

Four small improvements to the Rendered view that AI-generated documents
benefit from: GitHub's alert blocks (`> [!NOTE]` …) render as coloured call-outs
instead of quotes with a literal `[!NOTE]`; large Mermaid diagrams can be
zoomed and panned, and any diagram saved as an SVG or PNG file; diagrams take
their colours from the app's theme (the tiger accent) instead of Mermaid's
stock palettes; and the outline shows headings exactly as their rendered text,
taken from the same Lezer tree as the renderer.

## 2. Scope

**In:** alert rendering in Rendered, Split, print and PDF; the diagram viewer
(zoom, pan, fit); SVG and PNG export of one diagram through a Save dialog;
Mermaid `base` theme with variables from the colour tokens, for both themes
and for print; the outline's heading text from the syntax tree.

**Out:** alert syntax highlighting in Source mode (it stays a quote), custom
alert titles (`> [!NOTE] My title` is not an alert on GitHub either),
exporting all diagrams at once, copying a diagram as an image to the
clipboard (S15 territory), the HTML export (S16), zooming in place inside the
document.

## 3. Design and tasks

### 3.1 Alerts (`src/render/render.ts`, FR-MD-07)

- GitHub's rule: a blockquote whose **first line** is exactly `[!NOTE]`,
  `[!TIP]`, `[!IMPORTANT]`, `[!WARNING]` or `[!CAUTION]` (case-insensitive,
  trailing spaces allowed, nothing else on the line) is an alert. Anything
  else (unknown type, text after the marker, marker not on the first line)
  stays an ordinary quote.
- No parser change: the renderer recognises the marker in the quote's first
  paragraph (the Lezer tree has it as a paragraph, possibly with a `Link`
  node for the brackets) and renders
  `<div class="markdown-alert markdown-alert-note" data-from data-to>` with a
  title row `<p class="markdown-alert-title">` (Lucide icon + "Note") and the
  rest of the quote's content. The class names are GitHub's, so custom styles
  written for GitHub work.
- Icons: Lucide's `info`, `lightbulb`, `message-square-warning`,
  `triangle-alert` and `octagon-alert`, as CSS masks in `alerts.css` painted
  in the alert's colour (so the path data is not in the entry chunk). No
  Unicode glyphs (HANDOFF §8).
- Alerts nest like quotes (inside lists, other quotes); GitHub only allows
  them at the top level, MdTiger is lenient.
- Colours: five new token pairs `--alert-note` … `--alert-caution` (light,
  dark and the print block), checked by `tools/contrast.mjs` against `--bg`.
  The CSS lives in `src/styles/alerts.css` in `@layer render`; the
  `document` and `compact` styles inherit it.
- The title is UI text, not document text: it cannot be selected or copied,
  and rendered find skips it (so Replace in the Rendered view never targets
  it).

### 3.2 Mermaid colours (`src/render/mermaid.ts`, S08-07)

- Mermaid's `base` theme with `themeVariables` read from the colour tokens of
  the requested theme (`primaryColor` from a new `--diagram-fill` token, a
  tint of the accent, so Mermaid's derived colours for pies, git graphs and
  journeys stay colourful; `primaryBorderColor` `--accent`; text `--fg`;
  lines `--fg-muted`; notes `--bg-chrome`/`--border`; background `--bg`;
  `darkMode` in the dark theme).
- The theme source (`setMermaidThemeSource`) now names the app theme
  (`light` or `dark`). The variables for a theme that is not the one shown
  (the light copy for print in the dark theme) are read by setting
  `data-theme` on `<html>` for one synchronous style read, so nothing paints.
- The SVG cache key includes the variables, so a custom style that overrides
  a token is picked up after a theme change.

### 3.3 Diagram viewer (`src/ui/diagramViewer.ts`, FR-MERMAID-05)

- The Mermaid block's chrome gets one more button, shown on hover like the
  others: **Zoom** (opens the viewer, where SVG and PNG export are). A
  double-click on a diagram also opens the viewer. The viewer and the export
  code are loaded with `import()` on first use (entry-size rule of
  `tools/check-bundle.mjs`).
- The viewer is an overlay over the window, like the command palette (it
  holds the app's commands while it shows), with the diagram and a toolbar:
  zoom out, the zoom level, zoom in, fit, actual size, SVG, PNG, Close
  (Lucide icons, titles with what they do). Esc, the close button or a click
  on the backdrop closes it.
- Zoom: Ctrl+wheel or the wheel alone (the viewer has nothing else to scroll),
  `+` / `-` keys (`Equal`, `Minus`, `NumpadAdd`, `NumpadSubtract` by
  `KeyboardEvent.code`), `0` fits, `1` is actual size; wheel zoom centres on
  the pointer. Fit never enlarges more than 400 %. Range 10 % to
  800 %. Pan: drag with the mouse, arrow keys.
- The viewer shows a copy of the SVG already rendered for the screen; it
  never runs Mermaid again.

### 3.4 Export (`src/render/diagramExport.ts`, Rust `src-tauri/src/export.rs`)

- Export renders the diagram again with `htmlLabels: false`, so labels are
  plain SVG `<text>` instead of HTML in `<foreignObject>`: the file opens in
  any SVG program, Word and Inkscape included, and a PNG can be drawn on a
  canvas without tainting it. The theme is the one on screen.
- The SVG gets explicit `width`/`height` from its `viewBox`, the `xmlns`
  attributes and a background rectangle in the theme's `--bg`, so it looks
  like the screen wherever it is pasted.
- PNG: the SVG drawn on a canvas at 2x scale (capped at 8192 px a side), as
  `image/png`.
- Save dialog: new Rust commands `pick_export_path(default_name, ext, dir)`
  (filter SVG or PNG; starts in the document's folder, else Documents) and
  `write_bytes` (raw invoke body, path in a header; atomic write like
  `write_file`). Both registered in both handler lists. Default name:
  `<document>-diagram-<n>.<ext>`, `n` the diagram's position in the document.
- Errors (no diagram yet, a failed re-render, a locked file) are a status
  hint and a log line, never a dialog (NFR-11). Success: "Saved <name>".
- Test mode: `testHooks.nextExportPath` replaces the dialog, as
  `nextPdfPath` does for the PDF.

### 3.5 Outline text (`src/outline/headings.ts`, FR-NAV-10)

- The heading text is taken from the heading's inline nodes in the Lezer tree
  (the parse the renderer uses) instead of regular expressions on the source:
  marks (`**`, `` ` ``, `~~`, link brackets and URLs) are dropped, link and
  image text kept, escapes and entities resolved, raw HTML tags dropped,
  footnote references dropped. So the outline reads exactly like the rendered
  heading, also for nested brackets, `[text]` references, `&amp;` and
  autolinks. `plainHeadingText` stays for callers that only have a string.

## 4. Tests

### 4.1 Unit

- Alerts: each type, case-insensitive marker, marker alone in the quote,
  content in the same paragraph and in later blocks, unknown type and text
  after the marker stay quotes, nested in a list, offsets.
- Mermaid theme variables: built from a token reader; light and dark; the
  cache key changes with them.
- Export: the SVG post-processing (size from `viewBox`, `xmlns`, background),
  PNG size computation and its cap, default file names.
- Viewer: zoom clamping, zoom around a point, fit.
- Outline: emphasis, code, links, nested brackets, reference links,
  entities, escapes, autolinks, HTML, footnote references, Setext headings.
- Tokens: contrast pairs for the alert colours and `--diagram-fill`, print
  block equals light (existing tests).

### 4.2 End to end (`tests/e2e/s14-rendering-extras.test.mjs`, Windows)

- A fixture with all five alerts renders five `.markdown-alert` blocks with
  their titles; an unknown type stays a quote.
- A diagram's Zoom button opens the viewer; zoom in changes the level; Esc
  closes it.
- Export SVG and PNG through `testHooks.nextExportPath` write valid files
  (SVG starts with `<svg`, PNG with the PNG signature).
- The diagram uses the accent colour in its node borders, in light and dark.
- The outline of a heading with `**bold**`, code and a link shows plain text.

### 4.3 Manual

- Alerts and diagrams look right in light, dark, the three rendering styles,
  and in a printed PDF.
- Zoom and pan a large flowchart with the mouse wheel, a touchpad and the
  keyboard.
- Open an exported SVG in a browser and in Word; paste an exported PNG into
  Word or Teams.

## 5. Done when

All tests in §4 pass, earlier suites stay green, and the owner has checked
§4.3.

## 6. Implementation notes

Done 2026-12-20 on branch `claude/s14-rendering-extras-35edb1`, PR into
`phase-2`.

- **Files.** New: `src/render/diagramTheme.ts` (tokens to Mermaid
  `themeVariables`, `readTokens`), `src/render/diagramExport.ts` (standalone
  SVG, PNG drawing, file names), `src/ui/diagramViewer.ts` (zoom arithmetic,
  the overlay, `mountDiagrams`), `src/styles/alerts.css`,
  `src/styles/diagrams.css`, `src-tauri/src/export.rs`, three test files
  (`src/render/alerts.test.ts`, `src/render/diagrams.test.ts`,
  `src/outline/headingText.test.ts`) and
  `tests/e2e/s14-rendering-extras.test.mjs`. Shared files got small, local
  edits only: `render.ts` (one `case` line plus `alertBlock` and the alert
  helpers), `mermaid.ts`, `headings.ts`, `findRendered.ts` (one SKIP
  entry), `main.ts` (two CSS imports, one import, the mount call, one test
  handle line, the theme source line), `host.ts`/`tauri.ts`/`browser.ts` (two
  methods), `tokens.css`, `tools/contrast.mjs`, `src-tauri/src/main.rs`
  (`mod export` and two commands in both handler lists). `base.css` is
  untouched: the new CSS is in its own files.
- **No new dependencies.** The alert icons are Lucide's path data written as
  SVG strings in `render.ts` (the renderer emits HTML strings, so
  `lucide.createElement` does not fit there).
- **Alerts** need no parser change: Lezer parses `[!NOTE]` as a `Link` (a
  possible shortcut reference) in the quote's first paragraph; the renderer
  checks the first line's text. The rest of that paragraph is rendered from
  the next line on (its `QuoteMark` children render as nothing).
- **Tokens added:** `--alert-note`, `--alert-tip`, `--alert-important`,
  `--alert-warning`, `--alert-caution` (GitHub's colours, all pass 4.5:1 on
  `--bg`) and `--diagram-fill` (light `#fbe4d2`, dark `#4a3218`), in the
  light, dark and print blocks; `tools/contrast.mjs` checks them.
- **Mermaid theme.** `setMermaidThemeSource` now returns the app theme
  (`light`/`dark`) instead of a Mermaid theme name; the print copy asks for
  `light`. A grey node fill would make Mermaid's derived pie, journey and git
  colours all grey, hence the accent tint. Pie slice edges are set to `--bg`
  (Mermaid's default black edges disappear in dark). The cache key is the
  whole configuration as JSON.
- **Export** re-renders with Mermaid's root `htmlLabels: false`. Without it
  the labels are HTML in `<foreignObject>`, which Word and Inkscape do not
  show and which WebKit treats as tainting when such an SVG is drawn on a
  canvas, so the PNG could not be read back.
- **Raw invoke body.** `writeBytes` sends the `Uint8Array` as Tauri's raw
  body with the path in an `x-path` header, percent-encoded; Rust decodes it
  (`export::percent_decode`, unit tested with an accented Windows path).
- **Zoom copy ids.** The overlay shows a copy of the on-screen SVG whose root
  id is renamed (`mmd-3` to `mmd-3-zoom` everywhere in its markup), so its
  `<style>` and marker references do not point at the original.
- **Outline (FR-NAV-10)** now reads the heading's inline nodes
  (`headingText`); a unit test checks that it equals the rendered heading's
  `textContent`. Reference links whose label is not defined show their label
  text without brackets (the rendered view shows the brackets), as before.
  `plainHeadingText` is kept but no longer used by the outline.
- **Entry chunk (after merging S13, 2026-12-20).** S13 added the rule that
  the entry chunk may grow at most 5 kB over S12. The first S14 version added
  12.4 kB. It was cut to 1.8 kB by moving things out of the entry chunk:
  - the zoom view and export (`diagramViewer.ts`, `diagramExport.ts`) and
    the Mermaid token mapping (`diagramTheme.ts`) are loaded with `import()`;
  - the alert icons became CSS masks;
  - the SVG and PNG buttons moved from the diagram's chrome into the zoom
    view;
  - outline entities are decoded by a `<textarea>` instead of a table;
  - the old regex `plainHeadingText` was removed (its tests now go through
    the tree).
  Measured with `npx vite build` and `node tools/check-bundle.mjs`:
  `phase-2` alone 485,127 bytes, `phase-2` + S14 486,935 bytes, against a
  limit of 485,629 (see S14-06).
- **Tests on this machine (macOS):** `npm run typecheck` clean; `npm test`
  521 passed after merging `phase-2` (445 before S13 and S14); `cargo test` 57 passed. The e2e suite was written
  but **not run** (Windows only).
- **Checked by hand on the macOS debug build** (`MDTIGER_PROFILE_DIR` on a
  scratch folder): the five alerts and the plain quote in light and dark;
  the outline text; flowchart, pie and sequence diagrams in the token colours
  in light and dark; double-click opens the zoom view, zoom in to 194 %, drag
  pan; PNG export through the real Save dialog (default name
  `s14-diagram-1`, in the document's folder) wrote a 1898 x 370 PNG with the
  page background and the status "Saved s14-diagram-1.png".

## 7. Open issues

| ID | Issue | Proposal |
|---|---|---|
| S14-01 | In exported files (plain SVG text labels) edge labels such as "Yes" have no background box, so a line runs behind the text; on screen (HTML labels) they have one. | Accept for now; Mermaid draws the label background only for HTML labels. Could add a `rect` behind each `.edgeLabel text` after export if it bothers. |
| S14-02 | Alerts are recognised inside lists and nested quotes too; GitHub only renders them at the top level. | Accept: lenient is more useful; nothing breaks for GitHub documents. |
| S14-03 | The zoom view is a snapshot: an edit to the diagram while the view is open is not shown until it is opened again. | Accept (the view holds the app's commands, as the palette does, so editing while it is open is unusual). |
| S14-04 | Export names the file after the diagram's position among the rendered diagrams; in a very large document whose end is not rendered yet the number is still right (earlier diagrams are always rendered first). | None; for the record. |
| S14-06 | With S13 merged, `phase-2` alone is 4,498 bytes over the S12 entry baseline, which leaves 502 bytes. S14 needs 1,808 bytes in the entry chunk (alert detection, the tree-based outline text, the Zoom button and its lazy loaders, two host methods), so `check-bundle.mjs` fails on the combined branch. | Coordinator's decision: raise `ENTRY_BASELINE_BYTES` by S14's share with a note, or say which S14 feature should leave the entry chunk. |
| S14-05 | The SVG export embeds the app's body font by name (`Segoe UI` / system fonts). On a machine without that font the text uses a fallback and may be wider than its box. | Accept; converting text to paths is out of scope. |
