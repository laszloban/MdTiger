// Tooltips and hints that name a shortcut read it from the command registry, so they follow a rebinding (FR-APP-03).
// An element gets `data-title-base` (the tooltip without the shortcut) and `data-title-command` (the command whose
// shortcut is appended: "Outline (Ctrl+Shift+O)"); `data-kbd-command` elements show the shortcut as their text.

import type { CommandRegistry } from "../core/commands";
import { formatShortcut } from "../core/keys";

let registry: CommandRegistry | null = null;

function apply(el: HTMLElement): void {
  const shortcut = (id?: string) => {
    const s = id ? registry?.shortcutOf(id) : undefined;
    return s ? formatShortcut(s) : "";
  };
  const base = el.dataset.titleBase;
  if (base !== undefined) {
    const s = shortcut(el.dataset.titleCommand);
    el.title = s ? `${base} (${s})` : base;
  }
  const kbd = el.dataset.kbdCommand;
  if (kbd) el.textContent = shortcut(kbd);
}

/** Gives `el` a tooltip `base`, with the shortcut of `command` appended (none: the tooltip is `base` alone). */
export function shortcutTitle(el: HTMLElement, base: string, command?: string): void {
  el.dataset.titleBase = base;
  if (command) el.dataset.titleCommand = command;
  else delete el.dataset.titleCommand;
  apply(el);
}

/** Updates every such element now (also call it once all commands are registered). */
export function refreshShortcutTitles(): void {
  document.querySelectorAll<HTMLElement>("[data-title-base], [data-kbd-command]").forEach(apply);
}

/** Uses `r` for the shortcuts and refreshes the elements whenever they are rebound. */
export function bindShortcutTitles(r: CommandRegistry): void {
  registry = r;
  r.onShortcutsChange(refreshShortcutTitles);
  refreshShortcutTitles();
}
