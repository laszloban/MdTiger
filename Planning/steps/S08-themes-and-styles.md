# S08 – Themes (light, dark, follow system) and styles

| | |
|---|---|
| **Depends on** | S07 |
| **Requirements** | FR-STYLE-01 (Light / Dark / Follow system), FR-STYLE-02 … FR-STYLE-05, FR-STYLE-06 (added 2026-12-01), FR-MERMAID-04 |
| **Spike reference** | `spike/frontend/src/styles.css` (structure only) |

## 1. Goal

A polished look in both light and dark, with a three-way theme choice
(**Light, Dark, Follow system**; default Follow system) that switches live,
title bar included; clearly distinct headings; a few built-in rendering
styles; user-defined styles; font/size/zoom controls; and a three-way
width switch for the rendered view. The tiger icon's
orange is the accent color.

## 2. Scope

**In:** color tokens for both themes, theme switching (UI, setting, live OS
following, window title bar, no flash at startup), editor and code
highlighting colors, Mermaid theme, rendering styles, custom user styles,
fonts, content width, rendered width mode, zoom.

**Out:** the full settings panel (S09; this step adds the toolbar/menu
controls and settings keys it needs).

## 3. Design and tasks

### 3.1 Tokens (`src/styles/tokens.css`)

- All colors as custom properties on `:root[data-theme="light"]` and
  `:root[data-theme="dark"]`: background, surface, raised surface, border,
  text, muted text, accent, accent text, selection, find-match, current
  match, link, code background, code tokens (keyword, string, number,
  comment, type, function, operator, punctuation, heading markers in
  source), banner, focus ring.
- **Accent:** derived from the icon gradient (dark orange ~`#C4561A` to
  light ~`#F2A541`). Pick an accent that reaches 4.5:1 contrast for text on
  it in both themes (likely a darker orange in light, lighter in dark) and
  note the final values in the implementation notes.
- Body text and muted text meet WCAG AA (4.5:1) on their backgrounds in
  both themes; check with a small script and record the ratios.
- Replace every remaining hard-coded color from earlier steps.

### 3.2 Theme switching (`src/ui/theme.ts`)

- Setting `theme`: `"system"` (default), `"light"`, `"dark"`.
- **Follow system:** `matchMedia("(prefers-color-scheme: dark)")` and its
  `change` event switch live, without reload, while the app is open.
- **Title bar:** call Tauri's window `setTheme(null | "light" | "dark")` so
  the native title bar follows (null = system).
- **Control:** a toolbar button showing the current choice's icon (sun /
  moon / monitor) that opens a small menu with the three options, the
  current one checked. Also in the app menu under *View → Theme*, and as
  palette commands (`theme.light`, `theme.dark`, `theme.system`).
- **No flash at startup:** the window background must match the theme
  before the page paints. Rust reads the `theme` setting at startup (and,
  for `system`, the Windows `AppsUseLightTheme` registry value) and sets
  the window background color before showing it; the front end sets
  `data-theme` before the first paint (inline in `index.html` from a value
  Rust passes, or the first thing in `main.ts`).
- Switching re-renders Mermaid diagrams with `default` or `dark` theme
  (FR-MERMAID-04); code highlighting and the editor switch by CSS only.

### 3.3 Headings (FR-STYLE-02)

H1–H6 clearly different in the rendered view: size scale (e.g. 2.0, 1.6,
1.3, 1.15, 1.0 em, 0.9 em uppercase-small for H6), weight, spacing above
and below, a bottom rule on H1 and H2, accent-tinted H1 in the *Document*
style. In the source editor, heading lines are bold with a slightly larger
size for H1–H3.

### 3.4 Rendering styles (FR-STYLE-03)

`src/styles/render/*.css`, each scoped to `.rendered[data-style="…"]`, each
working in both themes:

| Style | Character |
|---|---|
| `github` (default) | Close to GitHub's Markdown look. |
| `document` | Serif body, wider margins, print-like spacing. Never adds heading numbers. |
| `compact` | Smaller spacing and font, for dense technical documents. |

Picker in the toolbar *View* menu and the palette; setting `style`.

### 3.5 Custom styles (FR-STYLE-04)

- Format: **CSS** (decided by the technology, Q7). Files in
  `%APPDATA%\MdTiger\styles\*.css` (or the profile dir in tests). Each file
  appears in the style picker by file name, after the built-in ones.
- A custom style is loaded after the built-in style it names in a first-line
  comment (`/* base: github */`, default `github`), so it only overrides
  what it changes. It applies only to the rendered content
  (`.rendered` scope); document the available tokens and classes in
  `docs/custom-styles.md` with one example (heading colors, fonts, code
  block look, tables).
- The style is re-read when chosen and when the file changes while active
  (watch the folder).
- Remote `@import` and `url(http…)` in custom CSS are blocked by the CSP
  (NFR-03); local fonts via `local()` work. Note it in the doc.
- Command *Open styles folder*.

### 3.6 Fonts, size, width, zoom (FR-STYLE-05)

- Settings: `font.body`, `font.mono`, `font.size` (px), `content.width`
  (px). Defaults: system UI font (Segoe UI), Cascadia Mono /
  Consolas, 16 px, **800 px** (the current `--render-width`, which the user
  confirmed: roughly an A4 page at 11 pt; keep it).
- Zoom of the content (rendered and source, not the toolbar): Ctrl+wheel,
  Ctrl+Plus, Ctrl+Minus, Ctrl+0. On a Hungarian layout `+` is Shift+3 and
  `0` sits left of `1`, so match the typed character (`+`, `-`, `0`) as
  well as the numpad keys (`NumpadAdd`, `NumpadSubtract`, `Numpad0`); range
  50–300 %; shown briefly in the status bar; stored per app (`zoom`).

### 3.7 Rendered width mode (FR-STYLE-06)

Most Markdown is read on screen, and AI-written tables are usually wider
than the text column. A three-way switch lets the reader give them room
without losing the comfortable text width.

- Setting `content.widthMode`: `"fixed"` (default) | `"tables"` | `"full"`.
  One value for the whole app (all tabs), applied live, persisted.
- **Fixed:** today's look: everything within `content.width` (800 px),
  centred. Wide tables scroll horizontally (FR-TABLE-01).
- **Wide tables:** paragraphs, lists, headings, code blocks and Mermaid stay
  at `content.width`. A table that fits the text column is unchanged. A
  wider one breaks out of the column up to the full pane width (minus the
  normal side padding), centred on the pane; if it is still wider, it
  scrolls horizontally as before. Tables inside lists and quotes break out
  the same way.
- **Full width:** `content.width` is ignored; everything uses the pane
  width minus the side padding.
- Applies to the rendered pane in Rendered and Split mode. The Source editor
  is unaffected. Print (S11) always uses the page width.
- **UI:** a segmented three-button control on the toolbar (Lucide icons,
  no Unicode glyphs; tooltips *Fixed width*, *Wide tables*, *Full width*);
  the active one stays highlighted like the mode buttons. It is shown only
  while a rendered pane is visible. Three commands
  (`view.width.fixed`, `view.width.tables`, `view.width.full`) and
  `view.width.cycle`, in the View menu and later the palette (S09). No
  default shortcut (S08-01).
- **Reading position:** switching re-flows the text, so keep the block at
  the top of the view at the top (same anchor logic as the outline jump),
  and don't let the outline highlight or Split scroll sync jump.
- Implementation hint: CSS only, driven by a `data-width-mode` attribute on
  the rendered pane. Do it with container units on the existing size
  container (`.rendered-pane`), not JS measuring, so that resizing the
  window or the outline sidebar needs no code.

## 4. Tests

### 4.1 Unit

- Theme resolution: setting × OS preference → applied theme.
- Contrast script (`tools/contrast.mjs`) passes for both token sets; run it
  in `npm test`.
- Custom style parsing of the `base:` comment.

### 4.2 End to end (`tests/e2e/s08-themes.test.mjs`)

1. Default setting is `system`; with CDP
   `Emulation.setEmulatedMedia({features:[{name:"prefers-color-scheme",value:"dark"}]})`
   the app switches to dark live (`data-theme`, body background), and back
   to light when the emulation changes, without reload.
2. Choose *Light* while the OS is dark → stays light; *Dark* while light →
   dark; the menu shows the checked option and the toolbar icon matches.
3. The choice persists across an app restart.
4. Mermaid diagram re-rendered with dark colors after switching (SVG
   background/text color changes).
5. Styles: switching `github` → `document` → `compact` changes H1 computed
   font size/family; headings H1–H6 have strictly decreasing font sizes in
   every style.
6. Custom style: drop `big-headings.css` into the profile styles folder →
   appears in the picker → choosing it changes H1 color; editing the file
   updates it live.
7. Zoom: Ctrl+Plus three times → content font size larger, toolbar
   unchanged; Ctrl+0 resets.
8. Width mode, with a fixture holding a paragraph, a narrow table, a
   12-column table, a code block and a Mermaid diagram, window 1600 px wide:
   *Fixed* → all at most 800 px; *Wide tables* → the paragraph, code block,
   diagram and narrow table unchanged, the wide table wider than 800 px and
   within the pane; *Full width* → the paragraph wider than 800 px. The
   choice survives a restart; the first visible heading stays put when
   switching; in Split the Source pane width is unchanged.
9. No remaining hard-coded colors: a test scans `src/**/*.css|ts` for hex
   / `rgb(` colors outside `tokens.css` and the render style files.
10. Earlier suites still pass.

### 4.3 Manual

- Switch Windows between light and dark (Settings → Personalisation →
  Colors) while MdTiger is open with *Follow system*: content and title bar
  follow within a second.
- Start in dark mode: no white flash.
- Width mode on a real document with wide AI-written tables: *Wide tables*
  reads well on a wide and a narrow window, and with the outline open.
- Both themes look good with `showcase.md`, including code, tables,
  Mermaid, banners, dialogs and the outline.

## 5. Done when

All tests pass with `npm run check`, manual checks done, open issues listed.

## 6. Implementation notes

**Result:** `npm run check` passes: typecheck, 298 Vitest tests, 25 `cargo test` tests, release build, 91 end-to-end
tests (80 earlier + 11 in `tests/e2e/s08-themes.test.mjs`; the last full run had only test 6b failing, fixed in the template and re-run green on its own). The manual checks (§4.3 and the list at the end of these notes) are left to the
user. The suites were run in full several times; before the last full green run S04 flaked twice in single runs (a Split scroll check, a mode-switch
click; green five times in a row when run alone, probably the machine in use).
**S05 test 8 hardened (earlier step's test):** it clicked a task box right after the document appeared; two images above it load ~90 ms later
and push the box 27 px down, so the click missed. It started to fail reproducibly once startup got slightly slower (S08 awaits the style list and
settings before building the layout). The test now waits for the two loaded images before it scrolls and clicks. No app change.

**Follow-ups after the first verification (2026-12-01)**
- **S08-03:** the heading shortcuts are now **Alt+1…6** (headings) and **Alt+0** (paragraph), matched by `code`, plain Alt only. Toolbar tooltips and
  the Heading dropdown take the labels from the commands, so they show Alt+n. S07's e2e tests and S07's step file (shortcut table, with a dated note)
  were updated; `shortcuts.test.ts` checks Alt+digit, that AltGr (Ctrl+Alt) and Ctrl+Shift+3 do not match them, and still forbids Ctrl+Alt. No other
  command uses plain Alt+digit (Alt+Left/Right stay free for S11). The lists stay on Ctrl+Shift+7/8/9.
- **`docs/examples/default-template.css`** (linked from `docs/custom-styles.md`; a copy is in `%APPDATA%\MdTiger\styles\default-template.css`): the GitHub
  look written out, `/* base: github */`, both token blocks in full, the font variables (set on `.rendered`, because `:root` values are overridden by the
  inline values from the settings), and a commented rule for every rendered element incl. the highlight classes and Mermaid. E2E test 6b compares ~17
  selectors x 17 properties (H1 to H6, p, link, inline code, code blocks, token colours, kbd, th, td, ...) with and without it in light and dark: equal.
  Editing the template changes the page live (also in 6b).
- **Bug found by 6b and fixed:** the app's own global `kbd { ... }` rule (empty state hint) is unlayered, so since the `render` layer it beat the layered
  `.rendered-doc kbd` and kbd in documents had the toolbar background. It is now `kbd:not(.rendered kbd)`. No other bare element rule exists in `base.css`.

**What was built**
- `src/styles/tokens.css`: every colour, as `:root[data-theme="light"]` and `:root[data-theme="dark"]` blocks with the same token names (a test
  checks that). New tokens besides the old ones: `--accent-text`, `--fg-on-accent`, `--bg-selection`, `--focus-ring`, `--danger-bg`,
  `--danger-border`. `base.css` and all TypeScript contain no colour any more: `tools/colors.test.mjs` (in `npm test`) scans `src/**/*.css|ts`
  for hex / `rgb(` / `hsl(` outside `tokens.css` and `src/styles/render/`.
- **Accent** (derived from the icon gradient `#C4561A` to `#F2A541`): light `--accent #bb4f15` (white text on it 4.95:1), `--accent-text #b24a12`
  (5.41:1 on the page); dark `--accent #f2a541` with dark text `#1b1d21` (8.22:1). Contrast ratios of the main pairs (all pairs are in
  `tools/contrast.mjs`, `PAIRS`; it also runs in `npm test`):

  | Pair | Light | Dark |
  |---|---|---|
  | text on page | 15.80 | 13.48 |
  | text on code background | 14.35 | 11.50 |
  | muted text on page / on toolbar | 6.17 / 5.56 | 7.03 / 6.16 |
  | text on accent | 4.95 | 8.22 |
  | link on page | 5.67 | 7.66 |
  | code comment on code background (the lowest syntax colour) | 4.90 | 5.65 |
  | danger on page | 6.54 | 7.39 |
- `src/ui/theme.ts`: `resolveTheme(setting, osDark)`, `mountTheme`. `data-theme` on `<html>`; `matchMedia("(prefers-color-scheme: dark)")` `change`
  switches live; the window title bar through the new Host method `setWindowTheme(null | "light" | "dark")` (Rust command `set_window_theme`,
  `window.set_theme`; no new capability). It is mounted first in `main.ts`, right after the settings load.
- **No flash at startup** (`src-tauri/src/theme.rs`): before the window is built Rust reads `theme` from `settings.json` (for `system`:
  `reg query ...AppsUseLightTheme`, no console window, no new crate) and creates the window with `.theme(...)` and
  `.background_color(...)` (the `--bg` of that theme). The window is still created hidden and shown after the first frame; the front end sets
  `data-theme` before it builds the layout. Not testable by CDP: manual check.
- **Toolbar** (right end, `#view-bar`): width switch (`#width-switch`), theme button (`#theme-menu-button`, icon sun / moon / monitor by the
  *setting*, `data-theme` = the setting, menu `#theme-menu`, items `#theme-menu-light|dark|system`) and the View menu (`#view-menu-button`,
  Rendering style, Rendered width, Open styles folder). The app menu got the same sections (Theme, Rendering style, Rendered width) after the
  file items. `src/ui/menu.ts` grew: any icon, a function for the items, `section` headings, `checked` (radio items, check mark), `run` items
  without a command, `alignRight`, `beforeOpen` (the style list is read when the menu opens).
- **Commands:** `theme.light|dark|system`, `style.github|document|compact`, `style.openFolder`, `view.width.fixed|tables|full|cycle`,
  `view.zoomIn|zoomOut|zoomReset`. No default shortcuts (S08-01); the palette (S09) will list them.
- **Settings keys:** `style` (`github`, `document`, `compact`, `custom:<name>`), `font.body`, `font.mono`, `font.size`, `content.width`,
  `content.widthMode`, `zoom`, plus the existing `theme`. Invalid values (zoom outside 50 to 300, width mode unknown, font size outside 8 to 40,
  width outside 320 to 4000) are ignored on load. There is no settings UI for fonts, size and width: S09.
- **Headings** (FR-STYLE-02) live in the three style files: github 2.0 / 1.6 / 1.3 / 1.15 / 1.0 / 0.9 em (H6 muted, uppercase), rules under H1 and H2;
  document 2.1 / 1.7 / 1.35 / 1.15 / 1.0 / 0.9, serif, H1 in the accent colour with an accent rule, H4 and H5 italic; compact 1.7 / 1.4 / 1.2 / 1.1 / 1.0 / 0.9.
  Sizes strictly decrease in every style (test 5). In the source editor heading lines are bold (700) and larger for H1 to H3 (as before, bolder).
- **Styles** (`src/styles/render/{github,document,compact}.css`): selectors `:root[data-style="x"] .rendered ...`. `<html data-style>` holds the
  built-in style that applies (for a custom style its base) and `data-custom` the custom file name; the rendered document element carries the
  new class `rendered` next to `rendered-doc`. **All rendered-view rules (the S04 to S05 section of `base.css` and the three style files) sit in
  the CSS cascade layer `render`; custom styles are unlayered, so they win whatever the specificity.**
- **Custom styles** (`src/ui/appearance.ts`, Rust `src-tauri/src/styles.rs`): `*.css` in `<settings dir>\styles\` (`%APPDATA%\MdTiger\styles`, or
  `<profile>\styles` in tests). Host: `stylesList`, `styleRead`, `stylesDir` (creates the folder). `parseBase` reads `/* base: document */` from the
  first line (default github; unknown bases give github). The CSS goes into `<style id="custom-style">`, appended last in `<head>`. While a custom
  style is active its file is polled once a second (mtime), and a deleted file falls back to GitHub with a status hint. `docs/custom-styles.md`
  documents tokens, selectors, an example and the CSP limit.
- **Fonts, size, zoom:** CSS variables on `<html>` set live from the settings (`--font-body`, `--font-mono`, `--font-size-content`,
  `--render-width`, `--zoom`). Rendered text is `font.size x zoom`; the source editor is `font.size x 0.875 x zoom`; the width of the text column is
  `content.width x zoom` (like a browser zoom: at 300 % there are not fewer characters per line). The toolbar and tabs do not scale. A font chosen in
  `font.body` replaces the serif of the document style (`--font-body-doc`).
- **Zoom input** (`src/ui/zoom.ts`): steps 50, 67, 80, 90, 100, 110, 125, 150, 175, 200, 250, 300 %. Ctrl+Plus, Ctrl+Minus and Ctrl+0 are matched by
  the **typed character** (`+`, `-`, `0`; also `=` for the US layout) and the numpad keys by code (`NumpadAdd`, `NumpadSubtract`, `Numpad0`); never with
  Alt. Ctrl+wheel (any pointer position) zooms too. The handler is a capture listener on `document`, before the command dispatcher. The status bar shows
  `Zoom 125%` for 1.5 s (`layout.setStatus(text, ms)`).
- **Width mode** (`content.widthMode`, one value for the app): `data-width-mode` on every `.rendered-pane` (set on creation by `attachRendered`
  and on change for all tabs). CSS only, container units of the pane (`100cqw`). *Full*: `max-width: none`. *Wide tables*: a `.table-wrap` is
  `width: max-content; min-width: 100%; max-width: max(100%, 100cqw - 56px)`, centred with `left: 50%; translateX(-50%)`; a still wider table scrolls inside.
  `keepReadingPosition` (main.ts) keeps the block that was at the top of the rendered view at exactly the same screen position after the switch (and
  after zoom). The switch is hidden in Source mode. Test hooks: `window.__mdtiger.theme`, `.appearance`.
- Mermaid (FR-MERMAID-04, S05-07): `setMermaidThemeSource(() => dark ? "dark" : "default")`; `theme.onApplied` calls `doc.rich.rerenderDiagrams()`
  for every tab (the SVG cache is keyed by theme, so switching back is instant). The red of the Mermaid error box is now `--danger*`.

**Deviations and decisions**
- **Selectors:** the spec says `.rendered[data-style="..."]`; the style attribute is on `<html>` (`:root[data-style="x"] .rendered`), so one attribute
  serves every tab and no per-view bookkeeping is needed. Custom CSS is written against `.rendered` as specified.
- **The custom-style scope is by convention** (selectors under `.rendered`), not enforced: a custom file may also restyle the chrome. See S08-04.
- **Custom style folder is polled** (1 s while a custom style is active) instead of watched: no file-watching crate yet (S10 needs one for external
  changes and can switch this over). S08-05.
- **`tools/colors.test.mjs` and `tools/contrast.test.mjs`** are Vitest tests in `tools/` (config includes `tools/**/*.test.mjs`) because they
  read files with Node APIs and `tsconfig` has no Node types. The "no hard-coded colours" test is therefore a unit test, not part of the e2e file.
- **Heading shortcuts moved to Alt+1…6 / Alt+0** (S08-03, decided 2026-12-01): Ctrl+Shift+3 types `+` on a Hungarian layout, which is zoom in.
  Alt+1…6 are matched by `code` (Digit1…6), Alt+0 by the typed character `0` (shortcut syntax `Alt-@0`: on a Hungarian layout that key has code Backquote and Digit0 types ö); plain Alt only (AltGr = Ctrl+Alt never matches); labels, S07's tests and S07's shortcut list were updated.
- **Tables in lists and quotes** break out too, but they are centred on their indented block and capped 8 em short of the pane edge (an exact pane
  centre would need the indent in CSS). S08-06.
- The theme/width/view controls need about 150 px at the toolbar's right end: at the 640 px minimum window the formatting group overflows one or
  two buttons earlier into its `...` menu (S07's test still passes).
- Existing tab inline style: `.rendered-doc` font is now set by `font-family` and `font-size` instead of the `font` shorthand.

**Gotchas for later steps**
- Colours: add them to **both** blocks of `tokens.css` and (if text) to `PAIRS` in `tools/contrast.mjs`; `colors.test.mjs` fails on a literal colour.
- Rendered-view CSS belongs in `@layer render { ... }` or custom styles will not win; anything outside the layer beats a custom style.
- `window.__mdtiger.settings.set(...)` is the quickest way for a test to switch style, theme, zoom or width mode (all apply synchronously).
- Under CDP, `Emulation.setEmulatedMedia` drives the theme tests; `Emulation.setDeviceMetricsOverride` gives a wide layout viewport (the window is
  1280 px) but real mouse clicks are then off: click with `element.click()` in the page.
- A table wider than the pane in *Wide tables* mode scrolls inside `.table-wrap`; the wrapper's `transform` makes it a containing block for
  fixed-position children (none today).
- Shell heredocs mangle backslashes (again): the Rust files with Windows paths were repaired with the editor tool. Write such files with the editor tools.

**Dependencies added:** none (no npm package, no crate). Lucide icons used: `Sun`, `Moon`, `Monitor`, `SlidersHorizontal`, `Check`,
`RectangleVertical`, `TableProperties`, `RectangleHorizontal`.

**Manual checks for the user (§4.3 and more)**
- Windows Settings > Personalisation > Colors: switch between light and dark with *Follow system*: content and title bar follow within a second.
- Start MdTiger with Windows in dark mode (and with the setting `dark`): no white flash at startup (also try resizing the window quickly).
- *Wide tables* on a real document with wide AI-written tables, on a wide and a narrow window, and with the outline open; text stays at 800 px.
- Both themes with `showcase.md`: code, tables, Mermaid, banners (open a file, change it on disk), dialogs (close a modified tab) and the outline.
- Ctrl+Plus / Ctrl+Minus / Ctrl+0 on the real Hungarian keyboard (and numpad +/-), Ctrl+wheel, and that the toolbar does not zoom.
- Put your own CSS in the styles folder (docs/custom-styles.md has an example), choose it, edit it while it is active.

**Verified by the user (2026-12-01):** manual checks 1–5 passed; Alt+1…6 / Alt+0 headings and the default template checked on the Hungarian layout.

## 7. Open issues

| ID | Issue | Proposal |
|---|---|---|
| S08-01 | Default shortcut for cycling the width mode. | None by default; the user can bind `view.width.cycle` in S09. **Decided (2026-12-01): as proposed.** |
| S08-02 | Width mode per app or per tab. | **Per app** (one remembered choice for all tabs). **Decided (2026-12-01): as proposed.** |
| S08-03 | On a Hungarian layout Ctrl+Plus is Ctrl+Shift+3, which is also the shortcut of *Heading 3* (S07, by physical key). Zoom matches the typed `+` and wins; Heading 3 has no working shortcut there. | **Decided (2026-12-01):** heading shortcuts move to Alt+1…6 and Alt+0 (by `code`, plain Alt); zoom keeps the typed `+`. Done in S08. |
| S08-04 | Custom CSS is not confined to `.rendered`: a file may also restyle the toolbar. The spec says it "applies only to the rendered content". | Leave it by convention (documented in `docs/custom-styles.md`): a user who writes `body { }` restyles their own app. Enforcing it would mean parsing and rewriting CSS. **Decided (2026-12-01): as proposed.** |
| S08-05 | The styles folder is polled (1 s, only while a custom style is active) instead of watched. | Fine for now; S10 adds a file watcher for external changes and can take this over. **Decided (2026-12-01): as proposed.** |
| S08-06 | Wide tables inside lists and quotes are centred on their indented block and stop 8 em short of the pane edge, not exactly centred on the pane. | Accept: exact centring needs the nesting indent in CSS. **Decided (2026-12-01): as proposed.** |
| S08-07 | Mermaid colours are Mermaid's own built-in `default` and `dark` themes, not derived from our tokens (code highlighting and the error box use the tokens). | Accept for v1; a `base` theme with `themeVariables` from the tokens would match the accent, if wanted later. **Decided (2026-12-01): as proposed.** |
| S08-08 | No settings UI for `font.body`, `font.mono`, `font.size`, `content.width` yet; the keys work from `settings.json`. | S09 (settings panel). **Decided (2026-12-01): as proposed.** |
| S08-09 | The new toolbar group (about 150 px) makes the formatting group overflow earlier at narrow widths. | Accept; if it hurts, the theme button can move into the View menu below 760 px. **Decided (2026-12-01): as proposed.** |
