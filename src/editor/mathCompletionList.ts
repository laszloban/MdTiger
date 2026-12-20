// The TeX command options of the math autocomplete (S13, FR-MD-08), loaded the first time the list opens
// (mathCompletion.ts decides when it answers). Ranking: exact match, then the typed prefix, then other
// matches; within each, the commonly used commands first, then alphabetical.

import { type Completion, type CompletionResult, snippet } from "@codemirror/autocomplete";
import type { EditorView } from "@codemirror/view";
import { HELP_LABEL, type MathKind, MAX_OPTIONS, mathCompletionHooks } from "./mathCompletion";
import { previewTex, TEX_COMMANDS, type TexCommand } from "./texCommands";

/** How the commands are ranked for what was typed after the backslash (`al` for `\al`). */
export function rankCommands(typed: string, commands: readonly TexCommand[] = TEX_COMMANDS): TexCommand[] {
  const q = typed.toLowerCase();
  const scored: { c: TexCommand; s: number }[] = [];
  for (const c of commands) {
    const name = c.name.slice(1);
    let s: number;
    if (name === typed) s = 4000;
    else if (name.startsWith(typed)) s = 3000;
    else if (name.toLowerCase().startsWith(q)) s = 2500;
    else if (q && (c.keys ?? []).some((k) => k.toLowerCase().startsWith(q))) s = 2000;
    else if (q && (name.toLowerCase().includes(q) || (c.keys ?? []).some((k) => k.toLowerCase().includes(q)))) s = 1000;
    else if (!q) s = 1000;
    else continue;
    if (c.common) s += 500;
    scored.push({ c, s });
  }
  return scored.sort((a, b) => b.s - a.s || a.c.name.localeCompare(b.c.name)).map((x) => x.c);
}

/** The rendered preview of a command: MathJax SVG, filled in when it is ready. */
function preview(c: TexCommand): () => HTMLElement {
  return () => {
    const box = document.createElement("div");
    box.className = "math-preview";
    const pic = document.createElement("div");
    pic.className = "math-preview-pic";
    pic.textContent = previewTex(c);
    const desc = document.createElement("div");
    desc.className = "math-preview-desc";
    desc.textContent = c.desc;
    box.append(pic, desc);
    void mathCompletionHooks.typeset?.(previewTex(c), true).then((r) => {
      if ("svg" in r) {
        pic.innerHTML = r.svg;
        pic.classList.add("ready");
      }
    });
    return box;
  };
}

/** The options for what was typed after the backslash (`typed`), replacing `from`..`to`. */
export function mathCompletions(kind: MathKind, from: number, to: number, typed: string): CompletionResult {
  const options: Completion[] = rankCommands(typed)
    .slice(0, MAX_OPTIONS)
    .map((c) => {
      let body = kind === "inline" && c.inline ? c.inline : c.snippet;
      // A last stop after the command, so Tab from the last argument leaves the braces (environments have theirs inside).
      if (body && !body.includes("${}")) body += "${}";
      return {
        label: c.name,
        detail: c.desc,
        type: "math",
        info: preview(c),
        apply: body ? snippet(body) : c.name,
      };
    });
  options.push({
    label: HELP_LABEL,
    detail: typed ? `Look up ${typed} in the TeX math help` : "Open the TeX math help",
    type: "math-help",
    // The typed word stays; only the help opens.
    apply: (view: EditorView) => {
      view.focus();
      mathCompletionHooks.openHelp?.(typed);
    },
  });
  return { from, to, options, filter: false };
}
