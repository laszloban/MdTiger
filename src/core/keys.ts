// Shortcut customisation (FR-APP-03): recording a key combination, merging the user's overrides with
// the defaults, and finding conflicts. Pure functions, no DOM.
//
// Overrides are stored in the settings as `{"keys": {"format.bold": "Mod-Shift-b", "file.new": null}}`:
// a string replaces all default shortcuts of that command, `null` unbinds it.
//
// Keyboard-layout rules (IMPLEMENTATION_PLAN §3), applied to what is recorded:
//  - Ctrl+Alt is AltGr on many layouts: refused.
//  - Digits are recorded by the physical key (`code`, "Digit1"), except a digit that sits on another
//    key than its own code says: the Hungarian 0 (left of 1, code Backquote, `key` "0") is recorded
//    by the typed character, written "@0" (as the heading shortcut Alt+0).
//  - Punctuation by `code` (Comma, Period, ...). The keys ` [ ] \ are refused: they are not plain keys everywhere.
//  - Letters by the typed character.

import { parseShortcut } from "./commands";

export type KeyLike = Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "altKey" | "shiftKey" | "metaKey">;

export type Recorded =
  /** A usable shortcut in the registry's syntax ("Mod-Shift-b"). */
  | { shortcut: string }
  /** Only modifiers are down so far: keep waiting. */
  | { pending: true }
  /** Not usable; `error` says why, for the hint under the recorder. */
  | { error: string };

const CODE_PUNCTUATION: Record<string, string> = {
  Minus: "-",
  Equal: "=",
  Comma: ",",
  Period: ".",
  Slash: "/",
  Semicolon: ";",
  Quote: "'",
};
const REFUSED_CODES = new Set(["Backquote", "BracketLeft", "BracketRight", "Backslash", "IntlBackslash"]);
const NAMED_KEYS = new Set([
  "Enter",
  "Tab",
  "Backspace",
  "Delete",
  "Insert",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
]);
const MODIFIER_KEYS = new Set(["Control", "Shift", "Alt", "Meta", "AltGraph", "OS"]);

/** The key part of a shortcut for a key event, or an error text. */
function keyToken(e: KeyLike): { token: string; printable: boolean } | { error: string } {
  const digit = /^(Digit|Numpad)([0-9])$/.exec(e.code);
  if (digit) {
    // Numpad keys with NumLock off report arrows, not digits.
    if (digit[1] === "Numpad" && !/^[0-9]$/.test(e.key)) return { error: "Turn Num Lock on to use the numpad digits, or use the digit row." };
    // The digit of the physical key; a key that types another digit (never on a standard layout) is taken by what it types.
    if (/^[0-9]$/.test(e.key) && e.key !== digit[2]) return { token: `@${e.key}`, printable: true };
    return { token: digit[2], printable: true };
  }
  if (REFUSED_CODES.has(e.code)) {
    // The Hungarian 0 sits where other layouts have the backquote: it types a plain digit, so it is allowed.
    if (/^[0-9]$/.test(e.key)) return { token: `@${e.key}`, printable: true };
    return { error: "That key is not a plain key on every keyboard layout (` [ ] \\). Choose another." };
  }
  if (/^[0-9]$/.test(e.key)) return { token: `@${e.key}`, printable: true };
  if (e.code in CODE_PUNCTUATION) return { token: CODE_PUNCTUATION[e.code], printable: true };
  if (e.key === " " || e.code === "Space") return { token: "Space", printable: true };
  if (/^F([1-9]|1[0-9]|2[0-4])$/.test(e.key)) return { token: e.key, printable: false };
  if (NAMED_KEYS.has(e.key)) return { token: e.key, printable: true };
  if ([...e.key].length === 1 && /\p{L}/u.test(e.key)) return { token: e.key.toLowerCase(), printable: true };
  return { error: "That key can't be used in a shortcut." };
}

/** Turns a keydown into a shortcut string. Escape and a plain Enter are the recorder's own keys: handle them before. */
export function recordShortcut(e: KeyLike): Recorded {
  if (MODIFIER_KEYS.has(e.key)) return { pending: true };
  if (e.ctrlKey && e.altKey) return { error: "Ctrl+Alt is AltGr on many keyboards and types characters. Use Ctrl or Alt, not both." };
  if (e.metaKey) return { error: "Shortcuts with the Windows key belong to Windows. Use Ctrl, Alt or Shift." };
  if (e.key === "Escape") return { error: "Escape cancels the recording." };
  const k = keyToken(e);
  if ("error" in k) return k;
  if (k.printable && !e.ctrlKey && !e.altKey) return { error: "Add Ctrl or Alt, or the key would stop typing." };
  const mods = [e.ctrlKey ? "Mod" : "", e.altKey ? "Alt" : "", e.shiftKey ? "Shift" : ""].filter(Boolean);
  const shortcut = [...mods, k.token].join("-");
  try {
    parseShortcut(shortcut);
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
  return { shortcut };
}

/** "Mod-Shift-s" → "Ctrl+Shift+S"; "Alt-@0" → "Alt+0". */
export function formatShortcut(shortcut: string): string {
  return shortcut
    .replace(/@(?=[0-9]$)/, "")
    .replace(/^Mod-/, "Ctrl+")
    .replace(/-(?=.)/g, "+")
    .replace(/\+(\p{Ll})$/u, (_, c: string) => `+${c.toUpperCase()}`);
}

/** A comparable form of a shortcut: modifiers in a fixed order, key lower-cased. Null if it does not parse. */
export function canonicalShortcut(shortcut: string): string | null {
  try {
    const p = parseShortcut(shortcut, false);
    const key = p.key ?? (p.codes ? p.codes.join("|") : "");
    return `${p.ctrl ? "c" : ""}${p.alt ? "a" : ""}${p.shift ? "s" : ""}${p.meta ? "m" : ""}:${key.toLowerCase()}`;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ overrides

export type KeyOverrides = Record<string, string | null>;

/** The user's `keys` setting, cleaned: unknown shapes and unparsable shortcuts are dropped. */
export function sanitizeOverrides(value: unknown): KeyOverrides {
  const out: KeyOverrides = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return out;
  for (const [id, v] of Object.entries(value as Record<string, unknown>)) {
    if (v === null) out[id] = null;
    else if (typeof v === "string" && canonicalShortcut(v) !== null) out[id] = v;
  }
  return out;
}

/** Keys that belong to the editor, the clipboard and zoom: never rebindable. */
export const RESERVED: readonly { shortcut: string; label: string }[] = [
  { shortcut: "Mod-c", label: "Copy" },
  { shortcut: "Mod-x", label: "Cut" },
  { shortcut: "Mod-v", label: "Paste" },
  { shortcut: "Mod-a", label: "Select all" },
  { shortcut: "Mod-z", label: "Undo" },
  { shortcut: "Mod-y", label: "Redo" },
  { shortcut: "Mod-Shift-z", label: "Redo" },
  { shortcut: "Mod-0", label: "Reset zoom" },
  { shortcut: "Mod--", label: "Zoom out" },
  { shortcut: "Mod-=", label: "Zoom in" },
];

export type Conflict = { kind: "command"; id: string } | { kind: "reserved"; label: string };

/** What already uses `shortcut`, ignoring `forId`. `table` maps command ids to their effective shortcuts. */
export function findConflict(table: ReadonlyMap<string, readonly string[]>, forId: string, shortcut: string): Conflict | null {
  const key = canonicalShortcut(shortcut);
  if (key === null) return null;
  for (const r of RESERVED) if (canonicalShortcut(r.shortcut) === key) return { kind: "reserved", label: r.label };
  for (const [id, list] of table) {
    if (id !== forId && list.some((s) => canonicalShortcut(s) === key)) return { kind: "command", id };
  }
  return null;
}
