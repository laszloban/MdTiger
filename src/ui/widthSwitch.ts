// The rendered width switch (FR-STYLE-06): three buttons on the toolbar, Fixed
// width, Wide tables, Full width, shown only while a rendered pane is visible.
// Exactly one is pressed (aria-pressed, accent background, like the mode
// buttons); `sync` is the only thing that changes that.

import { createElement, RectangleHorizontal, RectangleVertical, TableProperties, type IconNode } from "lucide";
import type { WidthModeSetting } from "../core/settings";

export interface WidthInfo {
  mode: WidthModeSetting;
  label: string;
  icon: IconNode;
  command: string;
}

export const WIDTH_INFO: readonly WidthInfo[] = [
  { mode: "fixed", label: "Fixed width", icon: RectangleVertical, command: "view.width.fixed" },
  { mode: "tables", label: "Wide tables", icon: TableProperties, command: "view.width.tables" },
  { mode: "full", label: "Full width", icon: RectangleHorizontal, command: "view.width.full" },
];

export interface WidthSwitch {
  /** Presses the button of `mode`; `visible` false hides the whole control (no rendered pane on screen). */
  sync(mode: WidthModeSetting, visible: boolean): void;
}

export function mountWidthSwitch(parent: HTMLElement, onSelect: (mode: WidthModeSetting) => void): WidthSwitch {
  const group = document.createElement("div");
  group.id = "width-switch";
  group.setAttribute("role", "group");
  group.setAttribute("aria-label", "Rendered width");
  const buttons = new Map<WidthModeSetting, HTMLButtonElement>();
  for (const info of WIDTH_INFO) {
    const b = document.createElement("button");
    b.type = "button";
    b.id = `width-${info.mode}`;
    b.className = "mode-button width-button";
    b.dataset.width = info.mode;
    b.title = info.label;
    b.setAttribute("aria-label", info.label);
    b.setAttribute("aria-pressed", "false");
    b.append(createElement(info.icon, { width: 16, height: 16 }));
    b.addEventListener("click", () => onSelect(info.mode));
    buttons.set(info.mode, b);
    group.append(b);
  }
  parent.append(group);
  return {
    sync(mode, visible) {
      group.hidden = !visible;
      for (const [m, b] of buttons) b.setAttribute("aria-pressed", m === mode ? "true" : "false");
    },
  };
}
