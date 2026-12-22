# Changelog

## [1.1.0] - unreleased

### Added

- TeX math: `$…$`, `$$…$$` and ```` ```math ```` blocks rendered with MathJax, offline; autocomplete for TeX commands inside math; a TeX math help panel.
- Live preview: edit in place, with the line under the cursor shown as Markdown and the rest rendered.
- GitHub alert blocks (`> [!NOTE]`, `[!TIP]`, `[!IMPORTANT]`, `[!WARNING]`, `[!CAUTION]`).
- Mermaid: colours from the theme, a zoom and pan view, export of a diagram as SVG or PNG.
- Clipboard: paste rich text (Word, browsers) as Markdown, copy as rich text, paste an image (saved next to the document).
- Export to a self-contained HTML file; line numbers for code blocks (setting); copy button for inline code.
- Table structure edits (rows, columns, move, alignment), search across all open tabs, autosave and spell checking (both off by default).
- Folder browser: a Files tab next to the outline shows the folder of the active file, or a folder you open (Open folder…, command line, drag and drop).
- macOS (universal) and Linux (deb, AppImage) builds.
- Each release is submitted to winget (`winget install MdTiger.MdTiger`).

### Changed

- The outline shows headings as plain text, without Markdown markup.
- "Show in folder" selects the file.

### Fixed

- macOS: Print… (Cmd+P) opens the print dialog; before, nothing happened. It uses the margins set for PDF export.
- macOS: a file or folder opened from Finder (double-click, Open With) or dropped on the Dock icon opens; before, MdTiger only started or came to the front.

## [1.0.0] - 2026-12-18

First release.

### Added

- Rendered, Source and Split modes per tab; one Markdown parser for the editor and the rendered view.
- Code blocks you can select and copy as plain text, Mermaid diagrams, tables, task lists, images, links.
- Outline sidebar with heading folding, find and replace in Source and Rendered views, link history.
- Formatting toolbar and table tools; light, dark and follow-system themes; custom styles (CSS).
- Settings, command palette, rebindable shortcuts, own context menu, window position memory.
- Reload prompts for files changed outside MdTiger; drafts and session restore; recovery from sleep, hibernate and renderer crashes.
- Print and direct PDF export.
- Per-user installer (no admin rights) with `.md` / `.markdown` registration and a tiger document icon; portable zip.
