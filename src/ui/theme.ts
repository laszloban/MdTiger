// Theme switching (FR-STYLE-01): Light, Dark or Follow system.
//
// The effective theme is written to <html data-theme> (tokens.css keys off it),
// the native title bar follows through the host, and a change of the Windows
// setting is picked up live while "system" is chosen. main.ts mounts this
// first, right after the settings are loaded, so nothing paints in the wrong
// theme (the shell has already set the window background and title bar from
// the stored setting, see src-tauri/src/theme.rs).

import type { SettingsStore, ThemeSetting } from "../core/settings";
import type { Host } from "../host/host";

export type Theme = "light" | "dark";

/** The applied theme for a setting and the OS preference. */
export function resolveTheme(setting: ThemeSetting, osDark: boolean): Theme {
  if (setting === "light" || setting === "dark") return setting;
  return osDark ? "dark" : "light";
}

/** Sent on the window when printing ends (printing.ts `forceLightTheme`): the theme catches up with the system. */
export const PRINT_DONE_EVENT = "mdtiger:printdone";

export interface ThemeController {
  setting(): ThemeSetting;
  effective(): Theme;
  /** Called after the applied theme changed (not at mount). Mermaid re-renders from here. */
  onApplied(cb: (theme: Theme) => void): void;
}

export function mountTheme(
  settings: Pick<SettingsStore, "get" | "onChange">,
  host: Pick<Host, "setWindowTheme">,
  root: HTMLElement = document.documentElement,
  query: MediaQueryList = window.matchMedia("(prefers-color-scheme: dark)"),
): ThemeController {
  const listeners: ((t: Theme) => void)[] = [];
  let current: Theme = resolveTheme(settings.get("theme"), query.matches);
  root.dataset.theme = current;

  const apply = () => {
    // While a printout is made, paper reports a light colour scheme: the theme follows once printing ends (#13).
    if ("printing" in root.dataset) return;
    const next = resolveTheme(settings.get("theme"), query.matches);
    root.dataset.theme = next;
    if (next === current) return;
    current = next;
    for (const cb of listeners) cb(next);
  };
  const windowTheme = () => {
    const s = settings.get("theme");
    host.setWindowTheme(s === "system" ? null : s);
  };

  windowTheme();
  query.addEventListener("change", apply);
  root.ownerDocument.defaultView?.addEventListener(PRINT_DONE_EVENT, apply);
  settings.onChange("theme", () => {
    apply();
    windowTheme();
  });

  return {
    setting: () => settings.get("theme"),
    effective: () => current,
    onApplied: (cb) => void listeners.push(cb),
  };
}
