// Fonts, size, content width, zoom and the rendering style (FR-STYLE-03, -04, -05).
//
// Everything is CSS custom properties on <html> (set from the settings, live)
// plus two attributes: data-style (the built-in style that applies, for a
// custom style its base) and data-custom (the custom style's name). A custom
// style is a <style> element appended last in <head>; the built-in styles live
// in the "render" cascade layer, so the unlayered custom CSS always wins.

import { DEFAULTS, type SettingsStore } from "../core/settings";
import type { Host } from "../host/host";
import { log } from "../core/log";

export const BUILTIN_STYLES = [
  { id: "github", label: "GitHub" },
  { id: "document", label: "Document" },
  { id: "compact", label: "Compact" },
] as const;

export const CUSTOM_PREFIX = "custom:";
const POLL_MS = 1000;
const STYLE_ELEMENT_ID = "custom-style";

export interface StyleChoice {
  /** The value of the `style` setting. */
  id: string;
  label: string;
  custom: boolean;
}

export const isBuiltinStyle = (id: string): boolean => BUILTIN_STYLES.some((s) => s.id === id);

/** The built-in style a custom file builds on: the comment "base: document" in its first line, default github. */
export function parseBase(css: string): string {
  const first = css.replace(/^﻿/, "").trimStart();
  const m = /^\/\*\s*base\s*:\s*([A-Za-z0-9_-]+)\s*\*\//.exec(first);
  const base = m?.[1].toLowerCase();
  return base && isBuiltinStyle(base) ? base : "github";
}

/** A font family list from a setting: used as typed, followed by a generic fallback. */
export function fontStack(value: string, fallback: string): string {
  const v = value.trim();
  return v ? `${v}, ${fallback}` : fallback;
}

export interface Appearance {
  /** Built-in styles, then the custom files by name. Reads the styles folder. */
  styles(): Promise<StyleChoice[]>;
  /** The id of the style that is applied now (falls back to github while a custom file is missing). */
  current(): string;
  /** Called when a custom style is missing and the app fell back (a hint for the status bar). */
  onMissing(cb: (name: string) => void): void;
  /** Applies the `style` setting again (after the settings changed or at start). */
  apply(): Promise<void>;
}

export function mountAppearance(
  settings: Pick<SettingsStore, "get" | "onChange">,
  host: Pick<Host, "stylesList" | "styleRead">,
  root: HTMLElement = document.documentElement,
): Appearance {
  const fonts = () => {
    const body = settings.get("font.body");
    root.style.setProperty("--font-body", fontStack(body, `"Segoe UI", system-ui, -apple-system, sans-serif`));
    root.style.setProperty("--font-mono", fontStack(settings.get("font.mono"), `Consolas, "Courier New", monospace`));
    // The document style is serif; a font the user chose replaces that.
    if (body.trim() && body !== DEFAULTS["font.body"]) root.style.setProperty("--font-body-doc", fontStack(body, "serif"));
    else root.style.removeProperty("--font-body-doc");
  };
  const sizes = () => {
    root.style.setProperty("--font-size-content", `${settings.get("font.size")}px`);
    root.style.setProperty("--render-width", `${settings.get("content.width")}px`);
    root.style.setProperty("--zoom", String(settings.get("zoom") / 100));
  };
  fonts();
  sizes();
  settings.onChange("font.body", fonts);
  settings.onChange("font.mono", fonts);
  for (const k of ["font.size", "content.width", "zoom"] as const) settings.onChange(k, sizes);

  // ---- styles
  let applied = "github";
  let customName: string | null = null;
  let customMtime = 0;
  let timer: ReturnType<typeof setInterval> | null = null;
  let token = 0;
  const missing: ((name: string) => void)[] = [];

  const styleElement = (): HTMLStyleElement => {
    let el = document.getElementById(STYLE_ELEMENT_ID) as HTMLStyleElement | null;
    if (!el) {
      el = document.createElement("style");
      el.id = STYLE_ELEMENT_ID;
    }
    // Always the last element of <head>: later than every built-in stylesheet.
    document.head.append(el);
    return el;
  };
  const stopPolling = () => {
    if (timer !== null) clearInterval(timer);
    timer = null;
  };
  const useBuiltin = (id: string) => {
    applied = id;
    root.dataset.style = id;
    delete root.dataset.custom;
    document.getElementById(STYLE_ELEMENT_ID)?.remove();
    customName = null;
    stopPolling();
  };
  const useCustom = (name: string, css: string, mtime: number) => {
    const base = parseBase(css);
    applied = CUSTOM_PREFIX + name;
    root.dataset.style = base;
    root.dataset.custom = name;
    styleElement().textContent = css;
    customName = name;
    customMtime = mtime;
  };

  // While a custom style is active its file is watched (polled once a second: no extra dependency).
  const poll = async () => {
    const name = customName;
    if (!name) return;
    let r: { css: string; mtime: number } | null = null;
    try {
      r = await host.styleRead(name);
    } catch (e) {
      log.warn(`styles: cannot read ${name}.css: ${e}`);
      return;
    }
    if (customName !== name) return; // the style was changed meanwhile
    if (!r) {
      useBuiltin("github");
      for (const cb of missing) cb(name);
    } else if (r.mtime !== customMtime) {
      useCustom(name, r.css, r.mtime);
    }
  };

  const apply = async (): Promise<void> => {
    const want = settings.get("style");
    const mine = ++token;
    if (!want.startsWith(CUSTOM_PREFIX)) {
      useBuiltin(isBuiltinStyle(want) ? want : "github");
      return;
    }
    const name = want.slice(CUSTOM_PREFIX.length);
    let r: { css: string; mtime: number } | null = null;
    try {
      r = await host.styleRead(name);
    } catch (e) {
      log.warn(`styles: cannot read ${name}.css: ${e}`);
    }
    if (mine !== token) return;
    if (!r) {
      useBuiltin("github");
      for (const cb of missing) cb(name);
      return;
    }
    useCustom(name, r.css, r.mtime);
    stopPolling();
    timer = setInterval(() => void poll(), POLL_MS);
  };
  settings.onChange("style", () => void apply());

  return {
    async styles() {
      const out: StyleChoice[] = BUILTIN_STYLES.map((s) => ({ id: s.id, label: s.label, custom: false }));
      try {
        for (const f of await host.stylesList()) out.push({ id: CUSTOM_PREFIX + f.name, label: f.name, custom: true });
      } catch (e) {
        log.warn(`styles: cannot list the styles folder: ${e}`);
      }
      return out;
    },
    current: () => applied,
    onMissing: (cb) => void missing.push(cb),
    apply,
  };
}
