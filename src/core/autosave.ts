// Autosave (FR-FILE-09, S17), off by default. Two triggers: a pause in typing
// (`autosave: "delay"`, `autosave.delay` seconds) or leaving the document
// (`"focus"`: another tab is activated, or the window loses focus).
//
// It saves through Workspace.save, so drafts, the file watcher, the recent
// list and source fidelity behave as for Ctrl+S. The most conservative rules
// decide what is never saved on its own: untitled documents (Save As needs a
// dialog), a document with a banner (changed or deleted on disk, a restored or
// stale draft: the user decides first), a lossy file (saving replaces invalid
// bytes for good, OI-06), and a document whose last autosave failed, until
// its text changes again.

import type { Text } from "@codemirror/state";
import type { Doc } from "./doc";
import type { AutosaveSetting, Settings, SettingsStore } from "./settings";
import type { Workspace } from "./workspace";

export interface AutosaveDeps {
  docs(): readonly Doc[];
  activeId(): string | null;
  /** Called after any change to the tabs or a document's text (Workspace.onChange). */
  onChange(cb: () => void): void;
  save(doc: Doc): Promise<boolean>;
  setting<K extends "autosave" | "autosave.delay">(key: K): Settings[K];
  onSetting(key: "autosave" | "autosave.delay", cb: () => void): void;
  /** The window lost focus (`blur`). */
  onWindowBlur(cb: () => void): void;
}

/** Whether a document may be saved without the user asking. */
export function autosavable(doc: Doc): boolean {
  return doc.path !== null && doc.isDirty && !doc.missing && doc.banner === null && !doc.lossy;
}

export class Autosave {
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  /** The text each pending timer was started for: a new edit restarts it, other changes do not. */
  private readonly seen = new Map<string, Text>();
  /** The text whose autosave failed: not tried again until the text changes. */
  private readonly failed = new Map<string, Text>();
  private readonly saving = new Set<string>();
  private lastActive: string | null;

  constructor(private readonly d: AutosaveDeps) {
    this.lastActive = d.activeId();
    d.onChange(() => this.changed());
    d.onSetting("autosave", () => this.reset());
    d.onSetting("autosave.delay", () => this.reset());
    d.onWindowBlur(() => {
      if (this.mode === "focus") for (const doc of this.d.docs()) void this.saveDoc(doc);
    });
    this.changed(); // it is created when autosave is switched on: documents that are dirty already are picked up
  }

  get mode(): AutosaveSetting {
    return this.d.setting("autosave");
  }

  private clearTimer(id: string): void {
    const t = this.timers.get(id);
    if (t) clearTimeout(t);
    this.timers.delete(id);
    this.seen.delete(id);
  }

  /** The setting changed: pending timers go, and the documents are looked at again. */
  private reset(): void {
    for (const id of [...this.timers.keys()]) this.clearTimer(id);
    this.changed();
  }

  private changed(): void {
    const docs = this.d.docs();
    const active = this.d.activeId();
    // Leaving a tab (focus mode): the tab that was active is saved.
    if (active !== this.lastActive) {
      const left = docs.find((x) => x.id === this.lastActive);
      this.lastActive = active;
      if (left && this.mode === "focus") void this.saveDoc(left);
    }
    // Closed tabs: their timers go.
    for (const id of [...this.timers.keys()]) if (!docs.some((x) => x.id === id)) this.clearTimer(id);
    if (this.mode !== "delay") return;
    for (const doc of docs) {
      if (!autosavable(doc)) {
        this.clearTimer(doc.id);
        continue;
      }
      const text = doc.view.state.doc;
      if (this.seen.get(doc.id) === text || this.failed.get(doc.id) === text) continue;
      this.clearTimer(doc.id);
      this.seen.set(doc.id, text);
      this.timers.set(
        doc.id,
        setTimeout(() => {
          this.timers.delete(doc.id);
          this.seen.delete(doc.id);
          void this.saveDoc(doc);
        }, this.d.setting("autosave.delay") * 1000),
      );
    }
  }

  /** Saves `doc` if it may be saved on its own. Resolves to whether it was saved. */
  async saveDoc(doc: Doc): Promise<boolean> {
    if (this.mode === "off" || !autosavable(doc) || this.saving.has(doc.id)) return false;
    if (!this.d.docs().includes(doc)) return false;
    const text = doc.view.state.doc;
    if (this.failed.get(doc.id) === text) return false;
    this.saving.add(doc.id);
    try {
      const ok = await this.d.save(doc);
      if (ok) this.failed.delete(doc.id);
      else this.failed.set(doc.id, text);
      return ok;
    } finally {
      this.saving.delete(doc.id);
    }
  }

  /** Test hook: documents with a pending delay timer. */
  get pending(): string[] {
    return [...this.timers.keys()];
  }
}

/** The app's autosave: the workspace's tabs, the settings and the window's blur (the wiring lives here, not in the startup bundle). */
export function autosaveFor(ws: Workspace, settings: SettingsStore): Autosave {
  return new Autosave({
    docs: () => ws.docs,
    activeId: () => ws.activeId,
    onChange: (cb) => ws.onChange(cb),
    save: (d) => ws.save(d),
    setting: (k) => settings.get(k),
    onSetting: (k, cb) => void settings.onChange(k, cb),
    onWindowBlur: (cb) => window.addEventListener("blur", cb),
  });
}
