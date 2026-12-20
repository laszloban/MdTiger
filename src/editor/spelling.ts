// Spell checking in the source editor (FR-EDIT-09, S17), off by default. The
// webview's own spell checker does the work (no dictionaries are bundled):
// the editor content gets `spellcheck="true"`, and code, URLs, HTML and front
// matter get `spellcheck="false"` marks, so they are not underlined.
// `autocorrect` and `autocapitalize` stay off (CodeMirror's defaults): the
// platform must never change the text by itself (FR-FILE-03).

import { syntaxTree } from "@codemirror/language";
import { RangeSetBuilder, type Extension } from "@codemirror/state";
import type { Compartment } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from "@codemirror/view";

/** Syntax nodes whose text is not prose. */
export const NO_SPELL_NODES = new Set(["InlineCode", "FencedCode", "CodeBlock", "URL", "Autolink", "HTMLTag", "HTMLBlock", "CommentBlock", "Comment", "ProcessingInstructionBlock", "FrontMatter", "LinkLabel", "FootnoteLabel"]);

const noSpell = Decoration.mark({ attributes: { spellcheck: "false" } });

function build(view: EditorView): DecorationSet {
  const b = new RangeSetBuilder<Decoration>();
  const tree = syntaxTree(view.state);
  for (const { from, to } of view.visibleRanges) {
    tree.iterate({
      from,
      to,
      enter(n) {
        if (!NO_SPELL_NODES.has(n.name)) return;
        if (n.to > n.from) b.add(Math.max(n.from, from), Math.min(n.to, to), noSpell);
        return false;
      },
    });
  }
  return b.finish();
}

const codeNotChecked = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = build(view);
    }
    update(u: ViewUpdate) {
      if (u.docChanged || u.viewportChanged || syntaxTree(u.startState) !== syntaxTree(u.state)) this.decorations = build(u.view);
    }
  },
  { decorations: (v) => v.decorations },
);

function spelling(on: boolean): Extension {
  return on ? [EditorView.contentAttributes.of({ spellcheck: "true", autocorrect: "off", autocapitalize: "off" }), codeNotChecked] : [];
}

/** Switches spell checking in a live editor (`editor.spellcheck`; the app does it for every open tab and each new one).
 *  `spellSlot` is createEditor's compartment, passed in: importing it from there would make the bundler pull shared
 *  library code into the startup chunk (S17, about 10 kB). */
export function setSpellcheck(view: EditorView, on: boolean, spellSlot: Compartment): void {
  const now = spellSlot.get(view.state);
  if ((Array.isArray(now) && now.length > 0) === on) return; // already so: no transaction on every tab change
  view.dispatch({ effects: spellSlot.reconfigure(spelling(on)) });
}
