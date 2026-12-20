// The formatting commands as registry entries (FR-EDIT-07). The pure functions
// live in formatting.ts and tables.ts; this table adds the ids, labels and
// default shortcuts, so the registry, the toolbar and the shortcut test read
// the same list.
//
// Shortcuts follow the keyboard-layout rule (IMPLEMENTATION_PLAN §3): no
// Ctrl+Alt, digits by physical key, no ` [ ] \ keys.

import type { TransactionSpec } from "@codemirror/state";
import type { EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import type { CommandRegistry } from "../core/commands";
import type { TaskMemory } from "../render/tasks";
import {
  insertLink,
  insertRule,
  setHeading,
  toggleBold,
  toggleCodeBlock,
  toggleInlineCode,
  toggleItalic,
  toggleList,
  toggleQuote,
  toggleStrike,
  toggleTask,
} from "./formatting";
import { showFenceLanguages } from "./fenceLanguages";
import { insertTable, standardizeAllTables, standardizeTableAt } from "./tables";
import { editTable, tableEditWhy, type TableEdit } from "./tableEdit";

export interface FormatDef {
  id: string;
  label: string;
  shortcut?: string;
  run: (state: EditorState, memory?: TaskMemory) => TransactionSpec | null;
  /** Why the command does not apply to the editor's state (table structure: the cursor is not in a table); null when it does. Greyed while it says why. */
  why?: (state: EditorState) => string | null;
}

/** The structural table edits (FR-TABLE-04, S17). No default shortcuts: the user can bind them. */
export const TABLE_EDIT_COMMANDS: readonly { id: string; label: string; edit: TableEdit }[] = [
  { id: "table.rowAbove", label: "Insert row above", edit: "rowAbove" },
  { id: "table.rowBelow", label: "Insert row below", edit: "rowBelow" },
  { id: "table.deleteRow", label: "Delete row", edit: "deleteRow" },
  { id: "table.colLeft", label: "Insert column left", edit: "colLeft" },
  { id: "table.colRight", label: "Insert column right", edit: "colRight" },
  { id: "table.deleteCol", label: "Delete column", edit: "deleteCol" },
  { id: "table.moveColLeft", label: "Move column left", edit: "moveColLeft" },
  { id: "table.moveColRight", label: "Move column right", edit: "moveColRight" },
  { id: "table.alignLeft", label: "Align column left", edit: "alignLeft" },
  { id: "table.alignCenter", label: "Align column center", edit: "alignCenter" },
  { id: "table.alignRight", label: "Align column right", edit: "alignRight" },
  { id: "table.alignNone", label: "Remove column alignment", edit: "alignNone" },
];

export const FORMAT_COMMANDS: readonly FormatDef[] = [
  { id: "format.bold", label: "Bold", shortcut: "Mod-b", run: toggleBold },
  { id: "format.italic", label: "Italic", shortcut: "Mod-i", run: toggleItalic },
  { id: "format.strike", label: "Strikethrough", shortcut: "Mod-Shift-x", run: toggleStrike },
  { id: "format.code", label: "Inline code", shortcut: "Mod-Shift-c", run: toggleInlineCode },
  { id: "format.codeBlock", label: "Code block", shortcut: "Mod-Shift-k", run: toggleCodeBlock },
  { id: "format.link", label: "Link", shortcut: "Mod-k", run: insertLink },
  { id: "format.paragraph", label: "Paragraph", shortcut: "Alt-@0", run: setHeading(0) },
  ...[1, 2, 3, 4, 5, 6].map((n) => ({ id: `format.heading${n}`, label: `Heading ${n}`, shortcut: `Alt-${n}`, run: setHeading(n) })),
  { id: "format.bullet", label: "Bulleted list", shortcut: "Mod-Shift-8", run: toggleList("bullet") },
  { id: "format.numbered", label: "Numbered list", shortcut: "Mod-Shift-7", run: toggleList("numbered") },
  { id: "format.task", label: "Task list", shortcut: "Mod-Shift-9", run: toggleList("task") },
  { id: "format.toggleTask", label: "Toggle task", shortcut: "Mod-Enter", run: (s, m) => toggleTask(s, m) },
  { id: "format.quote", label: "Quote", shortcut: "Mod-Shift-q", run: toggleQuote },
  { id: "format.rule", label: "Horizontal rule", run: insertRule },
  { id: "table.insert", label: "Insert table", run: (s) => insertTable(s, 3, 3) },
  { id: "table.standardize", label: "Standardize table", run: standardizeTableAt },
  { id: "table.standardizeAll", label: "Standardize all tables", run: standardizeAllTables },
  ...TABLE_EDIT_COMMANDS.map((t) => ({ id: t.id, label: t.label, run: (s: EditorState) => editTable(s, t.edit), why: (s: EditorState) => tableEditWhy(s, t.edit) })),
];

export interface FormatHost {
  /** The editor that formatting acts on (null: no document). */
  view(): EditorView | null;
  /** Task memory of the active document (keeps an `X` across unticking). */
  tasks(): TaskMemory | undefined;
  /** Whether the command is allowed now (document open, Source or Split mode, no text field focused, and not inside code unless it is the matching code toggle). */
  enabled(commandId: string): boolean;
}

/** Runs a pure command on the active editor: one transaction, then the editor gets the focus back. */
export function applyFormat(host: FormatHost, run: FormatDef["run"]): boolean {
  const view = host.view();
  if (!view) return false;
  const spec = run(view.state, host.tasks());
  if (spec) view.dispatch(spec);
  view.focus();
  return !!spec;
}

export function registerFormatCommands(registry: CommandRegistry, host: FormatHost): void {
  for (const def of FORMAT_COMMANDS) {
    registry.register({
      id: def.id,
      label: def.label,
      shortcut: def.shortcut,
      enabled: () => {
        if (!host.enabled(def.id)) return false;
        const v = host.view();
        return !def.why || (!!v && def.why(v.state) === null);
      },
      run: () => {
        applyFormat(host, def.run);
        // The Code block command leaves the cursor in the info string: offer the languages right away (FR-CODE-09).
        if (def.id === "format.codeBlock") {
          const v = host.view();
          if (v) showFenceLanguages(v);
        }
      },
    });
  }
}
