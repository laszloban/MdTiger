// Everything of S15 that is loaded lazily (see lazy.ts). It must not import the editor or the renderer: modules shared
// with the startup chunk that pull in other lazy chunks would be split into extra startup chunks. clipboard.ts hands
// in what it needs (the Markdown renderer).

export { applyPaste, copyRich, markdownToClipboardHtml, pasteRich } from "./actions";
export { copyRenderedRich } from "./copyRich";
