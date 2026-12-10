import { describe, expect, it } from "vitest";
import { CommandRegistry } from "./commands";
import { canonicalShortcut, findConflict, formatShortcut, recordShortcut, sanitizeOverrides, type KeyLike } from "./keys";

const key = (init: Partial<KeyLike> & { key: string; code: string }): KeyLike => ({ ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...init });
const rec = (init: Partial<KeyLike> & { key: string; code: string }) => recordShortcut(key(init));

describe("recording a shortcut", () => {
  it("writes modifiers in a fixed order (Mod, Alt, Shift) and lower-cases letters", () => {
    expect(rec({ key: "B", code: "KeyB", ctrlKey: true, shiftKey: true })).toEqual({ shortcut: "Mod-Shift-b" });
    expect(rec({ key: "x", code: "KeyX", ctrlKey: true })).toEqual({ shortcut: "Mod-x" });
    expect(rec({ key: "x", code: "KeyX", altKey: true, shiftKey: true })).toEqual({ shortcut: "Alt-Shift-x" });
  });

  it("waits while only modifiers are down", () => {
    expect(rec({ key: "Control", code: "ControlLeft", ctrlKey: true })).toEqual({ pending: true });
    expect(rec({ key: "Shift", code: "ShiftLeft", shiftKey: true })).toEqual({ pending: true });
  });

  it("refuses Ctrl+Alt (AltGr) with a hint", () => {
    const r = rec({ key: "@", code: "KeyV", ctrlKey: true, altKey: true });
    expect(r).toHaveProperty("error");
    expect((r as { error: string }).error).toMatch(/AltGr/);
  });

  it("refuses the Windows key", () => {
    expect(rec({ key: "k", code: "KeyK", metaKey: true })).toHaveProperty("error");
  });

  it("needs Ctrl or Alt for a printable key, not for an F key", () => {
    expect(rec({ key: "b", code: "KeyB" })).toHaveProperty("error");
    expect(rec({ key: "B", code: "KeyB", shiftKey: true })).toHaveProperty("error");
    expect(rec({ key: "F7", code: "F7" })).toEqual({ shortcut: "F7" });
    expect(rec({ key: "F3", code: "F3", shiftKey: true })).toEqual({ shortcut: "Shift-F3" });
  });

  it("takes digits by the physical key, also when Shift changes what is typed (Hungarian: Shift+8 types a bracket)", () => {
    expect(rec({ key: "(", code: "Digit8", ctrlKey: true, shiftKey: true })).toEqual({ shortcut: "Mod-Shift-8" });
    expect(rec({ key: "1", code: "Digit1", altKey: true })).toEqual({ shortcut: "Alt-1" });
    expect(rec({ key: "2", code: "Numpad2", ctrlKey: true })).toEqual({ shortcut: "Mod-2" });
  });

  it("takes the Hungarian 0 (left of 1, code Backquote, types 0) by the typed character", () => {
    expect(rec({ key: "0", code: "Backquote", altKey: true })).toEqual({ shortcut: "Alt-@0" });
  });

  it("refuses the backquote itself and the bracket keys, which are not plain keys on every layout", () => {
    expect(rec({ key: "§", code: "Backquote", ctrlKey: true })).toHaveProperty("error");
    expect(rec({ key: "[", code: "BracketLeft", ctrlKey: true })).toHaveProperty("error");
    expect(rec({ key: "\\", code: "Backslash", ctrlKey: true })).toHaveProperty("error");
  });

  it("takes punctuation by code", () => {
    expect(rec({ key: ",", code: "Comma", ctrlKey: true })).toEqual({ shortcut: "Mod-," });
    expect(rec({ key: "-", code: "Minus", ctrlKey: true })).toEqual({ shortcut: "Mod--" });
  });

  it("accepts named keys with a modifier and refuses them bare", () => {
    expect(rec({ key: "Enter", code: "Enter", ctrlKey: true })).toEqual({ shortcut: "Mod-Enter" });
    expect(rec({ key: "ArrowLeft", code: "ArrowLeft", altKey: true })).toEqual({ shortcut: "Alt-ArrowLeft" });
    expect(rec({ key: "Tab", code: "Tab" })).toHaveProperty("error");
  });

  it("every recorded shortcut works in the registry", () => {
    const registry = new CommandRegistry(false);
    for (const e of [
      key({ key: "0", code: "Backquote", altKey: true }),
      key({ key: "(", code: "Digit8", ctrlKey: true, shiftKey: true }),
      key({ key: ",", code: "Comma", ctrlKey: true }),
    ]) {
      const r = recordShortcut(e) as { shortcut: string };
      registry.register({ id: r.shortcut, label: r.shortcut, shortcut: r.shortcut, run: () => {} });
      expect(registry.find(new KeyboardEvent("keydown", e))?.id).toBe(r.shortcut);
    }
  });
});

describe("shortcut text", () => {
  it("is shown the way users read it", () => {
    expect(formatShortcut("Mod-Shift-s")).toBe("Ctrl+Shift+S");
    expect(formatShortcut("Alt-@0")).toBe("Alt+0");
    expect(formatShortcut("Mod-,")).toBe("Ctrl+,");
    expect(formatShortcut("F1")).toBe("F1");
  });

  it("compares equal whatever the modifier order or case", () => {
    expect(canonicalShortcut("Shift-Mod-K")).toBe(canonicalShortcut("Mod-Shift-k"));
    expect(canonicalShortcut("Mod-b")).not.toBe(canonicalShortcut("Mod-Shift-b"));
    expect(canonicalShortcut("Ctrl-Alt-x")).toBeNull();
  });
});

describe("overrides in the registry", () => {
  const make = () => {
    const r = new CommandRegistry(false);
    r.register({ id: "format.bold", label: "Bold", shortcut: "Mod-b", run: () => {} });
    r.register({ id: "format.italic", label: "Italic", shortcut: "Mod-i", run: () => {} });
    r.register({ id: "tab.close", label: "Close tab", shortcut: "Mod-w", altShortcuts: ["Mod-F4"], run: () => {} });
    r.register({ id: "view.width.cycle", label: "Cycle rendered width", run: () => {} });
    return r;
  };
  const down = (init: KeyboardEventInit) => new KeyboardEvent("keydown", init);

  it("keeps the defaults without overrides", () => {
    const r = make();
    expect(r.shortcutsOf("format.bold")).toEqual(["Mod-b"]);
    expect(r.shortcutsOf("tab.close")).toEqual(["Mod-w", "Mod-F4"]);
    expect(r.shortcutsOf("view.width.cycle")).toEqual([]);
  });

  it("a rebind replaces all defaults: the new key works, the old one no longer does", () => {
    const r = make();
    r.setOverrides({ "format.bold": "Mod-Shift-b" });
    expect(r.shortcutOf("format.bold")).toBe("Mod-Shift-b");
    expect(r.find(down({ key: "B", code: "KeyB", ctrlKey: true, shiftKey: true }))?.id).toBe("format.bold");
    expect(r.find(down({ key: "b", code: "KeyB", ctrlKey: true }))).toBeUndefined();
    r.setOverrides({ "tab.close": "Mod-q" });
    expect(r.find(down({ key: "F4", code: "F4", ctrlKey: true }))).toBeUndefined();
  });

  it("null unbinds, and removing the override brings the defaults back", () => {
    const r = make();
    r.setOverrides({ "format.italic": null });
    expect(r.shortcutsOf("format.italic")).toEqual([]);
    expect(r.find(down({ key: "i", code: "KeyI", ctrlKey: true }))).toBeUndefined();
    r.setOverrides({});
    expect(r.find(down({ key: "i", code: "KeyI", ctrlKey: true }))?.id).toBe("format.italic");
  });

  it("a command with no default can be given a shortcut (the width cycle)", () => {
    const r = make();
    r.setOverrides({ "view.width.cycle": "Alt-w" });
    expect(r.find(down({ key: "w", code: "KeyW", altKey: true }))?.id).toBe("view.width.cycle");
  });

  it("an override that does not parse is ignored", () => {
    const r = make();
    r.setOverrides({ "format.bold": "Ctrl-Alt-b" });
    expect(r.shortcutsOf("format.bold")).toEqual(["Mod-b"]);
  });

  it("tells its listeners", () => {
    const r = make();
    let n = 0;
    r.onShortcutsChange(() => n++);
    r.setOverrides({ "format.bold": "Mod-Shift-b" });
    expect(n).toBe(1);
  });
});

describe("conflicts", () => {
  const r = new CommandRegistry(false);
  r.register({ id: "format.bold", label: "Bold", shortcut: "Mod-b", run: () => {} });
  r.register({ id: "format.italic", label: "Italic", shortcut: "Mod-i", run: () => {} });
  r.register({ id: "tab.close", label: "Close tab", shortcut: "Mod-w", altShortcuts: ["Mod-F4"], run: () => {} });
  const table = r.shortcutTable();

  it("finds the command that has the shortcut", () => {
    expect(findConflict(table, "format.bold", "Mod-i")).toEqual({ kind: "command", id: "format.italic" });
    expect(findConflict(table, "format.bold", "Mod-F4")).toEqual({ kind: "command", id: "tab.close" });
    expect(findConflict(table, "format.bold", "Mod-I")).toEqual({ kind: "command", id: "format.italic" });
  });

  it("a command does not conflict with itself or with a free shortcut", () => {
    expect(findConflict(table, "format.bold", "Mod-b")).toBeNull();
    expect(findConflict(table, "format.bold", "Mod-Shift-b")).toBeNull();
  });

  it("clipboard, undo and zoom keys are reserved", () => {
    expect(findConflict(table, "format.bold", "Mod-c")).toEqual({ kind: "reserved", label: "Copy" });
    expect(findConflict(table, "format.bold", "Mod-z")).toEqual({ kind: "reserved", label: "Undo" });
    expect(findConflict(table, "format.bold", "Mod-0")).toEqual({ kind: "reserved", label: "Reset zoom" });
  });
});

describe("the stored overrides", () => {
  it("keeps strings and null, drops everything else", () => {
    expect(sanitizeOverrides({ a: "Mod-b", b: null, c: 5, d: "Ctrl-Alt-x", e: ["x"] })).toEqual({ a: "Mod-b", b: null });
    expect(sanitizeOverrides(null)).toEqual({});
    expect(sanitizeOverrides([1])).toEqual({});
  });
});
