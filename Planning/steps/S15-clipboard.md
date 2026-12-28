# S15 – Clipboard: rich text in and out, pasted images

| | |
|---|---|
| **Depends on** | S12 (v1.0) |
| **Requirements** | FR-EDIT-12 (paste rich text as Markdown), FR-EXPORT-03 (copy the selection as rich text), FR-LINK-04 (paste an image from the clipboard); FR-CODE-08 (code stays plain text) must keep holding |
| **Spike reference** | none |

## 1. Goal

Text copied from Word, Outlook or a web page arrives in MdTiger as Markdown,
not as a flat run of words. Text copied out of MdTiger arrives in Word,
Outlook and Teams formatted, while code always stays plain text. A screenshot
on the clipboard can be pasted straight into a document: MdTiger saves it next
to the document and inserts a relative image link.

## 2. Scope

**In:** converting clipboard HTML to Markdown on paste in Source and Split
(Ctrl+V and the context menu's Paste), a "Paste as plain text" command, clean
HTML for copies from the Rendered view, a "Copy as rich text" command for the
Source and Split editor, pasted images saved to `./images/` beside the document,
the Rust commands that read the clipboard's HTML and image formats and save the
image, on Windows, macOS and Linux.

**Out:** RTF input or output (HTML only), pasting into the Rendered view (it
is read-only), images inside pasted HTML (they become links to their original
URL, nothing is downloaded: NFR-03), deleting an image file again when the
paste is undone, a setting to turn rich paste off (the plain-text command
covers it), the HTML export (S16).

## 3. Design and tasks

### 3.1 HTML to Markdown (`src/clipboard/htmlToMarkdown.ts`)

- Our own converter over a `DOMParser` document (inert: no scripts run and no
  images load), no new dependency. It knows what the clipboard HTML of the
  usual sources looks like:
  - **Word / Outlook:** `MsoNormal` paragraphs, list paragraphs with
    `mso-list: lN levelM` (the bullet or number sits in a
    `mso-list: Ignore` span, which is dropped and tells bullet from number),
    `MsoTitle` / `Heading` styles, conditional comments.
  - **Google Docs:** the `<b style="font-weight:normal" id="docs-internal-guid…">`
    wrapper, bold and italic as `font-weight: 700` / `font-style: italic`
    spans.
  - **Browsers:** ordinary semantic HTML, the `<!--StartFragment-->` markers.
- Output: ATX headings, `**bold**`, `*italic*`, `~~strike~~`, `` `code` ``,
  links (`[text](url)`, autolinks when text and URL match), images
  (`![alt](src)`, only `http(s)` sources; `data:` and `file:` images are
  dropped with their alt text), bullet, numbered and nested lists, task items
  from checkboxes, blockquotes, fenced code from `<pre>` (language from a
  `language-x` class), horizontal rules, line breaks, and GFM pipe tables
  (header row from `<th>` or the first row; `|` escaped; cell line breaks as
  `<br>`). Characters that would start Markdown by accident (`*`, `_`, `#`
  at a line start, `[`, `` ` ``, `\`) are escaped in text.
- Whitespace: collapsed like HTML does, except inside `<pre>`; non-breaking
  spaces become spaces; at most one blank line between blocks.
- **When not to convert** (`isRichHtml`): HTML that carries no structure
  (only spans and divs with colours, which is what VS Code and most IDEs put
  next to copied code) is pasted as its plain text, so pasting code stays
  exact.

### 3.2 Paste (`src/clipboard/paste.ts`)

- One `paste` listener on the document in the capture phase, active only when
  the event targets the active tab's editor (Source or Split). It reads
  `clipboardData` synchronously (the paste event is the one place WebView2
  hands out the clipboard without a permission prompt):
  1. **Image:** an `image/*` file and no `text/plain` (a screenshot, "Copy
     image" in a browser) → save it (§3.4) and insert `![](images/<name>)`.
  2. **Rich text:** `text/html` that is rich (§3.1), and the cursor is not
     inside a code block, inline code or front matter → the converted
     Markdown.
  3. Anything else → CodeMirror's own paste (unchanged).
- Inserting is one transaction with `userEvent: "input.paste"`, so it is one
  undo step (FR-EDIT-12). A pasted block that starts or ends mid-line gets
  the blank lines a block needs around it.
- **Context menu Paste** (`edit.paste`) does the same through the shell:
  `host.clipboardHtml()` and, on Windows, `host.clipboardSaveImage()`; text
  fields still get plain text.
- **Paste as plain text** (`edit.pastePlain`, Ctrl+Shift+V): always the
  clipboard's plain text.

### 3.3 Copy as rich text (`src/clipboard/copyRich.ts`)

- **Rendered view, Ctrl+C:** a selection inside one code block stays
  plain-only (FR-CODE-08, unchanged). Any other selection goes out as
  `text/plain` (the selected text, as before) plus `text/html` made from the
  selection by `clipboardHtml()`:
  - classes, ids, `data-*`, inline styles, event handlers, buttons, code-block
    chrome (label, copy button) and fold toggles are removed;
  - a code block becomes `<pre style="font-family: Consolas, 'Courier New',
    monospace">` with the raw code text only, no colours or background
    (FR-EXPORT-03's mixed case);
  - images get absolute `file:///` URLs (the view's `asset:` URLs mean
    nothing to Word); Mermaid diagrams go as their source in a monospace
    block; math (S13) as its TeX with delimiters;
  - task checkboxes become `[ ]` / `[x]` text; tables keep a 1 px border
    so they stay tables in Outlook and Teams.
  The light palette only: no theme colours go out, so a copy from the dark
  theme pastes readable into a white page.
- **Source and Split:** Ctrl+C stays plain Markdown (unchanged). The command
  **Copy as rich text** (`edit.copyRich`, in the palette and in the editor's
  context menu when there is a selection) renders the selected Markdown with
  the normal renderer and puts the same clean HTML plus the Markdown as plain
  text on the clipboard. In the Rendered view the command copies the
  selection as Ctrl+C does.

### 3.4 Pasted images (`src-tauri/src/clipboard.rs`)

- `save_pasted_image` (raw request body: the image bytes; the document path
  in a header): checks the bytes are PNG, JPEG, GIF, WebP or BMP by their
  magic number, creates `<document folder>/images/`, writes
  `pasted-YYYYMMDD-HHMMSS.<ext>` (a `-2`, `-3`, … suffix if that exists)
  with a new-file open (never overwrites), and returns the relative path
  with forward slashes.
- `clipboard_html`: Windows reads the registered "HTML Format" (CF_HTML) and
  cuts out the fragment by its `StartFragment`/`EndFragment` offsets; macOS
  and Linux use `arboard`'s `get().html()`. "" when there is none.
- `clipboard_save_image` (Windows, context menu): the registered "PNG"
  format if present, else `CF_DIB` converted to PNG with the `png` crate
  (already in the lock file through Tauri); saved as above. macOS and Linux
  answer "not available" (Ctrl+V works there through the paste event).
- An untitled document has no folder: the paste is refused with the hint
  "Save the document first to paste an image".
- Both commands go into both handler lists in `main.rs`.

### 3.5 Integration

- `src/main.ts`: mounts the paste listener, registers `edit.pastePlain` and
  `edit.copyRich`. `src/render/rich.ts`: the copy listener calls the rich
  copy after the code-only check. `src/ui/contextMenu.ts`: Paste goes
  through the rich paste; the editor's "Copy as rich text" group.
- Errors (NFR-11): any failure is logged and shown as a status hint; the
  paste then falls back to plain text. Never a dialog.

## 4. Tests

### 4.1 Unit

- Converter: headings, inline marks, links, images, nested and mixed lists,
  task items, quotes, code, tables (escaping, header from the first row),
  whitespace, escaping, Word list paragraphs, Google Docs wrapper, VS Code
  HTML is not rich.
- Paste: the decision (image, rich, plain; code-block context), block
  spacing, one undo step.
- Rich copy: chrome and attributes removed, code blocks plain monospace,
  image URLs, task boxes, Copy as rich text from Markdown source.
- Rust: CF_HTML fragment parsing, image type detection, unique names, DIB to
  PNG, the relative path, refusing unknown bytes.

### 4.2 End to end (`tests/e2e/s15-clipboard.test.mjs`, Windows)

- HTML put on the clipboard (CF_HTML through PowerShell) pastes as Markdown
  with Ctrl+V and with the context menu in Source and Split; one undo
  removes it; inside a code block it pastes as text; Ctrl+Shift+V gives the
  plain text.
- A bitmap on the clipboard pastes into a saved document: the file is in
  `images/` and the link is inserted; in an untitled document only the hint.
- Copy in Rendered gives an HTML format whose code part has no colours;
  Copy as rich text from Source gives HTML.
- The test saves the clipboard text first and puts it back afterwards.

### 4.3 Manual

- Paste from Word (headings, bullets, a numbered list, a table), from
  Outlook, from a web page in Edge and Chrome, from Google Docs.
- Copy a Rendered selection with a heading, a list, a table and a code block
  into Word, Outlook and Teams: formatted text, the code unformatted in
  monospace. The same from the dark theme.
- Win+Shift+S, then Ctrl+V into a saved document: the image shows in
  Rendered.
- The same on macOS and Linux (Ctrl+V / Cmd+V).

## 5. Done when

All tests in §4 pass, earlier suites stay green, and the owner has checked
§4.3.

## 6. Implementation notes

Done 2026-12-20 (branch `claude/s15-clipboard-3f0c42`, PR into `phase-2`).

**Files.** New: `src/clipboard/htmlToMarkdown.ts` (converter), `paste.ts` (decision, literal context, insertion),
`copyRich.ts` (clean HTML, selection fragment, writing both formats), `clipboard.ts` (`mountClipboard`, Copy as rich
text, the menu's rich paste), `src-tauri/src/clipboard.rs` (three commands), `tests/e2e/s15-clipboard.test.mjs`.
Changed, each in one place: `main.ts` (mount, `edit.copyRich`, `edit.pastePlain`), `render/rich.ts` (the copy
listener), `ui/contextMenu.ts` (optional `pasteRich` in `EditHost`, `paste({ plain })`, the "Copy as rich text"
entry), `host/*` (three methods), `main.rs` (module and both handler lists), `Cargo.toml` (`png`),
`tests/e2e/lib/app.mjs` (`runClipboardPs` is exported), README (feature line, shortcut row).

**Lazy loading (after merging S13).** `tools/check-bundle.mjs` gives S14 to S17 together 20 kB (5 kB each) of growth
in total startup JavaScript over the S13 size (846,584 bytes). The converter, the HTML cleaner, image paste, the menu's rich paste and Copy
as rich text are in a lazily loaded chunk (`src/clipboard/impl.ts`, about 15 kB, via `lazy.ts`), preloaded
2.5 s after startup. In the startup chunk stay only the paste listener (it must read the event while it is live:
before the chunk is there, a paste with HTML or an image is cancelled at once and finished when it has loaded), the
loader, the copy hook in `rich.ts` and the command registrations. The lazy chunk must not import the editor or the
renderer: Rolldown then splits the shared modules into extra startup chunks; `clipboard.ts` passes the Markdown
renderer in instead. Startup JavaScript 848,837 bytes (+2,253 over S13); entry chunk 487,380 bytes.

**Dependency.** `png = "0.18"` as a direct dependency, the version Tauri already pulls in (the lock file gains one
line, nothing new is downloaded). No front-end dependency: the converter is our own (about 400 lines), so it can
handle Word's `mso-list` paragraphs and Google Docs' wrapper, and the main chunk grew by about 15 kB
(startup JavaScript 858,869 of 940,000 bytes).

**Things a later session should know.**

- The paste event is the only way the page gets the clipboard's HTML and image files without WebView2's permission
  prompt; the listener is on `document` in the capture phase and calls `stopPropagation` only when it handles the
  paste, so CodeMirror's own paste (and its line-ending handling) stays in charge of plain text.
- CodeMirror's `toText` splits inserted text by the document's line separator only: a CRLF document needs the
  pasted `\n` turned into `state.lineBreak` first, or the pasted lines become one line with embedded `\n`.
- Rich paste is skipped when the HTML has no structure (`isRichHtml`): VS Code and most IDEs put colour-only HTML
  (`white-space: pre` spans) next to copied code, and converting that would lose the code's exact text.
- `cleanHtml` strips every attribute except a short list, then adds the few inline styles it wants (monospace
  `pre` and `code`, table borders); the order matters. `tools/colors.test.mjs` forbids colour literals under
  `src/`, so the table border has no colour (it takes the text colour of the target document).
- Rendered copy: the fragment of a selection loses its ancestors, so `selectionFragment` re-wraps it in the inline
  marks and headings around it, and in the table or list when the selection spans rows or items.
- The image bytes go to Rust as the raw IPC body (`invoke(cmd, Uint8Array, { headers })`), not as a JSON number
  array; the document path and name stem travel percent-encoded in headers.
- Windows-only Rust (`#[cfg(windows)]`) cannot be compiled on macOS through the app crate (Tauri's build script
  fails cross), but the blocks were checked by copying `clipboard.rs` into a scratch crate and running
  `cargo check --target x86_64-pc-windows-msvc`; Windows CI compiles the real thing.
- E2E: `app.key("Ctrl+V", { commands: ["paste"] })`, like the S05 copy test with `commands: ["copy"]`; the suite
  saves the user's clipboard (text, or an image as PNG) before it starts and puts it back afterwards.

**Tests.** Vitest 474 at first, 526 after merging S13 (31 new in `src/clipboard/`, 2 changed in `contextMenu.test.ts`), cargo 60 (8 new),
`npm run typecheck` clean, startup bundle within budget. The S15 e2e suite (7 tests) was written but **not run**:
it needs Windows. A smoke test in Chromium (the Vite dev server with a synthetic paste and copy event) confirmed the
paste listener, the Markdown insertion, the rendered copy handler and the untitled-image hint.

## 7. Open issues

| ID | Issue | Proposal |
|---|---|---|
| S15-01 | Rich paste is the default for Ctrl+V and the menu's Paste (FR-EDIT-12 kept plain text as the default only "until then"). There is no setting; **Paste as plain text** (Ctrl+Shift+V) is the way out. | Accept. A setting can follow if the owner misses one. |
| S15-02 | Ctrl+C in Source and Split stays plain Markdown. Copy as rich text is a command (palette, editor context menu with a selection) without a default shortcut: Ctrl+Shift+C is Inline code. In the Rendered view Ctrl+C is always rich (minus code). | Accept; the owner can bind a key in Settings. |
| S15-03 | Undoing an image paste removes the link, not the file in `images/`. | Accept: MdTiger never deletes the user's files by itself. |
| S15-04 | macOS and Linux: the context menu's Paste cannot paste an image (`clipboard_save_image` answers "none" there; reading images through `arboard` needs its `image-data` feature, which pulls in the `image` crate). Ctrl+V / Cmd+V goes through the paste event and should work, but is **not verified** on WKWebView or WebKitGTK. | Check Cmd+V with a screenshot on macOS and Ctrl+V on Linux; add the native path only if the paste event does not deliver images there. |
| S15-05 | macOS and Linux: whether WKWebView and WebKitGTK hand the paste event the source's `text/html` (WebKit may sanitise it) is **not verified**. Without HTML the paste stays plain text, so nothing breaks. | Manual check §4.3. |
| S15-06 | Copy as rich text from Source renders the selection on its own: reference-style links and footnotes defined outside the selection show as text. | Accept. |
| S15-07 | Images in copied HTML are `file:///` URLs (web images keep their URL). Word loads them; Outlook may or may not, depending on its settings; Teams does not take local images. Nothing is embedded as data. | Accept for now; embedding belongs with the HTML export (S16) if wanted. |
| S15-08 | The Rendered copy's plain-text part is the browser's selection text. When S13 (math) is merged, formulas appear as TeX in the HTML part (`data-tex`, as S13's step file specifies) but the plain-text part depends on S13's own copy handling. | Check after both are merged into `phase-2` (note left for S13). |
| S15-09 | Converter limits: emphasis right before punctuation after a letter (`a**(b)**`) is not valid Markdown emphasis; Word's numbered lists are renumbered from 1 (the list's own numbers are not kept); `rowspan` is flattened; images inside pasted HTML are linked only when they are `http(s)` (no download, NFR-03). | Accept; fix cases the owner meets in real use. |
| S15-11 | Copying a Rendered selection that contains formulas goes through S13's math copy, so the copy is the TeX as plain text only, with no rich HTML. | Accept; a combined copy (HTML with `$…$` for the formulas) can follow if wanted. |
| S15-12 | A Rendered copy in the first ~2.5 s after startup, before the lazy clipboard chunk has loaded, is the browser's own copy (its HTML carries the theme's inline styles), not the cleaned HTML. | Accept: a copy event cannot wait for a chunk to load. |
| S15-10 | The e2e suite restores the clipboard's text or image only; other formats the user had (e.g. Word's rich formats) are not restored. | Accept (test machine). |
