# S13 – TeX math: rendering, autocomplete, help

| | |
|---|---|
| **Depends on** | S12 (v1.0) |
| **Requirements** | FR-MD-06 (inline and display math with MathJax), FR-MD-08 (math autocomplete, added 2026-12-20), FR-MD-09 (math help, added 2026-12-20) |
| **Spike reference** | none |

## 1. Goal

AI-generated documents often contain formulas. MdTiger renders `$…$` and
`$$…$$` with MathJax, offline. Writing math gets two aids: an autocomplete
list of the common TeX commands inside math, and a help panel that explains
the commonly used notation with rendered examples.

## 2. Scope

**In:** the math syntax in the shared Lezer parser, rendering in Rendered and
Split (and print and PDF), copy, error display, the autocomplete source, the
help panel and its commands.

**Out:** math in the outline (headings with math show the TeX source, as
FR-NAV-10 is S14), math in rendered find (the TeX is not searchable in the
Rendered view; it is in Source), equation numbering and `\ref`, `\newcommand`
across formulas, MathML or AsciiMath input, the HTML export (S16).

## 3. Design and tasks

### 3.1 Syntax (`src/editor/markdownSupport.ts`, new `MathExtension`)

One parser for both views (§3 of the plan), so math is a Lezer Markdown
extension added to `lezerMarkdownExtensions`:

- **Inline** `InlineMath` (with `InlineMathMark` children), the rules
  GitHub and Pandoc use: an opening `$` is not followed by a space, a closing
  `$` is not preceded by a space and not followed by a digit (so
  "costs $5 and $10" stays text); `\$` is a literal dollar; no line ends
  inside. `$$…$$` inside a paragraph is display math too.
- **Block** `BlockMath`: a line that is `$$` (optionally followed by TeX on
  the same line) up to a line that ends with `$$`, also inside lists and
  quotes. An unclosed block runs to the end of its container, like an
  unclosed fence.
- **Fenced** ` ```math ` blocks (GitHub's other syntax) render as display
  math; the fence itself is parsed as before.
- Code spans and code blocks are parsed first, so `$` inside them stays
  literal (FR-MD-06). Unit tests pin every rule.

Source mode keeps math as plain text (FR-MD-06); the editor only adds a faint
`tok-math` colour token so the extent of a formula is visible.

### 3.2 Rendering (`src/render/math.ts`)

- **MathJax 4** (`@mathjax/src`: TeX input with the AMS, `boldsymbol`,
  `cancel`, `color`, `mathtools` and `textmacros` packages; **SVG** output,
  so no web fonts are fetched and print and PDF match the screen). Loaded
  with a dynamic `import()` only when a document has math near the viewport,
  like Mermaid (S05); startup must not change (NFR-01, the S10 perf targets).
- The renderer emits `<span class="math-inline" data-tex>` and
  `<div class="math-display" data-tex>` with the usual `data-from`/`data-to`
  offsets; `math.ts` typesets them when they come near the viewport and
  caches the SVG by TeX source and display flag, so incremental re-renders
  (S04) do not typeset again.
- Colours follow the theme: the SVG uses `currentColor`, so the light and
  dark themes and the print styles need no second render.
- **Errors** (FR-MD-06, NFR-11): MathJax runs with `noerrors` and
  `noundefined` replaced by our own handling: a formula that fails shows its
  TeX source in a `math-error` box with the error message in its title, and
  the message is logged once per formula. Never a pop-up.
- **Copy:** selecting rendered text that includes a formula copies the TeX
  with its delimiters (`$…$`, `$$…$$`), so the paste is still Markdown.
- Accessibility: each formula gets `role="img"` and an `aria-label` with its
  TeX source.

### 3.3 Autocomplete (`src/editor/mathCompletion.ts`, FR-MD-08)

- A CodeMirror completion source added next to the fence-language source
  (`fenceLanguages.ts`, S09). It answers only when the cursor is inside an
  `InlineMath`, `BlockMath` or ` ```math ` node (from the syntax tree), and
  the text before the cursor matches `\\[A-Za-z]*`. Typing `\` plus a letter
  opens it; Ctrl+Space opens it anywhere inside math.
- The command list (`src/editor/texCommands.ts`, about 250 entries) is
  data, shared with the help panel: name, group, one-line description,
  optional snippet. Groups: Greek letters (lower and upper case, variants),
  binary operators, relations, arrows, big operators (`\sum`, `\int`,
  `\prod`, `\lim`, …), functions (`\sin`, `\log`, …), accents (`\hat`,
  `\bar`, `\vec`, `\dot`, …), fonts (`\mathbb`, `\mathbf`, `\mathcal`,
  `\mathrm`, `\text`), delimiters (`\left`, `\right`, `\langle`, …),
  structures (`\frac`, `\sqrt`, `\binom`, `\overline`, `\underbrace`, …),
  environments (`\begin{pmatrix}`, `cases`, `aligned`, …), spacing and
  dots.
- Each option shows the command as its label, the description as its
  detail, and a **rendered preview** in its info panel (MathJax SVG,
  typeset on demand; no Unicode glyphs in the UI labels, see HANDOFF).
- Commands with arguments are CodeMirror snippets: `\frac` inserts
  `\frac{#{numerator}}{#{denominator}}`, Tab and Shift+Tab move between the
  fields, Esc leaves them. Environments insert `\begin{…}` … `\end{…}` with
  the cursor inside.
- Ranking: exact prefix first, then the commonly used ones (a `common` flag
  in the data), then alphabetical. The list's last row, "Math help", opens
  the help panel (§3.4) filtered to what was typed.

### 3.4 Help panel (`src/ui/mathHelp.ts`, FR-MD-09)

- A non-modal side panel on the right of the editor area (the window keeps
  working, so the user can read and type at the same time); Esc or the close
  button hides it. Opened by the command `help.math` ("TeX math help") in the
  palette, an entry in the main menu, and the autocomplete row above.
- Content (`src/ui/mathHelpContent.ts`): sections in this order: writing
  math (inline `$…$`, display `$$…$$`, the dollar rules and `\$`),
  superscripts and subscripts (and why `x^{10}` needs braces), fractions and
  binomials, roots, Greek letters, operators and relations, sums, integrals
  and limits (with limits above and below), brackets (`\left`/`\right`,
  sizes), functions, accents, fonts, matrices, cases, aligned equations,
  spacing, text inside math, common mistakes (unbalanced braces, `*` vs
  `\cdot`, `\{` for braces). Each entry: TeX source (monospace), the
  rendered result, one line of explanation.
- A filter box at the top matches source and explanation. Each entry has
  Copy (copies the source) and, in Source and Split, Insert (inserts at the
  cursor as one undoable transaction, wrapped in `$…$` when the cursor is
  not already inside math).
- The section and entry data reuse `texCommands.ts` where they list
  commands, so the help and the autocomplete cannot drift apart.
- Colours as tokens, Lucide icons only, sentence-case labels (plan §3).

### 3.5 Integration

- Print and PDF (S11): math is typeset before printing; formulas never split
  across pages (`break-inside: avoid` on display math).
- Rendered find (S11) skips the SVG internals; the step notes this as known.
- Settings: none new. Math is always on.
- Bundle: the MathJax chunk is lazy; `tools/check-bundle.mjs` gets a limit
  for it and a check that the main chunk did not grow by more than 5 kB.

## 4. Tests

### 4.1 Unit

- Parser: inline and display rules, `\$`, money amounts, code spans and
  blocks, math inside lists, quotes and tables, unclosed blocks, offsets.
- Renderer: the elements, attributes and offsets for each form; cache hits
  on incremental re-render.
- MathJax (in Vitest, real MathJax): **every** command in `texCommands.ts`
  and every help example typesets without error; a bad formula gives the
  error box.
- Completion: no result outside math or in code; the prefix filter and
  ranking; snippet fields; the "Math help" row.
- Help: filtering, Copy, Insert (inside and outside math, undo).

### 4.2 End to end (`tests/e2e/s13-math.test.mjs`, Windows)

- A fixture with inline, display, fenced and broken math renders with no
  error dialog; display math stays one block in Split scroll sync.
- The MathJax chunk is not loaded for a document without math.
- Typing `$\al` in Source opens the list with `\alpha` first; Enter
  inserts it; `\frac` with Tab fills both fields.
- The help panel opens from the palette, filters, and Insert puts the
  source at the cursor.
- Startup perf (S10) is unchanged.

### 4.3 Manual

- Formulas look right in the light and dark themes and in a printed PDF.
- Copy a paragraph with a formula into Word and back into MdTiger.
- The autocomplete and the help on the Hungarian keyboard layout (`\` is
  AltGr+Q, `$` is AltGr+É: neither may trigger a shortcut).

## 5. Done when

All tests in §4 pass, earlier suites stay green, `npm run perf` meets the
S10 targets, and the owner has checked §4.3.

## 6. Implementation notes

- **New dependency: `@mathjax/src` 4.1.3** (Apache-2.0). It brings `@mathjax/mathjax-newcm-font` (the SVG font data, also Apache-2.0) plus `mhchemparser`, `mj-context-menu` and `speech-rule-engine`, which are installed but never imported, so they are not in the build. See S13-09 for the licence notice.
- **Files.** Syntax: `src/editor/mathSyntax.ts` (`MathExtension`, registered in `markdownSupport.ts` with the `tok-math` highlight). Rendering: `render.ts` emits the elements; `src/render/math.ts` has the typesetting, the cache, `MathRenderer` and the copy text; `src/render/mathjax.ts` is the MathJax engine. Autocomplete: `src/editor/mathCompletion.ts` (where the list answers), `mathCompletionList.ts` (ranking, options, preview), `texCommands.ts` (281 commands). Help: `src/ui/mathHelp.ts` (panel, Insert) and `mathHelpContent.ts` (20 sections). `main.ts` registers `help.math`, adds it to the app menu and wires the hooks. The only change to `fenceLanguages.ts` is the second completion source in the existing `autocompletion()`; one `autocompletion()` per editor, since its `override` sources do not merge.
- **Parser.** `InlineMath` and `InlineMathMark` for `$…$` and for `$$…$$` inside a paragraph (display when its marks are two characters long). `BlockMath` has `BlockMathMark` and one `MathText` per line, and also includes the container markers (`QuoteMark`), the same way `FencedCode` does. A `$$` line ends a paragraph above it (`endLeaf`), because AI-written text often puts no blank line before display math. `$$a$$ text` on one line is inline display math inside a paragraph, not a block. The container check uses `Line.depth`, which works at run time but is missing from the typings (cast). `\$` reaches the Escape parser first, so the math parser never sees it. A code span that starts inside a would-be formula wins.
- **MathJax, direct API, no components loader.** TeX input uses `formatError` set to rethrow. Undefined macros throw anyway because `noundefined` is not loaded. So every error reaches `math.ts`, which shows the source in a `.math-error` box (message in `title`) and logs it once per formula. MathJax's `TexError` is not an `Error`; use its `message`. SVG output uses `fontCache: "none"`, so each SVG stands alone and the cache can keep plain strings. It also uses **`linebreaks: { inline: false }`**: MathJax 4 by default splits a breakable inline formula into several `<svg>`s, and the first build drew only `e^{i\pi}` of `e^{i\pi} + 1 = 0`. The SVG uses `currentColor`, so one picture fits both themes and print.
- **Font ranges.** The New Computer Modern base font is in the MathJax chunk. Other ranges (double-struck, calligraphic, …) are loaded by MathJax through `mathjax.asyncLoad`. `mathjax.ts` maps those file names onto `import.meta.glob` chunks, so everything is bundled and nothing is fetched from the network.
- **Lazy loading and the bundle.** The S12 entry chunk was 480,629 bytes. The first S13 build added 37 kB, mostly the command list and help content. Now everything except the parser, the context check (`mathCompletion.ts`) and small glue loads with dynamic imports: `math.ts` (the first time `RichContent.decorate` sees a math element), `mathjax.ts` (the first formula typeset), `mathCompletionList.ts` (the first time the list opens), `mathHelp.ts` and `mathHelpContent.ts` (first `help.math`). The entry chunk is now 485,127 bytes (+4.5 kB), all startup JS is 846,584 (budget 940,000), and the MathJax chunk is 1.40 MB. `tools/check-bundle.mjs` now also fails if the entry grows by more than 5 kB over `ENTRY_BASELINE_BYTES`, or if `mathjax-*.js` exceeds 1.6 MB or is loaded at startup (S13-01).
- **Copy.** `RichContent` answers the `copy` event with `onMathCopy` first and then the S05 code-block rule. The math module is held once loaded, because a copy event must be answered synchronously, and any formula in the view has already loaded it. The text is the selection with each formula replaced by its TeX and delimiters (`$…$`, `$$…$$`, ```` ```math ```` for fenced). Only `text/plain` is set (S13-02).
- **Autocomplete.** The list answers inside `InlineMath`, `BlockMath` or a ```` ```math ```` body, and also after an unclosed `$` on the cursor's line (`$\al` while typing: there is no `InlineMath` node yet). It does not answer in code spans or code blocks. Ranking: exact name, then the typed prefix (case-sensitive before case-insensitive, so `\De` gives `\Delta`), then environment names (`pmat`), then substrings; common ones first inside each tier, then alphabetical. At most 59 rows plus "Math help". Snippets get a last `${}` stop, so Tab from the last argument leaves the braces. Environments are multi-line in display math and one line in inline math.
- **Help panel.** An `<aside id="math-help">` appended to `#main`, right of the editor column; `layout.ts` is unchanged. Previews are typeset when they scroll near (IntersectionObserver on the panel body). Insert is enabled when the active tab is in Source or Split; it re-checks on pointer enter and focus. Insert is one transaction with `userEvent: "input.paste"` and wraps in `$…$` unless the cursor is in math or the entry is Markdown already.
- **Print.** `RichContent.prepareForPrint` typesets every formula before printing. `print.css` adds `break-inside: avoid` to `.math-display`.
- **Colours.** `--tok-math` was added to the light, dark and print token blocks and to `tools/contrast.mjs` (light 6.5:1, dark 8.1:1 on `--bg`). The error box reuses `--danger*`.
- **Dev server only:** Vite pre-bundling gave the font class a second module instance, and the font ranges failed to load (`dynamic file 'double-struck' failed to load`). `vite.config.ts` now excludes `@mathjax/*` from `optimizeDeps`. The production build was never affected.
- **Tests.** Unit: `mathSyntax.test.ts` (16), `math.test.ts` (13; real MathJax: every command and every help example typesets, errors, the cache, the elements, copy), `mathCompletion.test.ts` (12), `mathHelp.test.ts` (10). Vitest 495 (S12: 445), cargo 53, typecheck clean. E2E: `tests/e2e/s13-math.test.mjs` (6 tests, fixture `tests/fixtures/math.md`) was written but **not run**: it needs WebView2 on Windows, and this session ran on a Mac.
- **Visual check.** Done with the production build in the browser host (`vite preview`, Chromium), light and dark: inline, display, block, fenced and broken formulas, the list with its preview, snippet fields with Tab, the help panel from the palette with filter and Insert. The macOS app was built but **not launched**: another session's MdTiger was running, and single-instance would have opened the file in that window.

## 7. Open issues

| ID | Issue | Proposal |
|---|---|---|
| S13-01 | The new entry-chunk check (5 kB over `ENTRY_BASELINE_BYTES` = S12's 480,629) leaves only about 0.5 kB after S13. A phase-2 step that adds startup code (S14, S15, S17 run in parallel) will fail `check:ci` once merged with S13. | After the S13 merge, set `ENTRY_BASELINE_BYTES` to the size at that point. Keep the rule "a step adds at most 5 kB to the entry, or says why"; each step raises the baseline in its own PR. **Decided (2026-12-20):** replaced by a phase-2 budget on total startup JS (`PHASE2_BASELINE_BYTES` = 846,584 after S13, +5 kB per step, +20 kB for S14–S17), because the bundler moves library code in and out of the entry chunk (`6a04af8`). |
| S13-02 | Copying a selection that contains formulas puts only `text/plain` (Markdown with TeX) on the clipboard. That is the S05 behaviour, but S15 (copy as rich text, FR-EXPORT-03) will want HTML too. | S15 adds the HTML flavour in the same handler (`onMathCopy` in `render/math.ts` is the place) with the formula as SVG or image, and keeps the TeX as the plain-text flavour. |
| S13-03 | Inline line breaking is off (`linebreaks.inline: false`): a very long inline formula overflows the text column instead of wrapping. | Accept; long formulas belong in display math, which scrolls sideways. |
| S13-04 | Insert from the help wraps any entry in `$…$` outside math, including display examples such as `aligned` or `cases`. This is the spec's rule. | Accept; alternatively wrap entries marked `display` in `$$` on lines of their own. |
| S13-05 | Headings that contain math: the heading id is computed from the TeX source text (`assignHeadingIds` runs before typesetting), and the outline shows the TeX (FR-NAV-10 is S14). | Accept for S13; S14 decides the outline text. |
| S13-06 | A ```` ```math ```` block is drawn as display math with no code chrome (no language label, no copy button). Selecting it copies the fenced source. | Accept. |
| S13-07 | Ctrl+Space (open the list anywhere in math) switches the input source on macOS by default, so it may never reach the app there; typing `\` and a letter still opens the list. | Accept; Windows is the main platform. |
| S13-08 | `npm run perf` and the e2e suites (including `s13-math.test.mjs`) were not run (Windows only). The MathJax chunk is about 1.4 MB, parsed the first time a formula comes into view. That cost is not measured yet. | Run both on the VM before verifying; the startup targets should not change, because nothing new loads at startup. |
| S13-09 | MathJax and its font are Apache-2.0. Distributing them asks for their licence text, and the app and README have no third-party notice yet (Mermaid, CodeMirror, Lucide, DOMPurify have none either). | **Owner decides:** add a "Third-party licences" file to the release (generated from `node_modules`) and a line in About, probably as a separate small change for all dependencies. |
| S13-10 | Not checked in the real app: the macOS build was not launched (another MdTiger instance was running), and WKWebView and WebView2 were not seen at all; the check was in Chromium through the browser host. | Owner's manual checks §4.3, plus a look at the macOS build. |
