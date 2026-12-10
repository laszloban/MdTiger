// A small reusable dropdown menu. The app menu button uses it for the file
// commands; the theme and view menus (S08) reuse it with their own icon,
// section headings and checked items.

import { Check, createElement, Menu as MenuIcon, type IconNode } from "lucide";
import type { CommandRegistry } from "../core/commands";
import { formatShortcut } from "../core/keys";

export interface MenuItem {
  /** A command id: the item runs it, shows its shortcut, and is disabled with it. */
  command?: string;
  /** Instead of a command: an item with its own label and action (a custom style, say). */
  run?: () => void;
  label?: string;
  /** Element id suffix for items without a command. */
  key?: string;
  /** A separator is drawn above this item. */
  separator?: boolean;
  /** A small heading above this item (also draws a separator unless it is the first item). */
  section?: string;
  /** Greyed out and inert. */
  disabled?: boolean;
  /** Muted text at the right instead of a shortcut (the folder of a recent file). */
  detail?: string;
  /** Greyed but still clickable (a recent file that is gone: the click explains and removes it). */
  missing?: boolean;
  /** Tooltip. */
  title?: string;
  /** Shows a check mark (and role menuitemradio): the current choice of a group. */
  checked?: boolean;
}

export { formatShortcut };

export interface MenuHandle {
  button: HTMLButtonElement;
  close(): void;
  /** Replaces the icon of the button (the theme button shows the current choice). */
  setIcon(icon: IconNode): void;
}

export interface MenuOptions {
  id: string;
  label: string;
  /** The button's icon (default: the hamburger). */
  icon?: IconNode;
  /** Open towards the left (menus at the right end of the toolbar). */
  alignRight?: boolean;
  /** Called just before the menu opens (a style list is read then). */
  beforeOpen?: () => void | Promise<void>;
}

export function createMenu(parent: HTMLElement, registry: CommandRegistry, itemsOrFn: MenuItem[] | (() => MenuItem[]), opts: MenuOptions): MenuHandle {
  const wrap = document.createElement("div");
  wrap.className = "menu-wrap";
  const button = document.createElement("button");
  button.type = "button";
  button.id = `${opts.id}-button`;
  button.className = "icon-button";
  button.title = opts.label;
  button.setAttribute("aria-label", opts.label);
  button.setAttribute("aria-haspopup", "menu");
  button.setAttribute("aria-expanded", "false");
  const setIcon = (icon: IconNode) => button.replaceChildren(createElement(icon, { width: 18, height: 18 }));
  setIcon(opts.icon ?? MenuIcon);

  const list = document.createElement("div");
  list.id = opts.id;
  list.className = opts.alignRight ? "menu menu-right" : "menu";
  list.setAttribute("role", "menu");
  list.hidden = true;
  wrap.append(button, list);
  parent.append(wrap);

  const close = () => {
    if (list.hidden) return;
    list.hidden = true;
    button.setAttribute("aria-expanded", "false");
  };

  const render = () => {
    list.replaceChildren();
    const items = typeof itemsOrFn === "function" ? itemsOrFn() : itemsOrFn;
    items.forEach((item, index) => {
      const cmd = item.command ? registry.get(item.command) : undefined;
      if (item.command && !cmd) return;
      if (item.section || item.separator) {
        if (index > 0) {
          const sep = document.createElement("div");
          sep.className = "menu-separator";
          sep.setAttribute("role", "separator");
          list.append(sep);
        }
        if (item.section) {
          const h = document.createElement("div");
          h.className = "menu-section";
          h.textContent = item.section;
          list.append(h);
        }
      }
      const b = document.createElement("button");
      b.type = "button";
      b.id = `${opts.id}-${item.key ?? item.command ?? index}`;
      b.className = "menu-item";
      b.setAttribute("role", item.checked === undefined ? "menuitem" : "menuitemradio");
      if (item.checked !== undefined) b.setAttribute("aria-checked", String(item.checked));
      b.disabled = item.disabled || (item.command ? !registry.isEnabled(item.command) : false);
      if (item.missing) b.classList.add("menu-missing");
      if (item.title) b.title = item.title;
      if (item.checked !== undefined) {
        const mark = document.createElement("span");
        mark.className = "menu-check";
        if (item.checked) mark.append(createElement(Check, { width: 14, height: 14 }));
        b.append(mark);
      }
      const label = document.createElement("span");
      label.className = "menu-label";
      label.textContent = item.label ?? cmd?.label ?? "";
      b.append(label);
      const shortcut = item.command ? registry.shortcutOf(item.command) : undefined;
      if (item.detail) {
        const d = document.createElement("span");
        d.className = "menu-shortcut menu-detail";
        d.textContent = item.detail;
        b.append(d);
      } else if (shortcut) {
        const k = document.createElement("span");
        k.className = "menu-shortcut";
        k.textContent = formatShortcut(shortcut);
        b.append(k);
      }
      b.addEventListener("click", () => {
        close();
        if (item.command) void registry.run(item.command);
        else item.run?.();
      });
      list.append(b);
    });
  };

  button.addEventListener("click", async () => {
    if (!list.hidden) return close();
    try {
      await opts.beforeOpen?.();
    } catch {
      /* a stale list is better than no menu */
    }
    render();
    list.hidden = false;
    button.setAttribute("aria-expanded", "true");
  });
  document.addEventListener("mousedown", (e) => {
    if (!wrap.contains(e.target as Node)) close();
  });
  document.addEventListener(
    "keydown",
    (e) => {
      if (e.key === "Escape" && !list.hidden) {
        close();
        button.focus();
      }
    },
    true,
  );
  return { button, close, setIcon };
}
