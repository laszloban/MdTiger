// The command palette (FR-APP-01): Ctrl+Shift+P or F1 opens a centred overlay with every registered command,
// its shortcut, and a fuzzy filter. Commands that are unavailable now are listed greyed, with the reason.

import type { Command, CommandRegistry } from "../core/commands";
import { rankFuzzy } from "../core/fuzzy";
import { formatShortcut } from "../core/keys";
import { holdOverlay } from "./dialog";

export interface PaletteDeps {
  registry: CommandRegistry;
  /** The ids of the commands run from the palette most recently, newest first. */
  recent: () => string[];
  remember: (ids: string[]) => void;
}

export interface Palette {
  open(): void;
  close(): void;
  toggle(): void;
  isOpen(): boolean;
}

export interface PaletteEntry {
  id: string;
  label: string;
  shortcut: string;
  enabled: boolean;
  reason: string;
}

const RECENT_MAX = 8;

/** The list for a query: matches best first; with no query the recently used commands, then the rest by label. */
export function paletteEntries(all: readonly PaletteEntry[], query: string, recent: readonly string[]): PaletteEntry[] {
  if (query.trim()) return rankFuzzy(all, query, (e) => [e.label, e.id]);
  const byId = new Map(all.map((e) => [e.id, e]));
  const head = recent.map((id) => byId.get(id)).filter((e): e is PaletteEntry => !!e);
  const rest = all.filter((e) => !head.includes(e)).sort((a, b) => a.label.localeCompare(b.label));
  return [...head, ...rest];
}

function snapshot(registry: CommandRegistry): PaletteEntry[] {
  return registry.list().map((c: Command) => {
    const enabled = registry.isEnabled(c.id);
    const s = registry.shortcutOf(c.id);
    return {
      id: c.id,
      label: c.label,
      shortcut: s ? formatShortcut(s) : "",
      enabled,
      reason: enabled ? "" : (c.whyDisabled?.() ?? "Not available now"),
    };
  });
}

export function mountPalette(deps: PaletteDeps): Palette {
  let overlay: HTMLElement | null = null;
  let release: (() => void) | null = null;
  let previousFocus: HTMLElement | null = null;

  const close = () => {
    if (!overlay) return;
    overlay.remove();
    overlay = null;
    release?.();
    release = null;
    previousFocus?.focus?.();
    previousFocus = null;
  };

  const open = () => {
    if (overlay) return;
    // What is available is decided before the overlay holds the commands still.
    const all = snapshot(deps.registry);
    previousFocus = document.activeElement as HTMLElement | null;
    release = holdOverlay();

    overlay = document.createElement("div");
    overlay.id = "palette-overlay";
    const box = document.createElement("div");
    box.id = "palette";
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-label", "Command palette");
    const input = document.createElement("input");
    input.id = "palette-input";
    input.type = "text";
    input.placeholder = "Type a command";
    input.autocomplete = "off";
    input.spellcheck = false;
    input.setAttribute("role", "combobox");
    input.setAttribute("aria-controls", "palette-list");
    input.setAttribute("aria-expanded", "true");
    const list = document.createElement("div");
    list.id = "palette-list";
    list.setAttribute("role", "listbox");
    box.append(input, list);
    overlay.append(box);
    document.body.append(overlay);

    let shown: PaletteEntry[] = [];
    let selected = 0;

    const mark = () => {
      list.querySelectorAll<HTMLElement>(".palette-item").forEach((el, i) => {
        const on = i === selected;
        el.setAttribute("aria-selected", String(on));
        if (on) {
          el.scrollIntoView({ block: "nearest" });
          input.setAttribute("aria-activedescendant", el.id);
        }
      });
    };
    const choose = (i: number) => {
      const e = shown[i];
      if (!e || !e.enabled) return; // a greyed entry stays where it is: its reason is on the row
      close();
      deps.remember([e.id, ...deps.recent().filter((x) => x !== e.id)].slice(0, RECENT_MAX));
      void deps.registry.run(e.id);
    };
    const render = () => {
      shown = paletteEntries(all, input.value, deps.recent());
      selected = Math.min(selected, Math.max(0, shown.length - 1));
      list.replaceChildren();
      if (!shown.length) {
        const none = document.createElement("div");
        none.className = "palette-empty";
        none.textContent = "No matching command";
        list.append(none);
        return;
      }
      shown.forEach((e, i) => {
        const row = document.createElement("div");
        row.className = "palette-item";
        row.id = `palette-item-${i}`;
        row.dataset.command = e.id;
        row.setAttribute("role", "option");
        if (!e.enabled) {
          row.classList.add("disabled");
          row.setAttribute("aria-disabled", "true");
        }
        const label = document.createElement("span");
        label.className = "palette-label";
        label.textContent = e.label;
        row.append(label);
        if (!e.enabled) {
          const why = document.createElement("span");
          why.className = "palette-reason";
          why.textContent = e.reason;
          row.append(why);
        }
        if (e.shortcut) {
          const k = document.createElement("span");
          k.className = "palette-shortcut";
          k.textContent = e.shortcut;
          row.append(k);
        }
        row.addEventListener("mousemove", () => {
          if (selected !== i) {
            selected = i;
            mark();
          }
        });
        row.addEventListener("click", () => choose(i));
        list.append(row);
      });
      mark();
    };

    input.addEventListener("input", () => {
      selected = 0;
      render();
    });
    input.addEventListener("keydown", (e) => {
      switch (e.key) {
        case "ArrowDown":
        case "ArrowUp":
          e.preventDefault();
          if (!shown.length) return;
          selected = (selected + (e.key === "ArrowDown" ? 1 : -1) + shown.length) % shown.length;
          mark();
          return;
        case "PageDown":
        case "PageUp":
          e.preventDefault();
          selected = Math.max(0, Math.min(shown.length - 1, selected + (e.key === "PageDown" ? 8 : -8)));
          mark();
          return;
        case "Enter":
          e.preventDefault();
          choose(selected);
          return;
        case "Escape":
          e.preventDefault();
          e.stopPropagation();
          close();
          return;
        case "Tab":
          e.preventDefault();
          return;
      }
    });
    // A click outside the box closes it; a click inside keeps the focus in the input.
    overlay.addEventListener("mousedown", (e) => {
      if (e.target === overlay) close();
      else if (e.target !== input) e.preventDefault();
    });

    render();
    input.focus();
  };

  return {
    open,
    close,
    toggle: () => (overlay ? close() : open()),
    isOpen: () => overlay !== null,
  };
}
