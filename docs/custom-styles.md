# Custom rendering styles

MdTiger renders Markdown with one of three built-in styles (**GitHub**, **Document**, **Compact**).
You can add your own: a custom style is a plain **CSS file**. Put it in the styles folder and it appears in
the style picker (toolbar *View* menu, or the app menu) after the built-in ones, by file name.

Open the folder with *View → Open styles folder*. It is `%APPDATA%\MdTiger\styles\`.
Files are shared between people by copying them.

## How a style is applied

- A custom style is loaded **after** the built-in style it builds on, so it only overrides what it changes.
  Name the base in a comment on the **first line**; without it the base is `github`:

  ```css
  /* base: document */
  ```

  Valid bases: `github`, `document`, `compact`.
- It only changes the **rendered view** (selectors starting with `.rendered`). The toolbar, tabs and the
  source editor keep their look.
- The file is read when you choose the style and again whenever it changes on disk while the style is
  active (checked about once a second), so you can edit it next to the open document and watch the result.
- Your rules always win over the built-in ones, whatever their specificity.
- **Settings win over styles.** A value the user sets in *Settings → Appearance* beats any style, built-in or custom:
  *Body font* and *Monospace font* (they replace `--font-body` / `--font-mono` and the document's `font-family`), *Font size*,
  *Zoom*, *Content width* and *Full width* (MdTiger appends one more stylesheet after yours with `!important` rules).
  A setting that is empty (fonts) or still at its default (size 16, width 800, zoom 100 %) means "the style's own", so your
  style can choose them. A font you set on a single element (say `h1 { font-family: Georgia }`) is your style's choice and stays.
- If the file is deleted while it is active, MdTiger falls back to GitHub and says so in the status bar.

## Start from the template

[`examples/default-template.css`](examples/default-template.css) reproduces the built-in GitHub look exactly and sets **everything**
a custom style can change (all colour tokens of both themes, the fonts, and a rule for every rendered element), each with a comment.
Copy it into the styles folder under a new name, change what you want, and delete what you do not need.

## Selectors

Everything lives under `.rendered`:

| Selector | What it is |
|---|---|
| `.rendered` | the document |
| `.rendered h1` … `.rendered h6` | headings |
| `.rendered p`, `ul`, `ol`, `li`, `blockquote`, `hr`, `a`, `code`, `kbd` | the usual elements |
| `.rendered pre`, `.rendered .code-block` | code blocks (`.code-block` wraps the `pre`; `.code-lang` is its label) |
| `.rendered .table-wrap`, `table`, `th`, `td` | tables (`.table-wrap` scrolls a wide table) |
| `.rendered .mermaid-block` | a diagram |
| `.rendered .task-box` | a task list checkbox |
| `.rendered .footnotes` | the footnote section |

## Colours: tokens

Colours come from custom properties that differ between the light and the dark theme. Use them (instead of
fixed colours) and your style works in both themes:

`--bg` `--bg-chrome` `--bg-sidebar` `--bg-code` `--bg-zebra` `--fg` `--fg-muted` `--border` `--accent`
`--accent-text` `--fg-on-accent` `--tok-link` `--tok-heading` `--tok-keyword` `--tok-string` `--tok-number`
`--tok-comment` `--tok-type` `--tok-property` `--tok-name` `--tok-operator` `--danger`

Fonts and sizes: `--font-body`, `--font-mono`, `--font-size-content`, `--zoom` (1 = 100 %).

Colours that must differ per theme can use the theme attribute on the page root:

```css
:root[data-theme="dark"] .rendered h1 { color: #ffb86c; }
```

## Example

```css
/* base: github */

/* Orange, large headings with a rule */
.rendered h1,
.rendered h2 {
  color: var(--accent-text);
  border-bottom: 3px solid var(--accent);
}
.rendered h1 { font-size: 2.6em; }

/* A serif body and a bigger line height */
.rendered {
  font-family: Georgia, "Times New Roman", serif;
  line-height: 1.8;
}

/* A framed code block with a coloured edge */
.rendered pre {
  border: 1px solid var(--border);
  border-left: 5px solid var(--accent);
  border-radius: 0;
}

/* Tables: header in the accent colour, narrow cells */
.rendered th {
  background: var(--accent);
  color: var(--fg-on-accent);
}
.rendered th,
.rendered td {
  padding: 4px 8px;
}
```

## Limits

- Remote `@import` and `url(http…)` are **blocked** (MdTiger makes no network requests of its own: the
  content security policy refuses them). Local fonts work through `local("Font Name")`; a font installed
  on the computer can also simply be named in `font-family`.
- The width of the text column is not a style matter: use the content width setting and the width switch
  in the toolbar (*Fixed width*, *Wide tables*, *Full width*).
- Heading numbers are not added by any built-in style.
