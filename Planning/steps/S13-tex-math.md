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

(filled in by the implementing session)

## 7. Open issues

(filled in by the implementing session)
