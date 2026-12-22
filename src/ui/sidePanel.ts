// The side panel on the left (S20): one tab for the outline (S06) and one for the files. It owns what the two share: the
// tabs, the toolbar button, showing and hiding, and the width. The settings keep their names from when the outline was
// alone: `outline.visible` and `outline.width` are the panel's, `panel.tab` is the chosen tab.

import { createElement, PanelLeft } from "lucide";
import type { PanelTab, SettingsStore } from "../core/settings";
import type { Layout } from "./layout";
import { shortcutTitle } from "./shortcutTitles";

export const MIN_WIDTH = 160;

const TABS: readonly { id: PanelTab; label: string; command: string }[] = [
  { id: "outline", label: "Outline", command: "outline.toggle" },
  { id: "files", label: "Files", command: "files.toggle" },
];

export interface SidePanel {
  panes: Record<PanelTab, HTMLElement>;
  /** Shows the panel with this tab. */
  show(tab: PanelTab): void;
  /** Shows the panel with this tab; hides the panel if the tab is shown already. */
  toggleTab(tab: PanelTab): void;
  /** Shows or hides the panel; the tab stays the one chosen last. */
  toggle(): void;
}

export function mountSidePanel(layout: Layout, settings: SettingsStore): SidePanel {
  const root = layout.outline;
  const visible = () => settings.get("outline.visible");

  const show = (tab: PanelTab) => {
    settings.set("panel.tab", tab);
    settings.set("outline.visible", true);
  };
  const toggle = () => settings.set("outline.visible", !visible());

  // ---- tabs
  const list = document.createElement("div");
  list.className = "panel-tabs";
  list.setAttribute("role", "tablist");
  const panes = {} as Record<PanelTab, HTMLElement>;
  const buttons = TABS.map(({ id, label, command }) => {
    const b = document.createElement("button");
    b.type = "button";
    b.id = `panel-tab-${id}`;
    b.className = "panel-tab";
    b.textContent = label;
    b.setAttribute("role", "tab");
    b.setAttribute("aria-controls", `panel-${id}`);
    shortcutTitle(b, label, command);
    b.addEventListener("click", () => show(id));
    const pane = document.createElement("div");
    pane.id = `panel-${id}`;
    pane.className = "panel-pane";
    pane.setAttribute("role", "tabpanel");
    pane.setAttribute("aria-labelledby", b.id);
    panes[id] = pane;
    return b;
  });
  list.append(...buttons);
  list.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const other = TABS.findIndex((t) => t.id !== settings.get("panel.tab"));
    show(TABS[other].id);
    buttons[other].focus();
  });
  root.replaceChildren(list, ...Object.values(panes));

  // ---- toolbar button
  const toggleBtn = document.createElement("button");
  toggleBtn.type = "button";
  toggleBtn.id = "outline-toggle";
  toggleBtn.className = "icon-button";
  toggleBtn.setAttribute("aria-label", "Side panel");
  shortcutTitle(toggleBtn, "Side panel", "panel.toggle");
  toggleBtn.append(createElement(PanelLeft, { width: 18, height: 18 }));
  toggleBtn.addEventListener("click", toggle);
  const menuWrap = layout.toolbar.querySelector("#app-menu-button")?.parentElement;
  if (menuWrap) menuWrap.after(toggleBtn);
  else layout.toolbar.prepend(toggleBtn);

  // ---- width (FR-NAV-07)
  const resizer = document.createElement("div");
  resizer.id = "outline-resizer";
  resizer.setAttribute("role", "separator");
  resizer.setAttribute("aria-orientation", "vertical");
  root.after(resizer);
  resizer.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    resizer.setPointerCapture(e.pointerId);
    resizer.classList.add("dragging");
    const left = root.getBoundingClientRect().left;
    const clamp = (x: number) => Math.round(Math.min(window.innerWidth * 0.5, Math.max(MIN_WIDTH, x - left)));
    const move = (ev: PointerEvent) => layout.root.style.setProperty("--outline-width", `${clamp(ev.clientX)}px`);
    const up = (ev: PointerEvent) => {
      resizer.removeEventListener("pointermove", move);
      resizer.removeEventListener("pointerup", up);
      resizer.removeEventListener("pointercancel", up);
      resizer.classList.remove("dragging");
      settings.set("outline.width", clamp(ev.clientX));
    };
    resizer.addEventListener("pointermove", move);
    resizer.addEventListener("pointerup", up);
    resizer.addEventListener("pointercancel", up);
  });

  const sync = () => {
    const v = visible();
    toggleBtn.setAttribute("aria-pressed", String(v));
    toggleBtn.classList.toggle("active", v);
    resizer.hidden = !v;
    const tab = settings.get("panel.tab");
    TABS.forEach(({ id }, i) => {
      const on = id === tab;
      panes[id].hidden = !on;
      buttons[i].setAttribute("aria-selected", String(on));
      buttons[i].tabIndex = on ? 0 : -1;
    });
  };
  settings.onChange("outline.visible", sync);
  settings.onChange("panel.tab", sync);
  sync();

  return {
    panes,
    show,
    toggle,
    toggleTab(tab) {
      if (visible() && settings.get("panel.tab") === tab) toggle();
      else show(tab);
    },
  };
}
