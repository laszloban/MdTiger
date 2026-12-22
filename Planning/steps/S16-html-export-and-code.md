# S16 – HTML export and code-block extras

| | |
|---|---|
| **Depends on** | S13 (math is SVG in the page), S11 (print and PDF export, whose preparation the HTML export reuses) |
| **Requirements** | FR-EXPORT-02 (self-contained HTML file), FR-CODE-06 (line numbers for code blocks, off by default), FR-CODE-07 (copy button for inline code spans) |
| **Spike reference** | none |

## 1. Goal

A document can be saved as one HTML file that looks like the Rendered view
and opens anywhere, with nothing next to it and nothing fetched: the active
style and theme, images, Mermaid diagrams and math are all inside the file,
and the file runs no script. Code blocks can show line numbers, and inline
code spans get a copy button.

## 2. Scope

**In:** the command *Export to HTML…*, its save dialog and status hint, the
HTML document it writes (styles, theme, images, diagrams, math), the
`code.lineNumbers` setting and its gutter, the inline-code copy button.

**Out:** exporting several documents at once, a table of contents in the
file (the outline is a sidebar; see HANDOFF §7), embedding web fonts (the
export names the same font families as the app, as print does), HTML
clipboard formats (S15), live preview (S18).

## 3. Design and tasks

### 3.1 Export to HTML (FR-EXPORT-02)

Mirrors *Export to PDF…* (S11 §3.5):

- Command `file.exportHtml` *Export to HTML…* in the app menu after *Export
  to PDF…* and in the palette; no default shortcut (bindable). A save dialog
  suggests `<document name>.html` in the document's folder; an untitled
  document uses the last export folder (the one S11 remembers for PDFs,
  `state.pdfDir`), else Documents.
- Same preparation as print and PDF (`Printing.prepare`, S11): the rest of a
  big document, all code highlighting, all Mermaid diagrams, all math, all
  images loaded or failed. Works from every mode.
- The file is built from a **copy** of the rendered document, so the window
  does not change while exporting:
  - **Styles:** the CSS that the rendered view uses, taken from the app's own
    style sheets at build time (`?raw` imports): the colour tokens, everything
    in the `render` cascade layer, the code-highlighting token classes and the
    print rules for the document (so the HTML prints like the PDF). The
    active built-in style only; a custom style (S08) and the font, size and
    width overrides are copied from the page. Zoom is reset to 100 %.
  - **Theme:** `<html>` gets the active `data-theme` (light or dark, "follow
    system" resolved), `data-style` and the code wrap and line-number
    classes, so the file looks like the window.
  - **Images:** local images become `data:` URIs, read by the shell (new Rust
    command `image_data_url`, any size up to 20 MB, MIME type from the file
    extension). Web images are drawn into a canvas and embedded when the
    server allows it (CORS); otherwise they stay as links, and the status hint
    says how many were not embedded. Images that failed to load stay as
    their placeholder text.
  - **Mermaid:** the SVG on screen (the active theme). In the dark theme the
    light print copy (S11) is kept too, so printing the file is light.
  - **Math:** the SVG MathJax produced (S13; `fontCache: "none"`, so each
    formula stands alone).
  - **Removed:** buttons (copy, Mermaid toggle), the Mermaid source of a
    rendered diagram, fold state (sections are exported open), source
    offsets and other internal `data-*` attributes; any `script`, `iframe`,
    `object`, `embed`, event-handler attribute and `javascript:` link.
  - **No scripts:** besides the stripping above, the file carries a
    `Content-Security-Policy` meta tag with `script-src 'none'`.
  - `<title>`: the first heading, else the file name.
- Writes with the existing atomic `write_file` (UTF-8, no BOM). Status hint
  "Exported to <name>.html" with *Open* (default browser) and *Show in
  folder*, as for PDF. Failures: status hint and log line, no modal dialog.
- Bundle (S13-01): the export code is a lazily loaded chunk; the shell
  calls it needs live in a lazily loaded `src/host/exportHost.ts`. The
  flow around the file (dialog, status, notification) is shared with Export
  to PDF in a lazily loaded `exportFile.ts` (see §6), so the entry chunk does
  not grow.

### 3.2 Line numbers for code blocks (FR-CODE-06)

- Setting `code.lineNumbers` (default `false`), a checkbox in the settings
  panel next to "Wrap long lines in code blocks"; applies live, no
  re-render: `<html>` gets the class `code-lineNumbers`.
- Every code block's `<pre>` carries its line numbers in `data-n`; CSS draws
  them as the `pre`'s `::before` (`content: attr(data-n)`), so they are never
  selected, found or copied (FR-CODE-08 stays true; the copy button copies
  `pre code` only).
  The gutter sticks to the left edge while the code scrolls sideways.
- Wrapped lines cannot keep numbers aligned, so the gutter is hidden while
  `code.wrap` is on, and in print (print wraps code).
- Mermaid source and front matter have no gutter.

### 3.3 Copy button for inline code (FR-CODE-07)

- Hovering an inline code span (`code` outside `pre`) in the Rendered view
  shows one small *Copy* button just above its right end; clicking it copies
  the span's text as plain text and shows "Copied" for about 1.5 s
  (FR-CODE-03's behaviour). The button is one element for the whole window,
  loaded with its module the first time inline code is hovered; it never
  covers the span itself, so selecting text and following links in code work
  as before.
- It hides when the pointer leaves the span and the button, on scroll, and
  on any key.

## 4. Tests

### 4.1 Unit

- CSS picking: layer blocks, nested `@media`, selector filtering, the
  active built-in style only.
- Export document: no `script`, `iframe`, event handlers or `javascript:`
  links; buttons, offsets and fold classes gone; Mermaid source removed when
  the diagram rendered; images replaced by data URIs (fake host), failures
  counted; `<html>` attributes; the CSP meta tag; the title.
- `htmlNameFor`.
- Gutter: the line count, the setting toggles the class, the copy text of a
  block with a gutter is unchanged.
- Inline copy: the button shows on inline code only, copies the span's text.
- Rust: the base64 encoder, MIME types, the size limit, a missing file.

### 4.2 End to end (`tests/e2e/s16-html-export.test.mjs`, Windows)

1. Export `rich.md` (code, Mermaid, images) through the test hook path: the
   file exists, has no `<script`, has `data:image/png` and `data:image/svg+xml`
   images, Mermaid `<svg`, highlighted code (`tok-`), the token CSS and
   `data-theme`.
2. Export `math.md`: formulas as `<svg`, no MathJax script.
3. Dark theme: `data-theme="dark"` in the file; the window's theme is
   unchanged afterwards.
4. Line numbers setting: gutter shown and hidden; copying a block gives no
   numbers.
5. Hovering inline code shows the button; clicking it puts the span's text on
   the clipboard.
6. Earlier suites still pass.

### 4.3 Manual

- Export `docs/sample.md` in light and dark, open the file in a browser with
  the network off: everything shows, the browser's console has no errors.
- Print the exported file from the browser: light, like the PDF.
- Line numbers with a long code line: the gutter stays while scrolling
  sideways.
- The inline copy button on the Hungarian layout and in Split mode.

## 5. Done when

All tests in §4 pass, earlier suites stay green, the entry chunk stays within
the S13 limit, and the owner has checked §4.3.

## 6. Implementation notes

- **No new dependencies, no new crates.** The Save dialog is S14's `pick_export_path` (`Host.pickExportPath`) with a new `html` filter. `src-tauri/src/export.rs` (S14's module) gets `image_data_url`: it reads a local image, takes the MIME type from the extension, refuses anything over 20 MB, and base64-encodes with a small encoder that has RFC 4648 tests. The command is in both handler lists of `main.rs`. The file is written with the existing atomic `write_file` (UTF-8, no BOM). (S16 first had its own `pick_html_path`; it was dropped when S14 was merged into `phase-2`.)
- **One flow for PDF and HTML (`src/ui/exportFile.ts`).** The S16 glue did not fit the entry chunk: S13 had left about 500 bytes of the 5 kB allowance, and the command, setting, gutter and hover hook alone were about 800. Instead of raising the baseline, the S11 `exportPdf` body moved out of `printing.ts` into `exportFile.ts`, loaded on first use, and Export to HTML uses the same code path (test-hook path, Save dialog, extension, status hint, `state.pdfDir` as the last export folder, Open and Show in folder, error hint). `Printing.exportPdf()` and `exportHtml()` are now one-line lazy wrappers; behaviour and the S11 test hooks are unchanged. `dirName` and `pdfNameFor` moved with it (`printing.test.ts` imports them from there). Before S14 was merged, the entry chunk was 483,835 bytes (S13: 485,127). Under the phase-2 rule that S14 brought (total startup JavaScript, at most +5 kB per step), S16 makes startup **335 bytes smaller**: `phase-2` with S14, S15 and S17 is +10,473 bytes over S13, and with S16 it is +10,138 (856,722 bytes). The S16 glue is about 800 bytes, and moving the PDF flow out of startup saves more than that. S17's "Show in folder" (select the file, S11-02) moved with the flow into `exportFile.ts` and applies to the HTML export too.
- **HTML building** (`src/ui/htmlExport.ts`, lazy, 68 kB because it carries the style sheets as text; `src/render/htmlDocument.ts`, pure): the style sheets are imported with `?raw` and filtered by a small CSS splitter (`pickCss`): everything in `@layer render`, and elsewhere only rules whose every selector names `.rendered…` or `.tok-…` or is `html`, `body` or `:root[…]`, also inside `@media`. So the file gets the tokens (both themes, plus the print block), the rendered view's rules, the highlighting classes (they are unlayered, from S03), the active built-in style only, and the document part of `print.css`; app chrome (`#toolbar`, `.inline-copy`, `#math-help`, `body > :not(#app)` in print, …) stays out. A custom style is the `#custom-style` element's text; the user's font, size and width settings come from `overrideRules()` (split out of `appearance.ts`, same output) with the zoom at 100 %, and `--zoom` on `<html>` is 1. `<` in the CSS is written as `\3c `, so no `</style>` can close the block early.
- **The document** is a clone of the view's `.rendered-doc`, so the window does not change. `cleanForExport` removes `script`, `iframe`, `object`, `embed`, `form`, `button` and similar, `on*` attributes, `javascript:`/`vbscript:` URLs, source offsets and render-state attributes, fold and flash classes, the chrome and source of rendered Mermaid diagrams (a failed one keeps its source and message), and makes task boxes `disabled`. The page has a CSP meta tag (`default-src 'none'; img-src data: https: http:; style-src 'unsafe-inline'`): even a script that got through could not run.
- **Images:** local ones through `image_data_url`; web images are drawn into a canvas with `crossOrigin="anonymous"` and embedded as PNG when the server sends CORS headers, otherwise they stay links (counted in the status hint: "2 web images linked, not embedded"). `data:` images are kept; images that failed in the view, or that the shell cannot read, keep their placeholder text ("1 image missing"). The Tauri CSP has no `connect-src` for the asset protocol, so `fetch` of local images was not an option.
- **Mermaid and math** are already SVG after `prepare` (S11, S13). In the dark theme the light print copy (`.mermaid-print`) stays in the file, so printing the exported file from a browser gives light diagrams.
- **Shell calls outside `Host`:** `src/host/exportHost.ts` (lazy) holds the two new calls instead of the `Host` interface, so the always-loaded browser host does not grow. In the browser (dev) host it downloads the file and reads images from the dev server.
- **Line numbers** (`code.lineNumbers`, settings panel row "Line numbers in code blocks"): `addChrome` puts `data-n="1\n2\n…"` on each code block's `pre`, and CSS draws it as the `pre`'s `::before` (`content: attr(data-n) / ""`, so screen readers skip it) when `<html>` has the class `code-lineNumbers`. No element, no text node: selection, find, copy and the copy button are untouched (unit and e2e tests). The `pre` becomes a flex box; as a flex item the code gets its own line height, so code and gutter both use `line-height: 1.65` at the same font size (the first try used the pre's line height for the gutter only and drifted by 3 px per line). The gutter sticks while scrolling sideways; sticky offsets count from inside the `pre`'s padding, so it reaches out over the 14 px left padding. Hidden while `code.wrap` is on and in print. `main.ts` now applies both code classes in one loop over `code.wrap` and `code.lineNumbers` (class name = setting key with `-`).
- **Inline-code copy button** (`src/render/inlineCopy.ts`, lazy): `rich.ts`'s existing `mouseover` handler loads it for `:not(pre) > code`. One `button.inline-copy` in `<body>` (position fixed) sits above the right end of the span's last line box (below it if there is no room), copies with `copyPlain`, and shows "Copied" through `flashCopied`. It hides 250 ms after the pointer leaves span and button, on any scroll, key or window blur. `mousedown` is prevented so the focus and selection stay.
- **Vitest:** `vite.config.ts` gets `test.css.include` for `src/styles`, otherwise Vitest hands `?raw` CSS imports over as empty strings.
- **Tests.** Unit: `src/ui/htmlExport.test.ts` (16: CSS splitting and picking, the file's CSS, cleaning, Mermaid, the page and CSP, images, building, the export flow through the test hook, a failed write, line numbers, the inline button); `printing.test.ts` adjusted; cargo `export::tests` (3). Vitest 511 (S13: 495), cargo 56 (S13: 53), typecheck clean, `vite build` + `check-bundle` pass without raising the baseline. After merging `phase-2` (S14, S15, S17): Vitest 602, cargo 67. E2E: `tests/e2e/s16-html-export.test.mjs` (5 tests) was written but **not run**: it needs WebView2 on Windows, and this session ran on a Mac.
- **Browser check** (dev server, Chromium in the app's browser pane): exported `showcase.md` with an added math section, in light and dark, with line numbers on, and opened the file as a page of its own: style, highlighting, gutter (aligned, sticky), both Mermaid diagrams, the Mermaid error box, the local SVG image and a web image (placehold.co sends CORS, so it was embedded), inline and display math, inline code; no console messages. The inline button appeared above `npm ci`, and clicking it showed "Copied". Not checked: the Tauri app itself (no Windows here; the macOS build was not launched), the real Save dialog, a file opened with the network off, printing the file.

## 7. Open issues

| ID | Issue | Proposal |
|---|---|---|
| S16-01 | To stay inside the S13 entry limit without raising `ENTRY_BASELINE_BYTES`, the S11 PDF export flow moved from `printing.ts` into the lazily loaded `exportFile.ts` (shared with the HTML export). Behaviour and test hooks are the same, but S11 code changed in a step that is not S11's. | Accept: it also removes the duplication between the two exports. Run the S11 e2e suite (tests 8 to 11) on the VM before verifying. |
| S16-02 | Web images are embedded only when their server allows cross-origin reads (CORS); otherwise they stay links and the status hint says how many. Doing better needs an HTTP client in the shell (a new crate), against NFR-03's "no network except images". | Accept. |
| S16-03 | Web images that are embedded are re-encoded as PNG through a canvas (an animated GIF keeps only its first frame; a JPEG gets bigger). Local images keep their bytes. | Accept. |
| S16-04 | Line numbers are hidden while long lines wrap (FR-CODE-05) and in print and PDF (print wraps code), because wrapped lines cannot keep the numbers aligned without splitting the code into one element per line, which the copy rules (FR-CODE-08) and the highlighter would have to follow. | Accept; revisit if the owner wants numbers in printouts. |
| S16-05 | The gutter uses a fixed `line-height: 1.65` and the built-in 14 px left padding. A custom style that changes the code's font size, line height or the `pre` padding may misalign the numbers or let code show at the left edge while scrolling. | Accept; custom styles can override `pre[data-n]::before`. |
| S16-06 | The inline-code button is a hover button only (no click-to-copy, no keyboard access); FR-CODE-07 allows either. | Accept; selecting the span and Ctrl+C still works. |
| S16-07 | The exported file names the app's fonts (Segoe UI, Cascadia Mono, …) and embeds none, like print does. On a machine without them the browser falls back to its own sans-serif and monospace. | Accept: embedding fonts would make every file several hundred kB larger. |
| S16-08 | The HTML export reuses the PDF's "last export folder" (`state.pdfDir`) for untitled documents rather than keeping its own. | Accept; one folder for both exports. |
| S16-09 | Relative links to other Markdown files stay as written (`other.md#part`), so they work only if the exported file sits next to those files, and then open the Markdown source. | Accept; rewriting them to `.html` only makes sense with a multi-file export (out of scope). |
| S16-10 | Not run or not seen: the e2e suite (Windows only), the earlier suites after the `printing.ts` change, `npm run perf`, the Tauri app on any platform (Save dialog, `image_data_url`, Open and Show in folder), an exported file opened offline, printing an exported file. | Owner's manual checks §4.3 and the e2e run on the VM. |
