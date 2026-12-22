// The settings panel (FR-APP-02, FR-APP-03): an overlay opened with Ctrl+, or from the app menu. Every control
// writes through `settings.set`, so the change applies live and is saved to settings.json like any other.
// The keyboard section edits the shortcut overrides (the `keys` setting).

import { createElement, RotateCcw, X, type IconNode } from "lucide";
import type { CommandRegistry } from "../core/commands";
import { findConflict, formatShortcut, recordShortcut, type Conflict } from "../core/keys";
import { rankFuzzy } from "../core/fuzzy";
import type { Settings, SettingsStore, WidthModeSetting } from "../core/settings";
import type { Host } from "../host/host";
import type { Appearance } from "./appearance";
import { log } from "../core/log";
import { holdOverlay } from "./dialog";
import { WIDTH_INFO } from "./widthSwitch";

export type SectionId = "appearance" | "editor" | "files" | "export" | "keys" | "system";

const SECTIONS: { id: SectionId; label: string }[] = [
  { id: "appearance", label: "Appearance" },
  { id: "editor", label: "Editor" },
  { id: "files", label: "Files" },
  { id: "export", label: "Export" },
  { id: "keys", label: "Keyboard shortcuts" },
  { id: "system", label: "System" },
];

export interface SettingsPanelDeps {
  settings: SettingsStore;
  registry: CommandRegistry;
  appearance: Pick<Appearance, "styles">;
  host: Pick<Host, "settingsPath" | "stylesDir" | "logDir">;
  /** Opens a file or folder with the OS (a recorder in test mode). */
  openPath(path: string): Promise<void>;
  /** Width mode and zoom keep the reading position (main.ts); the panel goes through these. */
  setWidthMode(mode: WidthModeSetting): void;
  setZoom(percent: number): void;
  /** *Make default…* of the System section. */
  makeDefault(): void;
  /** *Clear the recent files list* of the Files section. */
  clearRecent(): void;
}

export interface SettingsPanel {
  open(section?: SectionId): void;
  close(): void;
  toggle(): void;
  isOpen(): boolean;
}

const icon = (node: IconNode, size = 14) => createElement(node, { width: size, height: size });

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> & { class?: string } = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  const { class: cls, ...rest } = props as Record<string, unknown>;
  if (cls) e.className = String(cls);
  Object.assign(e, rest);
  e.append(...kids);
  return e;
}

export function mountSettingsPanel(deps: SettingsPanelDeps): SettingsPanel {
  const { settings, registry } = deps;
  let overlay: HTMLElement | null = null;
  let release: (() => void) | null = null;
  let previousFocus: HTMLElement | null = null;
  let unsubscribe: (() => void)[] = [];

  const close = () => {
    if (!overlay) return;
    document.removeEventListener("keydown", onKeyCapture, true);
    for (const u of unsubscribe) u();
    unsubscribe = [];
    overlay.remove();
    overlay = null;
    release?.();
    release = null;
    previousFocus?.focus?.();
    previousFocus = null;
  };

  // ------------------------------------------------------------------ keyboard section state
  let recording: { id: string; pending: string | null; conflict: Conflict | null; error: string | null } | null = null;
  let renderKeys: (() => void) | null = null;

  const overridesNow = (): Record<string, string | null> => ({ ...settings.get("keys") });
  const defaultsOf = (id: string) => registry.defaultShortcutsOf(id);

  /** Stores `shortcut` for `id`; `replace` unbinds the command that had it. Only overrides are stored. */
  const bind = (id: string, shortcut: string, replace?: string) => {
    const o = overridesNow();
    if (replace) o[replace] = null;
    const d = defaultsOf(id);
    if (d.length === 1 && d[0] === shortcut) delete o[id];
    else o[id] = shortcut;
    settings.set("keys", o);
  };
  const unbind = (id: string) => {
    const o = overridesNow();
    if (defaultsOf(id).length === 0) delete o[id];
    else o[id] = null;
    settings.set("keys", o);
  };
  const reset = (id: string) => {
    const o = overridesNow();
    delete o[id];
    settings.set("keys", o);
  };

  const stopRecording = () => {
    recording = null;
    renderKeys?.();
  };

  const labelOf = (c: Conflict) => (c.kind === "command" ? (registry.get(c.id)?.label ?? c.id) : c.label);

  /** The recorder owns every key while a shortcut is being recorded. Returns true if it took the key. */
  const recordKey = (e: KeyboardEvent): boolean => {
    if (!recording) return false;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === "Escape") {
      stopRecording();
      return true;
    }
    const plainEnter = e.key === "Enter" && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey;
    if (plainEnter) {
      const r = recording;
      if (!r.pending) r.error = "Press the new shortcut first.";
      else if (r.conflict?.kind === "reserved") r.error = `${labelOf(r.conflict)} is reserved. Press another shortcut.`;
      else if (r.conflict) r.error = `Already used by ${labelOf(r.conflict)}: choose Replace or Cancel.`;
      else {
        bind(r.id, r.pending);
        stopRecording();
        return true;
      }
      renderKeys?.();
      return true;
    }
    const rec = recordShortcut(e);
    if ("pending" in rec) return true;
    if ("error" in rec) {
      recording = { ...recording, pending: null, conflict: null, error: rec.error };
    } else {
      recording = { ...recording, pending: rec.shortcut, conflict: findConflict(registry.shortcutTable(), recording.id, rec.shortcut), error: null };
    }
    renderKeys?.();
    return true;
  };

  const onKeyCapture = (e: KeyboardEvent) => {
    if (!overlay) return;
    if (recordKey(e)) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === "Tab") {
      // Keep the focus inside the panel.
      const items = [...overlay.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled), select:not(:disabled)")].filter((x) => x.offsetParent !== null);
      if (!items.length) return;
      const i = items.indexOf(document.activeElement as HTMLElement);
      const next = i < 0 ? 0 : (i + (e.shiftKey ? -1 : 1) + items.length) % items.length;
      if ((e.shiftKey && i === 0) || (!e.shiftKey && i === items.length - 1) || i < 0) {
        e.preventDefault();
        items[next].focus();
      }
    } else if (e.ctrlKey || e.metaKey) {
      // The app's shortcuts do not act behind the panel (Ctrl+, itself closes it through the command).
      if (!(e.key === "," && e.ctrlKey && !e.altKey)) e.stopPropagation();
    }
  };

  // ------------------------------------------------------------------ building the sections
  const open = (section: SectionId = "appearance") => {
    if (overlay) {
      show(section);
      return;
    }
    previousFocus = document.activeElement as HTMLElement | null;
    release = holdOverlay();
    overlay = el("div", { id: "settings-overlay" });
    const panel = el("div", { id: "settings" });
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-modal", "true");
    panel.setAttribute("aria-labelledby", "settings-title");
    const head = el("div", { id: "settings-head" }, el("h2", { id: "settings-title", textContent: "Settings" }));
    const closeBtn = el("button", { id: "settings-close", type: "button", class: "icon-button", title: "Close (Esc)" }, icon(X, 16));
    closeBtn.setAttribute("aria-label", "Close settings");
    closeBtn.addEventListener("click", close);
    head.append(closeBtn);
    const body = el("div", { id: "settings-body" });
    const nav = el("nav", { id: "settings-nav" });
    nav.setAttribute("aria-label", "Settings sections");
    const content = el("div", { id: "settings-content" });
    body.append(nav, content);
    panel.append(head, body);
    overlay.append(panel);
    overlay.addEventListener("mousedown", (e) => {
      if (e.target === overlay) close();
    });
    document.body.append(overlay);
    document.addEventListener("keydown", onKeyCapture, true);

    const sections = new Map<SectionId, HTMLElement>();
    for (const s of SECTIONS) {
      const b = el("button", { id: `settings-nav-${s.id}`, type: "button", class: "settings-nav-item", textContent: s.label });
      b.addEventListener("click", () => show(s.id));
      nav.append(b);
      const sec = el("section", { id: `settings-section-${s.id}`, class: "settings-section" });
      sec.setAttribute("aria-label", s.label);
      sec.hidden = true;
      content.append(sec);
      sections.set(s.id, sec);
    }
    show = (id) => {
      if (recording) stopRecording();
      for (const [k, sec] of sections) {
        sec.hidden = k !== id;
        nav.querySelector(`#settings-nav-${k}`)?.setAttribute("aria-current", String(k === id));
      }
    };

    buildAppearance(sections.get("appearance")!);
    buildEditor(sections.get("editor")!);
    buildFiles(sections.get("files")!);
    buildExport(sections.get("export")!);
    buildKeys(sections.get("keys")!);
    buildSystem(sections.get("system")!);
    show(section);
    (nav.querySelector(`#settings-nav-${section}`) as HTMLElement | null)?.focus();
  };
  let show: (id: SectionId) => void = () => {};

  // ---- controls: each one reads its setting now, writes through settings.set, and follows later changes (an edit of the file)
  const watch = <K extends keyof Settings>(key: K, sync: () => void) => void unsubscribe.push(settings.onChange(key, sync));

  function row(label: string, control: HTMLElement, hint?: string): HTMLElement {
    const lab = el("label", { class: "set-label", textContent: label });
    if (control.id) lab.htmlFor = control.id;
    const r = el("div", { class: "set-row" }, lab, el("div", { class: "set-control" }, control));
    if (hint) r.querySelector(".set-control")!.append(el("div", { class: "set-hint", textContent: hint }));
    return r;
  }

  function select<K extends keyof Settings>(id: string, key: K, options: { value: string; label: string }[], apply?: (v: string) => void): HTMLSelectElement {
    const s = el("select", { id });
    for (const o of options) s.append(el("option", { value: o.value, textContent: o.label }));
    const sync = () => {
      s.value = String(settings.get(key));
    };
    s.addEventListener("change", () => (apply ? apply(s.value) : settings.set(key, s.value as Settings[K])));
    sync();
    watch(key, sync);
    return s;
  }

  function numberInput(id: string, key: "font.size" | "content.width" | "zoom" | "recent.max" | "pdf.margins" | "autosave.delay", min: number, max: number, apply?: (n: number) => void): HTMLInputElement {
    const i = el("input", { id, type: "number", min: String(min), max: String(max), step: "1" });
    const sync = () => {
      if (document.activeElement !== i) i.value = String(settings.get(key));
    };
    i.addEventListener("input", () => {
      const n = Number(i.value);
      if (i.value === "" || !Number.isFinite(n) || n < min || n > max) return;
      if (apply) apply(n);
      else settings.set(key, n);
    });
    i.addEventListener("blur", () => {
      i.value = String(settings.get(key)); // an out-of-range entry goes back to the value in force
    });
    sync();
    watch(key, sync);
    return i;
  }

  function textInput(id: string, key: "font.body" | "font.mono", placeholder: string): HTMLInputElement {
    const i = el("input", { id, type: "text", placeholder, spellcheck: false });
    const sync = () => {
      if (document.activeElement !== i) i.value = settings.get(key);
    };
    i.addEventListener("input", () => settings.set(key, i.value));
    sync();
    watch(key, sync);
    return i;
  }

  function checkbox(id: string, key: "editor.lineNumbers" | "code.wrap" | "code.lineNumbers" | "session.reopen" | "defaultApp.ask" | "editor.spellcheck"): HTMLInputElement {
    const c = el("input", { id, type: "checkbox" });
    const sync = () => {
      c.checked = settings.get(key);
    };
    c.addEventListener("change", () => settings.set(key, c.checked));
    sync();
    watch(key, sync);
    return c;
  }

  function button(id: string, label: string, run: () => void): HTMLButtonElement {
    const b = el("button", { id, type: "button", class: "set-button", textContent: label });
    b.addEventListener("click", run);
    return b;
  }

  function buildAppearance(sec: HTMLElement): void {
    sec.append(
      row("Theme", select("set-theme", "theme", [{ value: "system", label: "Follow system" }, { value: "light", label: "Light" }, { value: "dark", label: "Dark" }])),
    );
    const style = el("select", { id: "set-style" });
    const syncStyle = () => {
      style.value = settings.get("style");
    };
    void deps.appearance.styles().then((list) => {
      for (const s of list) style.append(el("option", { value: s.id, textContent: s.custom ? `${s.label} (custom)` : s.label }));
      if (![...style.options].some((o) => o.value === settings.get("style"))) style.append(el("option", { value: settings.get("style"), textContent: settings.get("style") }));
      syncStyle();
    });
    style.addEventListener("change", () => settings.set("style", style.value));
    watch("style", syncStyle);
    sec.append(row("Rendering style", style));
    sec.append(row("Body font", textInput("set-font-body", "font.body", "Segoe UI"), "A font family name. Falls back to the style's own if it is not installed."));
    sec.append(row("Monospace font", textInput("set-font-mono", "font.mono", "Cascadia Mono, Consolas"), "Code blocks and the source editor."));
    sec.append(row("Font size (px)", numberInput("set-font-size", "font.size", 8, 40)));
    sec.append(row("Content width (px)", numberInput("set-content-width", "content.width", 320, 4000), "The width of the text column in the rendered view."));
    sec.append(
      row(
        "Rendered width",
        select(
          "set-width-mode",
          "content.widthMode",
          WIDTH_INFO.map((w) => ({ value: w.mode, label: w.label })),
          (v) => deps.setWidthMode(v as WidthModeSetting),
        ),
      ),
    );
    sec.append(row("Zoom (%)", numberInput("set-zoom", "zoom", 50, 300, (n) => deps.setZoom(n)), "Also Ctrl+Plus, Ctrl+Minus, Ctrl+0 and Ctrl+mouse wheel."));
  }

  function buildEditor(sec: HTMLElement): void {
    sec.append(
      row(
        "Open documents in",
        select("set-default-mode", "defaultMode", [
          { value: "rendered", label: "Rendered" },
          { value: "source", label: "Source" },
          { value: "split", label: "Split" },
          { value: "live", label: "Live" },
          { value: "last", label: "The mode used last" },
        ]),
        "A new empty document (Ctrl+N) never opens in Rendered: it opens in Split.",
      ),
    );
    sec.append(row("Line numbers", checkbox("set-line-numbers", "editor.lineNumbers")));
    sec.append(row("Wrap long lines in code blocks", checkbox("set-code-wrap", "code.wrap")));
    sec.append(row("Line numbers in code blocks", checkbox("set-code-lines", "code.lineNumbers")));
    sec.append(
      row(
        "Spell checking",
        checkbox("set-spellcheck", "editor.spellcheck"),
        "With the system's dictionaries (English, Hungarian, ...). Code is not checked.",
      ),
    );
  }

  function buildFiles(sec: HTMLElement): void {
    sec.append(row("Reopen the last session", checkbox("set-session-reopen", "session.reopen"), "When MdTiger starts without a file, its tabs and its folder come back."));
    sec.append(
      row(
        "Autosave",
        select("set-autosave", "autosave", [
          { value: "off", label: "Off" },
          { value: "delay", label: "After a pause in typing" },
          { value: "focus", label: "When leaving the tab or the window" },
        ]),
        "Only documents that have a file and no conflict on disk.",
      ),
    );
    sec.append(row("Autosave pause (s)", numberInput("set-autosave-delay", "autosave.delay", 1, 600)));
    sec.append(row("Recent files", numberInput("set-recent-max", "recent.max", 1, 50), "How many files the Open recent menu lists."));
    sec.append(row("", button("set-clear-recent", "Clear the recent files list", () => deps.clearRecent())));
  }

  function buildExport(sec: HTMLElement): void {
    sec.append(
      row(
        "PDF page size",
        select("set-pdf-size", "pdf.pageSize", [
          { value: "A4", label: "A4" },
          { value: "Letter", label: "Letter" },
        ]),
        "Export to PDF (File menu or the command palette). Printing uses the print dialog's own settings.",
      ),
    );
    sec.append(
      row(
        "PDF orientation",
        select("set-pdf-orientation", "pdf.orientation", [
          { value: "portrait", label: "Portrait" },
          { value: "landscape", label: "Landscape" },
        ]),
      ),
    );
    sec.append(row("PDF margins (mm)", numberInput("set-pdf-margins", "pdf.margins", 0, 50), "The same on all four sides."));
  }

  function buildSystem(sec: HTMLElement): void {
    sec.append(row("Default Markdown app", checkbox("set-default-ask", "defaultApp.ask"), "Ask at startup if MdTiger is not the default app for .md files."));
    sec.append(row("", button("set-make-default", "Make MdTiger the default app…", () => deps.makeDefault())));
    const run = (get: () => Promise<string>) => () => void get().then((p) => deps.openPath(p)).catch((e) => log.warn(`settings: cannot open: ${e}`));
    sec.append(row("Settings file", button("set-open-settings", "Open settings.json", run(() => deps.host.settingsPath())), "Changes you save in the file apply at once."));
    sec.append(row("Styles", button("set-open-styles", "Open the styles folder", run(() => deps.host.stylesDir()))));
    sec.append(row("Log files", button("set-open-logs", "Open the log folder", run(() => deps.host.logDir()))));
  }

  // ------------------------------------------------------------------ the shortcut editor
  function buildKeys(sec: HTMLElement): void {
    const filter = el("input", { id: "keys-filter", type: "search", placeholder: "Search commands", spellcheck: false });
    filter.setAttribute("aria-label", "Search commands");
    const resetAll = button("keys-reset-all", "Reset all", () => {
      stopRecording();
      settings.set("keys", {});
    });
    const top = el("div", { id: "keys-top" }, filter, resetAll);
    const table = el("div", { id: "keys-table" });
    table.setAttribute("role", "table");
    sec.append(top, table);

    const render = () => {
      const q = filter.value;
      const all = registry.list();
      const rows = q.trim() ? rankFuzzy(all, q, (c) => [c.label, c.id]) : [...all].sort((a, b) => a.label.localeCompare(b.label));
      const overrides = settings.get("keys");
      table.replaceChildren();
      for (const c of rows) {
        const rec = recording?.id === c.id ? recording : null;
        const shortcuts = registry.shortcutsOf(c.id);
        const r = el("div", { class: "key-row" });
        r.dataset.command = c.id;
        r.setAttribute("role", "row");
        if (c.id in overrides) r.classList.add("changed");
        const name = el("span", { class: "key-label", textContent: c.label });
        const cell = el("button", { type: "button", class: "key-cell", id: `key-cell-${c.id}` });
        if (rec) {
          cell.classList.add("recording");
          cell.textContent = rec.pending ? formatShortcut(rec.pending) : "Press the new shortcut…";
        } else {
          cell.textContent = shortcuts.length ? shortcuts.map(formatShortcut).join(", ") : "Not set";
          if (!shortcuts.length) cell.classList.add("unset");
        }
        cell.title = "Click, then press the new shortcut";
        cell.addEventListener("click", () => {
          recording = { id: c.id, pending: null, conflict: null, error: null };
          render();
          table.querySelector<HTMLElement>(`#key-cell-${CSS.escape(c.id)}`)?.focus();
        });
        const actions = el("span", { class: "key-actions" });
        if (c.id in overrides) {
          const b = el("button", { type: "button", class: "icon-button key-reset", title: "Reset to the default shortcut" }, icon(RotateCcw));
          b.setAttribute("aria-label", `Reset ${c.label}`);
          b.addEventListener("click", () => {
            stopRecording();
            reset(c.id);
          });
          actions.append(b);
        }
        if (shortcuts.length) {
          const b = el("button", { type: "button", class: "icon-button key-clear", title: "Remove the shortcut" }, icon(X));
          b.setAttribute("aria-label", `Remove the shortcut of ${c.label}`);
          b.addEventListener("click", () => {
            stopRecording();
            unbind(c.id);
          });
          actions.append(b);
        }
        r.append(name, cell, actions);
        if (rec && (rec.error || rec.conflict || rec.pending)) {
          const msg = el("div", { class: "key-message" });
          msg.setAttribute("role", "status");
          if (rec.error) msg.textContent = rec.error;
          else if (rec.conflict?.kind === "reserved") msg.textContent = `${labelOf(rec.conflict)} is reserved and cannot be changed. Press another shortcut.`;
          else if (rec.conflict) {
            msg.textContent = `Already used by ${labelOf(rec.conflict)}. `;
            const other = rec.conflict.id;
            const pending = rec.pending!;
            const replace = button("key-replace", "Replace", () => {
              bind(c.id, pending, other);
              stopRecording();
            });
            const cancel = button("key-cancel", "Cancel", stopRecording);
            msg.append(replace, cancel);
          } else msg.textContent = "Press Enter to keep it, Escape to cancel.";
          r.append(msg);
        }
        table.append(r);
      }
      if (!rows.length) table.append(el("div", { class: "key-none", textContent: "No matching command" }));
    };
    renderKeys = render;
    filter.addEventListener("input", () => {
      recording = null;
      render();
    });
    unsubscribe.push(() => {
      renderKeys = null;
      recording = null;
    });
    watch("keys", render);
    render();
  }

  return { open, close, toggle: () => (overlay ? close() : open()), isOpen: () => overlay !== null };
}
