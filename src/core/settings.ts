// Settings store (FR-APP-02): one JSON file read and written by the shell.
// Defaults live in code. The file's keys are merged over the defaults;
// unknown keys are ignored but kept when saving. Later steps add keys to
// `Settings` and `DEFAULTS` and document them in their implementation notes.

import type { Host } from "../host/host";
import { log } from "./log";

export type ThemeSetting = "system" | "light" | "dark";
export type ModeSetting = "rendered" | "source" | "split" | "live";
/** `last` opens new tabs in the mode used most recently. */
export type DefaultModeSetting = ModeSetting | "last";
export type WidthModeSetting = "fixed" | "tables" | "full";
/** Autosave (FR-FILE-09, S17): off, after a pause in typing, or when leaving the tab or the window. */
export type AutosaveSetting = "off" | "delay" | "focus";

/** The mode a new, empty document (Ctrl+N) opens in: you can't type in Rendered, so it becomes Split. */
export function modeForNewDoc(defaultMode: ModeSetting): ModeSetting {
  return defaultMode === "rendered" ? "split" : defaultMode;
}

/** The tabs of the side panel (S20). */
export type PanelTab = "outline" | "files";

export interface Settings {
  theme: ThemeSetting;
  /** The side panel is shown (its name is from before the panel had tabs, like the width's). */
  "outline.visible": boolean;
  "outline.width": number;
  /** The tab of the side panel chosen last (S20). */
  "panel.tab": PanelTab;
  /** The mode new tabs open in; `last` = the mode last chosen (kept in the app state). */
  defaultMode: DefaultModeSetting;
  /** Share of the width the source gets in Split mode (0.15 to 0.85). */
  "split.ratio": number;
  /** Line numbers in the source editor (read when a document is opened). */
  "editor.lineNumbers": boolean;
  /** Wrap long lines in code blocks of the rendered view instead of scrolling them (FR-CODE-05). */
  "code.wrap": boolean;
  /** Line numbers in code blocks of the rendered view (FR-CODE-06, S16). */
  "code.lineNumbers": boolean;
  /** Rendering style: "github", "document", "compact" or "custom:<file name without .css>" (FR-STYLE-03/04). */
  style: string;
  /** Body font family of the rendered view; empty means the default. */
  "font.body": string;
  /** Monospace font family (code, source editor). */
  "font.mono": string;
  /** Body font size in px (rendered view; the source editor scales with it). */
  "font.size": number;
  /** Content width in px of the rendered view (FR-STYLE-05). */
  "content.width": number;
  /** Rendered width mode, one for the whole app (FR-STYLE-06). */
  "content.widthMode": WidthModeSetting;
  /** Content zoom in percent, 50 to 300 (FR-STYLE-05). */
  zoom: number;
  /** Reopen the tabs of the last session when started without files (FR-FILE-07). */
  "session.reopen": boolean;
  /** How many recent files the menu lists (FR-FILE-07). */
  "recent.max": number;
  /** Ask once per start whether MdTiger should be the default Markdown app (FR-APP-05). */
  "defaultApp.ask": boolean;
  /** Shortcut overrides by command id: a string replaces the defaults, null unbinds (FR-APP-03). */
  keys: Record<string, string | null>;
  /** PDF export (S11): paper size, margins in mm (all four), orientation. */
  "pdf.pageSize": "A4" | "Letter";
  "pdf.margins": number;
  "pdf.orientation": "portrait" | "landscape";
  /** Autosave of saved documents (FR-FILE-09, S17). */
  autosave: AutosaveSetting;
  /** Seconds after the last change before `autosave: "delay"` saves (1 to 600). */
  "autosave.delay": number;
  /** Spell checking in the source editor, with the platform's dictionaries (FR-EDIT-09, S17). */
  "editor.spellcheck": boolean;
}

export const DEFAULTS: Readonly<Settings> = {
  theme: "system",
  "outline.visible": true,
  "outline.width": 260,
  "panel.tab": "outline",
  defaultMode: "rendered",
  "split.ratio": 0.5,
  "editor.lineNumbers": false,
  "code.wrap": false,
  "code.lineNumbers": false,
  style: "github",
  "font.body": "Segoe UI",
  "font.mono": "Cascadia Mono, Consolas",
  "font.size": 16,
  "content.width": 800,
  "content.widthMode": "fixed",
  zoom: 100,
  "session.reopen": true,
  "recent.max": 10,
  "defaultApp.ask": true,
  keys: {},
  "pdf.pageSize": "A4",
  "pdf.margins": 15,
  "pdf.orientation": "portrait",
  autosave: "off",
  "autosave.delay": 5,
  "editor.spellcheck": false,
};

const THEMES: readonly string[] = ["system", "light", "dark"];
const MODES: readonly string[] = ["rendered", "source", "split", "live", "last"];
const WIDTH_MODES: readonly string[] = ["fixed", "tables", "full"];
export const ZOOM_MIN = 50;
export const ZOOM_MAX = 300;

const inRange = (v: unknown, lo: number, hi: number) => typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi;

/** Whether a value read from the file is acceptable for this key. */
function valid(key: keyof Settings, value: unknown): boolean {
  if (key === "theme") return typeof value === "string" && THEMES.includes(value);
  if (key === "defaultMode") return typeof value === "string" && MODES.includes(value);
  if (key === "content.widthMode") return typeof value === "string" && WIDTH_MODES.includes(value);
  if (key === "recent.max") return inRange(value, 1, 50) && Number.isInteger(value);
  if (key === "keys") return !!value && typeof value === "object" && !Array.isArray(value);
  if (key === "zoom") return inRange(value, ZOOM_MIN, ZOOM_MAX);
  if (key === "font.size") return inRange(value, 8, 40);
  if (key === "content.width") return inRange(value, 320, 4000);
  if (key === "pdf.pageSize") return value === "A4" || value === "Letter";
  if (key === "pdf.orientation") return value === "portrait" || value === "landscape";
  if (key === "pdf.margins") return inRange(value, 0, 50);
  if (key === "autosave") return value === "off" || value === "delay" || value === "focus";
  if (key === "autosave.delay") return inRange(value, 1, 600);
  if (key === "panel.tab") return value === "outline" || value === "files";
  if (key === "style") return typeof value === "string" && value.length > 0;
  if (key === "split.ratio") return typeof value === "number" && value >= 0.15 && value <= 0.85;
  if (key === "outline.width") return typeof value === "number" && Number.isFinite(value) && value > 0;
  return typeof value === typeof DEFAULTS[key];
}

/** Drops the shortcut overrides that are not a string or null (logged). */
function cleanKeys(raw: Record<string, unknown>): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const [id, v] of Object.entries(raw)) {
    if (v === null || typeof v === "string") out[id] = v;
    else log.warn(`settings: ignoring invalid shortcut for "${id}"`);
  }
  return out;
}

type Handler<K extends keyof Settings> = (value: Settings[K], key: K) => void;

export const SAVE_DELAY_MS = 300;

export class SettingsStore {
  private values: Settings = { ...DEFAULTS };
  /** Everything from the file, including keys this version doesn't know. */
  private extra: Record<string, unknown> = {};
  private readonly handlers = new Map<keyof Settings, Set<Handler<never>>>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private writing: Promise<void> = Promise.resolve();

  constructor(
    private readonly host: Pick<Host, "settingsRead" | "settingsWrite">,
    private readonly delayMs = SAVE_DELAY_MS,
  ) {}

  /** Merges the stored file over the defaults. Never throws. */
  async load(): Promise<void> {
    let stored: Record<string, unknown> | null = null;
    try {
      stored = await this.host.settingsRead();
    } catch (e) {
      log.warn(`settings: could not read the settings file: ${e}`);
    }
    const { values, extra } = this.parse(stored);
    this.values = values;
    this.extra = extra;
  }

  /** The stored object merged over the defaults; a bad value falls back to its default (logged, the file is not touched). */
  private parse(stored: Record<string, unknown> | null): { values: Settings; extra: Record<string, unknown> } {
    const values: Settings = { ...DEFAULTS, keys: {} };
    const extra: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(stored ?? {})) {
      if (k in DEFAULTS) {
        const key = k as keyof Settings;
        if (!valid(key, v)) log.warn(`settings: ignoring invalid value for "${k}"`);
        else if (key === "keys") values.keys = cleanKeys(v as Record<string, unknown>);
        else (values as unknown as Record<string, unknown>)[key] = v;
      } else {
        extra[k] = v;
      }
    }
    return { values, extra };
  }

  /** Takes over a settings file that changed on disk: every key whose value differs notifies its listeners. Nothing is written. */
  reload(stored: Record<string, unknown> | null): void {
    const { values, extra } = this.parse(stored);
    this.extra = extra;
    const old = this.values;
    this.values = values;
    for (const key of Object.keys(DEFAULTS) as (keyof Settings)[]) {
      if (JSON.stringify(old[key]) === JSON.stringify(values[key])) continue;
      for (const h of this.handlers.get(key) ?? []) (h as Handler<typeof key>)(values[key] as never, key);
    }
  }

  /** A save is waiting for its debounce timer. */
  get savePending(): boolean {
    return this.timer !== null;
  }

  get<K extends keyof Settings>(key: K): Settings[K] {
    return this.values[key];
  }

  /** Sets a value, notifies listeners and schedules a save (debounced). */
  set<K extends keyof Settings>(key: K, value: Settings[K]): void {
    if (!valid(key, value)) {
      log.warn(`settings: refusing invalid value for "${key}"`);
      return;
    }
    if (this.values[key] === value || (typeof value === "object" && JSON.stringify(this.values[key]) === JSON.stringify(value))) return;
    this.values[key] = value;
    for (const h of this.handlers.get(key) ?? []) (h as Handler<K>)(value, key);
    this.scheduleSave();
  }

  /** Calls `handler` whenever the key changes. Returns an unsubscribe function. */
  onChange<K extends keyof Settings>(key: K, handler: Handler<K>): () => void {
    let set = this.handlers.get(key);
    if (!set) this.handlers.set(key, (set = new Set()));
    set.add(handler as Handler<never>);
    return () => set.delete(handler as Handler<never>);
  }

  private scheduleSave(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), this.delayMs);
  }

  /** Saves now (and cancels a pending debounced save). */
  flush(): Promise<void> {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const snapshot: Record<string, unknown> = { ...this.extra, ...this.values };
    this.writing = this.writing
      .then(() => this.host.settingsWrite(snapshot))
      .catch((e) => log.error(`settings: save failed: ${e}`));
    return this.writing;
  }
}
