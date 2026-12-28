import { EditorState, Text } from "@codemirror/state";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EditorView } from "@codemirror/view";
import { Autosave, autosavable } from "./autosave";
import { Doc } from "./doc";
import { DEFAULTS, type Settings } from "./settings";

/** A document whose "view" is a plain state holder; `type` changes its text. */
function makeDoc(id: string, path: string | null, text = "saved"): Doc & { type(t: string): void } {
  const d = new Doc(id, { path, bom: false, lineSeparator: "\n", savedDoc: Text.of([text]), mtime: 0, lossy: false, untitledNo: 1 });
  const holder = { state: EditorState.create({ doc: text }) };
  d.view = holder as unknown as EditorView;
  return Object.assign(d, {
    type(t: string) {
      holder.state = holder.state.update({ changes: { from: 0, to: holder.state.doc.length, insert: t } }).state;
    },
  });
}

function rig(docs: Doc[], settings: Partial<Pick<Settings, "autosave" | "autosave.delay">> = {}) {
  const values = { autosave: DEFAULTS.autosave, "autosave.delay": DEFAULTS["autosave.delay"], ...settings };
  let change = () => {};
  let blur = () => {};
  const settingCbs: (() => void)[] = [];
  let active: string | null = docs[0]?.id ?? null;
  const saved: string[] = [];
  let fail = false;
  const a = new Autosave({
    docs: () => docs,
    activeId: () => active,
    onChange: (cb) => void (change = cb),
    async save(doc) {
      if (fail) return false;
      saved.push(doc.id);
      doc.savedDoc = doc.view.state.doc;
      change();
      return true;
    },
    setting: (k) => values[k] as never,
    onSetting: (_k, cb) => void settingCbs.push(cb),
    onWindowBlur: (cb) => void (blur = cb),
  });
  return {
    a,
    saved,
    emit: () => change(),
    blur: () => blur(),
    activate(id: string) {
      active = id;
      change();
    },
    set<K extends keyof typeof values>(k: K, v: (typeof values)[K]) {
      values[k] = v;
      for (const cb of settingCbs) cb();
    },
    failSaves(on: boolean) {
      fail = on;
    },
  };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("autosave", () => {
  it("is off by default: nothing is saved", async () => {
    expect(DEFAULTS.autosave).toBe("off");
    const d = makeDoc("1", "/a.md");
    const r = rig([d]);
    d.type("edited");
    r.emit();
    r.blur();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(r.saved).toEqual([]);
  });

  it("delay: saves the pause after the last change, and a new edit restarts the wait", async () => {
    const d = makeDoc("1", "/a.md");
    const r = rig([d], { autosave: "delay", "autosave.delay": 5 });
    d.type("one");
    r.emit();
    await vi.advanceTimersByTimeAsync(4000);
    d.type("two");
    r.emit();
    await vi.advanceTimersByTimeAsync(4000);
    expect(r.saved).toEqual([]);
    // An unrelated emit (another tab's banner, say) does not restart the wait.
    r.emit();
    await vi.advanceTimersByTimeAsync(1000);
    expect(r.saved).toEqual(["1"]);
    expect(d.isDirty).toBe(false);
  });

  it("focus: saves the tab that is left, and every tab when the window loses focus", async () => {
    const a = makeDoc("1", "/a.md");
    const b = makeDoc("2", "/b.md");
    const r = rig([a, b], { autosave: "focus" });
    a.type("edit a");
    r.emit();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(r.saved).toEqual([]);
    r.activate("2");
    await vi.advanceTimersByTimeAsync(0);
    expect(r.saved).toEqual(["1"]);
    b.type("edit b");
    r.blur();
    await vi.advanceTimersByTimeAsync(0);
    expect(r.saved).toEqual(["1", "2"]);
  });

  it("never saves untitled, missing, lossy or bannered documents", async () => {
    const untitled = makeDoc("1", null);
    const missing = makeDoc("2", "/m.md");
    missing.missing = true;
    const lossy = makeDoc("3", "/l.md");
    lossy.lossy = true;
    const changed = makeDoc("4", "/c.md");
    changed.banner = { kind: "changed", text: "changed on disk" };
    const restored = makeDoc("5", "/r.md");
    restored.banner = { kind: "restored", text: "restored" };
    const docs = [untitled, missing, lossy, changed, restored];
    for (const d of docs) d.type("edited");
    expect(docs.map(autosavable)).toEqual([false, false, false, false, false]);
    const r = rig(docs, { autosave: "delay", "autosave.delay": 1 });
    r.emit();
    r.blur();
    await vi.advanceTimersByTimeAsync(5000);
    expect(r.saved).toEqual([]);
    expect(r.a.pending).toEqual([]);
  });

  it("a failed save is not retried until the text changes", async () => {
    const d = makeDoc("1", "/a.md");
    const r = rig([d], { autosave: "delay", "autosave.delay": 1 });
    r.failSaves(true);
    d.type("x");
    r.emit();
    await vi.advanceTimersByTimeAsync(1000);
    r.failSaves(false);
    r.emit();
    await vi.advanceTimersByTimeAsync(5000);
    expect(r.saved).toEqual([]);
    expect(r.a.pending).toEqual([]);
    d.type("xy");
    r.emit();
    await vi.advanceTimersByTimeAsync(1000);
    expect(r.saved).toEqual(["1"]);
  });

  it("switching the setting off drops pending saves; on again picks up dirty documents", async () => {
    const d = makeDoc("1", "/a.md");
    const r = rig([d], { autosave: "delay", "autosave.delay": 2 });
    d.type("x");
    r.emit();
    r.set("autosave", "off");
    await vi.advanceTimersByTimeAsync(5000);
    expect(r.saved).toEqual([]);
    r.set("autosave", "delay");
    await vi.advanceTimersByTimeAsync(2000);
    expect(r.saved).toEqual(["1"]);
  });
});
