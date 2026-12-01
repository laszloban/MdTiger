// No two commands share a shortcut, and none clashes with an editor key.
// main.ts registers the file, tab, find, view and outline commands; their
// shortcuts are read from its source, so a new one is checked here too.

import { historyKeymap } from "@codemirror/commands";
import { describe, expect, it } from "vitest";
import mainSource from "../main.ts?raw";
import { editorKeymap, normalizeKeyName } from "../editor/createEditor";
import { FORMAT_COMMANDS } from "../editor/formatCommands";
import { CommandRegistry, parseShortcut } from "./commands";

function shortcutsInMain(): string[] {
  const src = mainSource;
  const out: string[] = [];
  for (const m of src.matchAll(/shortcut: "([^"]+)"/g)) out.push(m[1]);
  for (const m of src.matchAll(/altShortcuts: \[([^\]]*)\]/g)) for (const s of m[1].matchAll(/"([^"]+)"/g)) out.push(s[1]);
  return out;
}

describe("shortcuts", () => {
  const formatting = FORMAT_COMMANDS.flatMap((c) => (c.shortcut ? [c.shortcut] : []));
  const all = [...shortcutsInMain(), ...formatting];

  it("finds the shortcuts of main.ts and the formatting commands", () => {
    expect(shortcutsInMain().length).toBeGreaterThan(15);
    expect(formatting).toContain("Mod-b");
  });

  it("are unique across the whole app", () => {
    const seen = new Map<string, number>();
    for (const s of all) seen.set(normalizeKeyName(s), (seen.get(normalizeKeyName(s)) ?? 0) + 1);
    const dupes = [...seen].filter(([, n]) => n > 1).map(([k]) => k);
    expect(dupes).toEqual([]);
  });

  it("all follow the keyboard-layout rules (parseShortcut throws on Ctrl+Alt and on ` [ ] \\)", () => {
    for (const s of all) expect(() => parseShortcut(s)).not.toThrow();
    // Plain Alt+digit (headings, S08-03) is fine; Ctrl+Alt is AltGr and parseShortcut refuses it.
    for (const s of formatting) expect(s).not.toMatch(/(Mod|Ctrl)-.*Alt|Alt-.*(Mod|Ctrl)/);
  });

  it("formatting command ids are unique", () => {
    const ids = FORMAT_COMMANDS.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("the editor's own keymap does not bind a formatting shortcut", () => {
    const own = new Set(formatting.map(normalizeKeyName));
    const bound = [...editorKeymap, ...historyKeymap].flatMap((b) => [b.key, b.win].filter((k): k is string => !!k)).map(normalizeKeyName);
    expect(bound.filter((k) => own.has(k))).toEqual([]);
  });

  it("every formatting command registers, and its shortcut is found", () => {
    const registry = new CommandRegistry(false);
    for (const def of FORMAT_COMMANDS) registry.register({ id: def.id, label: def.label, shortcut: def.shortcut, run: () => {} });
    const ev = (init: KeyboardEventInit) => new KeyboardEvent("keydown", init);
    expect(registry.find(ev({ key: "b", code: "KeyB", ctrlKey: true }))?.id).toBe("format.bold");
    // Hungarian layout: Shift+8 gives "(" but the physical key is Digit8.
    expect(registry.find(ev({ key: "(", code: "Digit8", ctrlKey: true, shiftKey: true }))?.id).toBe("format.bullet");
    expect(registry.find(ev({ key: "Enter", code: "Enter", ctrlKey: true }))?.id).toBe("format.toggleTask");
    // Headings: Alt+1 to 6 and Alt+0 by physical key; AltGr (Ctrl+Alt) and Ctrl+Shift+3 (zoom "+" on a Hungarian layout) are not theirs.
    expect(registry.find(ev({ key: "1", code: "Digit1", altKey: true }))?.id).toBe("format.heading1");
    expect(registry.find(ev({ key: "6", code: "Digit6", altKey: true }))?.id).toBe("format.heading6");
    // Alt+0 is matched by the typed character: the Hungarian 0 key has code Backquote, and code Digit0 types "ö" there.
    expect(registry.find(ev({ key: "0", code: "Backquote", altKey: true }))?.id).toBe("format.paragraph");
    expect(registry.find(ev({ key: "0", code: "Digit0", altKey: true }))?.id).toBe("format.paragraph");
    expect(registry.find(ev({ key: "0", code: "Numpad0", altKey: true }))?.id).toBe("format.paragraph");
    expect(registry.find(ev({ key: "ö", code: "Digit0", altKey: true }))).toBeUndefined();
    expect(registry.find(ev({ key: "~", code: "Digit1", altKey: true, ctrlKey: true }))).toBeUndefined();
    expect(registry.find(ev({ key: "+", code: "Digit3", ctrlKey: true, shiftKey: true }))).toBeUndefined();
  });
});
