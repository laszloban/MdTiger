// Code block language hints (FR-CODE-09) and the one place that resolves a fence's language tag
// (FR-CODE-01): the rendered view's highlighter (render/code.ts), the completion list and the marker for
// unknown tags all use `languageFor`, so they never disagree.

import { acceptCompletion, autocompletion, type Completion, type CompletionContext, type CompletionResult, startCompletion } from "@codemirror/autocomplete";
import { LanguageDescription, syntaxTree } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { type EditorState, type Extension, Prec } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, keymap, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { fuzzyBest } from "../core/fuzzy";
import { mathCompletionSource } from "./mathCompletion";

// ------------------------------------------------------------ resolving a tag

/** Names documents use that the language data does not list under that spelling. */
export const ALIASES: Record<string, string> = {
  ps1: "powershell",
  pwsh: "powershell",
  psm1: "powershell",
  posh: "powershell",
  console: "shell",
  terminal: "shell",
  patch: "diff",
  udiff: "diff",
  cs: "csharp",
  "c#": "csharp",
  docker: "dockerfile",
  ini: "properties",
  cfg: "properties",
  conf: "properties",
};

/** The language description for a fence's language tag, or null (plain monospace). */
export function languageFor(lang: string): LanguageDescription | null {
  const name = ALIASES[lang.toLowerCase()] ?? lang;
  return (
    LanguageDescription.matchLanguageName(languages, name, true) ??
    LanguageDescription.matchLanguageName(languages, lang, true) ??
    // Some tags are file extensions (`md`, `ps1`, `yml`).
    LanguageDescription.matchFilename(languages, `file.${lang}`)
  );
}

/** `mermaid` and `math` (TeX, S13) are drawn by the app itself, so they are known without a language parser. */
const APP_DRAWN = new Set(["mermaid", "math"]);
export function isKnownLanguage(tag: string): boolean {
  return APP_DRAWN.has(tag.toLowerCase()) || languageFor(tag) !== null;
}

// ------------------------------------------------------------ the list

export interface FenceLanguage {
  /** What is inserted. */
  tag: string;
  /** The language's own name (C#). */
  name: string;
  /** Other spellings that also work (cs, c#), without the tag itself. */
  aliases: string[];
  /** Everything the query is matched against: the tag, the name and every alias. */
  search: string[];
}

/** The tag a language is offered under: its lower-cased name if that is a plain word (python, json), else its first alias (csharp, cpp). */
function tagOf(d: LanguageDescription): string {
  const n = d.name.toLowerCase();
  if (/^[a-z][a-z0-9_-]*$/.test(n)) return n;
  return d.alias[0] ?? n.replace(/\s+/g, "-");
}

let list: FenceLanguage[] | null = null;

/** Every language of `@codemirror/language-data`, with the extra spellings of `ALIASES` added to the one they point to. */
export function fenceLanguages(): readonly FenceLanguage[] {
  if (list) return list;
  const extra = new Map<LanguageDescription, string[]>();
  for (const key of Object.keys(ALIASES)) {
    const d = languageFor(key);
    if (d) extra.set(d, [...(extra.get(d) ?? []), key]);
  }
  list = languages.map((d) => {
    const tag = tagOf(d);
    const seen = new Set([tag.toLowerCase()]);
    const aliases: string[] = [];
    for (const a of [...d.alias, ...d.extensions, ...(extra.get(d) ?? [])]) {
      const x = a.toLowerCase();
      if (!seen.has(x)) {
        seen.add(x);
        aliases.push(x);
      }
    }
    return { tag, name: d.name, aliases, search: [tag, d.name, ...aliases] };
  });
  list.push({ tag: "mermaid", name: "Mermaid", aliases: [], search: ["mermaid", "Mermaid"] });
  // A ```math block is TeX math drawn with MathJax (S13, #14); "tex" and "latex" are found too, but they insert `math`.
  list.push({ tag: "math", name: "Math (TeX)", aliases: [], search: ["math", "Math (TeX)", "tex", "latex", "mathtex"] });
  list.sort((a, b) => a.tag.localeCompare(b.tag));
  return list;
}

/** The languages that match what has been typed so far, best first (all of them for an empty query). */
export function matchFenceLanguages(query: string): FenceLanguage[] {
  const q = query.trim();
  if (!q) return [...fenceLanguages()];
  const scored: { l: FenceLanguage; score: number }[] = [];
  for (const l of fenceLanguages()) {
    const base = fuzzyBest(q, l.search);
    if (base === null) continue;
    // The tag itself first, then the name, then spellings.
    scored.push({ l, score: base + (l.tag.toLowerCase().startsWith(q.toLowerCase()) ? 100 : 0) });
  }
  return scored.sort((a, b) => b.score - a.score || a.l.tag.localeCompare(b.l.tag)).map((s) => s.l);
}

// ------------------------------------------------------------ finding the info string

/** Fence characters at the start of a line, allowing a list or quote prefix, then the (partial) info string up to the cursor. */
const FENCE_BEFORE = /^([ \t>]*(?:(?:[-*+]|\d+[.)])[ \t]+)?)(`{3,}|~{3,})[ \t]*([^\s`]*)$/;

export interface FenceInfo {
  /** Start of the info string's first word. */
  from: number;
  /** End of that word (it is replaced when a language is chosen). */
  to: number;
  /** What has been typed of it, up to the cursor. */
  typed: string;
}

/** The info string of the opening fence the cursor is in, or null. Looks at the cursor's line and the syntax tree around it only. */
export function fenceInfoAt(state: EditorState, pos: number): FenceInfo | null {
  const line = state.doc.lineAt(pos);
  const before = line.text.slice(0, pos - line.from);
  const m = FENCE_BEFORE.exec(before);
  if (!m) return null;
  const markFrom = line.from + m[1].length;
  // The opening mark of a FencedCode, not its closing one: the first CodeMark child is where the block starts.
  const tree = syntaxTree(state);
  let node = tree.resolveInner(markFrom, 1);
  while (node && node.name !== "FencedCode") {
    if (node.parent === null) return null;
    node = node.parent;
  }
  const open = node.getChild("CodeMark");
  if (!open || open.from !== markFrom) return null;
  const from = pos - m[3].length;
  const rest = /^[^\s`]*/.exec(line.text.slice(pos - line.from))![0];
  return { from, to: pos + rest.length, typed: m[3] };
}

/** The completion source: the languages, filtered by the word typed after an opening fence. */
export function fenceCompletionSource(ctx: CompletionContext): CompletionResult | null {
  const info = fenceInfoAt(ctx.state, ctx.pos);
  if (!info) return null;
  const options: Completion[] = matchFenceLanguages(info.typed).map((l) => ({
    label: l.tag,
    detail: `${l.name}${l.aliases.length ? `, also ${l.aliases.slice(0, 6).join(", ")}` : ""}`,
    apply: l.tag,
  }));
  return { from: info.from, to: info.to, options, filter: false };
}

// ------------------------------------------------------------ unknown tags

const unknownMark = Decoration.mark({ class: "cm-unknown-lang", attributes: { title: "Unknown language: no highlighting" } });

/** Marks the language tag of every opening fence in the visible text that no highlighter knows. */
function unknownTags(view: EditorView): DecorationSet {
  const marks: ReturnType<typeof unknownMark.range>[] = [];
  const tree = syntaxTree(view.state);
  for (const { from, to } of view.visibleRanges) {
    tree.iterate({
      from,
      to,
      enter(n) {
        if (n.name !== "CodeInfo") return undefined;
        const text = view.state.sliceDoc(n.from, n.to);
        const lead = text.length - text.trimStart().length;
        const tag = text.trim().split(/\s+/)[0] ?? "";
        // `{.python}` style attributes and empty tags are not ours to judge.
        if (tag && !tag.startsWith("{") && !isKnownLanguage(tag)) marks.push(unknownMark.range(n.from + lead, n.from + lead + tag.length));
        return false;
      },
    });
  }
  return Decoration.set(marks, true);
}

const unknownLanguagePlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = unknownTags(view);
    }
    update(u: ViewUpdate) {
      if (u.docChanged || u.viewportChanged || syntaxTree(u.startState) !== syntaxTree(u.state)) this.decorations = unknownTags(u.view);
    }
  },
  { decorations: (v) => v.decorations },
);

// ------------------------------------------------------------ the extension

/** The list (opens by typing after an opening fence, Ctrl+Space reopens it, Enter or Tab accepts) and the marker for unknown tags. */
export function fenceLanguageSupport(): Extension {
  return [
    // The TeX commands inside math share the one list (S13, FR-MD-08).
    autocompletion({ override: [fenceCompletionSource, mathCompletionSource], icons: false, maxRenderedOptions: 60 }),
    // Tab accepts too; with no list open it falls through to the list indent keys.
    Prec.highest(keymap.of([{ key: "Tab", run: acceptCompletion }])),
    unknownLanguagePlugin,
  ];
}

/** Opens the list now if the cursor is in an opening fence's info string (after the Code block command). */
export function showFenceLanguages(view: EditorView): void {
  if (fenceInfoAt(view.state, view.state.selection.main.head)) startCompletion(view);
}
