import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULTS, SAVE_DELAY_MS, SettingsStore, modeForNewDoc } from "./settings";

type Stored = Record<string, unknown> | null;

function fakeHost(initial: Stored) {
  const writes: Record<string, unknown>[] = [];
  return {
    writes,
    host: {
      settingsRead: async () => initial,
      settingsWrite: async (s: Record<string, unknown>) => {
        writes.push(s);
      },
    },
  };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("SettingsStore", () => {
  it("uses the defaults when there is no file", async () => {
    const { host } = fakeHost(null);
    const s = new SettingsStore(host);
    await s.load();
    expect(s.get("theme")).toBe(DEFAULTS.theme);
    expect(s.get("outline.visible")).toBe(true);
    expect(s.get("outline.width")).toBe(260);
  });

  it("file values override the defaults", async () => {
    const { host } = fakeHost({ theme: "dark", "outline.width": 300 });
    const s = new SettingsStore(host);
    await s.load();
    expect(s.get("theme")).toBe("dark");
    expect(s.get("outline.width")).toBe(300);
    expect(s.get("outline.visible")).toBe(true);
  });

  it("ignores values of the wrong type", async () => {
    const { host } = fakeHost({ theme: "purple", "outline.visible": "yes", "outline.width": -5, "panel.tab": "search" });
    const s = new SettingsStore(host);
    await s.load();
    expect(s.get("theme")).toBe("system");
    expect(s.get("panel.tab")).toBe("outline");
    expect(s.get("outline.visible")).toBe(true);
    expect(s.get("outline.width")).toBe(260);
  });

  it("falls back to defaults when reading fails", async () => {
    const s = new SettingsStore({
      settingsRead: async () => {
        throw new Error("disk on fire");
      },
      settingsWrite: async () => {},
    });
    await s.load();
    expect(s.get("theme")).toBe("system");
  });

  it("keeps unknown keys when saving", async () => {
    const { host, writes } = fakeHost({ theme: "light", "future.key": { a: [1, 2] } });
    const s = new SettingsStore(host);
    await s.load();
    s.set("theme", "dark");
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
    expect(writes).toHaveLength(1);
    expect(writes[0]).toEqual({ ...DEFAULTS, theme: "dark", "future.key": { a: [1, 2] } });
  });

  it("several set calls within the delay cause one write", async () => {
    const { host, writes } = fakeHost(null);
    const s = new SettingsStore(host);
    await s.load();
    s.set("theme", "dark");
    await vi.advanceTimersByTimeAsync(100);
    s.set("outline.width", 320);
    await vi.advanceTimersByTimeAsync(100);
    s.set("outline.visible", false);
    expect(writes).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({ theme: "dark", "outline.width": 320, "outline.visible": false });
  });

  it("setting the same value again doesn't schedule a write", async () => {
    const { host, writes } = fakeHost(null);
    const s = new SettingsStore(host);
    await s.load();
    s.set("theme", "system");
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS * 2);
    expect(writes).toHaveLength(0);
  });

  it("flush() saves immediately", async () => {
    const { host, writes } = fakeHost(null);
    const s = new SettingsStore(host);
    await s.load();
    s.set("theme", "dark");
    await s.flush();
    expect(writes).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS * 2);
    expect(writes).toHaveLength(1);
  });

  it("onChange fires on a change, not on an unchanged set, and can unsubscribe", async () => {
    const { host } = fakeHost(null);
    const s = new SettingsStore(host);
    await s.load();
    const handler = vi.fn();
    const off = s.onChange("theme", handler);
    s.set("theme", "dark");
    s.set("theme", "dark");
    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler).toHaveBeenCalledWith("dark", "theme");
    off();
    s.set("theme", "light");
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("a failing save is logged, not thrown, and later saves still work", async () => {
    let fail = true;
    const writes: unknown[] = [];
    const s = new SettingsStore({
      settingsRead: async () => null,
      settingsWrite: async (v) => {
        if (fail) throw new Error("locked");
        writes.push(v);
      },
    });
    await s.load();
    s.set("theme", "dark");
    await expect(s.flush()).resolves.toBeUndefined();
    fail = false;
    s.set("theme", "light");
    await s.flush();
    expect(writes).toHaveLength(1);
  });
});

describe("S08 settings", () => {
  it("has the documented defaults", () => {
    expect(DEFAULTS.style).toBe("github");
    expect(DEFAULTS["content.width"]).toBe(800);
    expect(DEFAULTS["content.widthMode"]).toBe("fixed");
    expect(DEFAULTS["font.size"]).toBe(16);
    expect(DEFAULTS.zoom).toBe(100);
  });

  it("refuses out-of-range and unknown values", async () => {
    const { host } = fakeHost({ zoom: 500, "content.widthMode": "huge", "font.size": 2, "content.width": 10, style: "" });
    const s = new SettingsStore(host);
    await s.load();
    expect(s.get("zoom")).toBe(100);
    expect(s.get("content.widthMode")).toBe("fixed");
    expect(s.get("font.size")).toBe(16);
    expect(s.get("content.width")).toBe(800);
    expect(s.get("style")).toBe("github");
  });

  it("accepts valid values", async () => {
    const { host } = fakeHost({ zoom: 150, "content.widthMode": "tables", style: "custom:big-headings", theme: "dark" });
    const s = new SettingsStore(host);
    await s.load();
    expect(s.get("zoom")).toBe(150);
    expect(s.get("content.widthMode")).toBe("tables");
    expect(s.get("style")).toBe("custom:big-headings");
  });
});

describe("S17 settings", () => {
  it("autosave and spell checking are off by default", () => {
    expect(DEFAULTS.autosave).toBe("off");
    expect(DEFAULTS["autosave.delay"]).toBe(5);
    expect(DEFAULTS["editor.spellcheck"]).toBe(false);
  });

  it("validates the autosave mode and pause", async () => {
    const bad = new SettingsStore(fakeHost({ autosave: "always", "autosave.delay": 0, "editor.spellcheck": "yes" }).host);
    await bad.load();
    expect(bad.get("autosave")).toBe("off");
    expect(bad.get("autosave.delay")).toBe(5);
    expect(bad.get("editor.spellcheck")).toBe(false);
    const good = new SettingsStore(fakeHost({ autosave: "focus", "autosave.delay": 30, "editor.spellcheck": true }).host);
    await good.load();
    expect(good.get("autosave")).toBe("focus");
    expect(good.get("autosave.delay")).toBe(30);
    expect(good.get("editor.spellcheck")).toBe(true);
  });
});

describe("modeForNewDoc", () => {
  it("opens a new document in Split instead of Rendered, otherwise in the default mode", () => {
    expect(modeForNewDoc("rendered")).toBe("split");
    expect(modeForNewDoc("split")).toBe("split");
    expect(modeForNewDoc("source")).toBe("source");
  });
});

describe("S09 settings", () => {
  it("has the new keys with their defaults", async () => {
    const { host } = fakeHost(null);
    const s = new SettingsStore(host);
    await s.load();
    expect(s.get("session.reopen")).toBe(true);
    expect(s.get("recent.max")).toBe(10);
    expect(s.get("defaultApp.ask")).toBe(true);
    expect(s.get("keys")).toEqual({});
  });

  it("accepts the last used mode as the default mode", async () => {
    const { host } = fakeHost({ defaultMode: "last" });
    const s = new SettingsStore(host);
    await s.load();
    expect(s.get("defaultMode")).toBe("last");
  });

  it("accepts Live as the default mode (S18); a new empty document opens in Live then", async () => {
    const { host } = fakeHost({ defaultMode: "live" });
    const s = new SettingsStore(host);
    await s.load();
    expect(s.get("defaultMode")).toBe("live");
    expect(modeForNewDoc("live")).toBe("live");
  });

  it("a new empty document still opens in Split when the resolved default is Rendered", () => {
    // main.ts resolves "last" to the last used mode before it reaches modeForNewDoc.
    expect(modeForNewDoc("rendered")).toBe("split");
  });

  it("keeps shortcut overrides (strings and null) and drops other entries", async () => {
    const { host } = fakeHost({ keys: { "format.bold": "Mod-Shift-b", "file.new": null, bad: 5 } });
    const s = new SettingsStore(host);
    await s.load();
    expect(s.get("keys")).toEqual({ "format.bold": "Mod-Shift-b", "file.new": null });
  });

  it("falls back per key for invalid values and does not write the file", async () => {
    const { host, writes } = fakeHost({ "recent.max": 0, "session.reopen": "yes", keys: [1], theme: "dark" });
    const s = new SettingsStore(host);
    await s.load();
    expect(s.get("recent.max")).toBe(10);
    expect(s.get("session.reopen")).toBe(true);
    expect(s.get("keys")).toEqual({});
    expect(s.get("theme")).toBe("dark");
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS * 3);
    expect(writes).toEqual([]);
  });

  it("reload tells the listeners of the keys that changed, and only those", async () => {
    const { host, writes } = fakeHost({ theme: "light" });
    const s = new SettingsStore(host);
    await s.load();
    const theme = vi.fn();
    const zoom = vi.fn();
    const keys = vi.fn();
    s.onChange("theme", theme);
    s.onChange("zoom", zoom);
    s.onChange("keys", keys);
    s.reload({ theme: "dark", keys: { "format.bold": "Mod-Shift-b" } });
    expect(theme).toHaveBeenCalledWith("dark", "theme");
    expect(keys).toHaveBeenCalledWith({ "format.bold": "Mod-Shift-b" }, "keys");
    expect(zoom).not.toHaveBeenCalled();
    expect(s.get("theme")).toBe("dark");
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS * 3);
    expect(writes).toEqual([]); // a reload never writes
  });

  it("a key removed from the file goes back to its default", async () => {
    const { host } = fakeHost({ theme: "dark" });
    const s = new SettingsStore(host);
    await s.load();
    const theme = vi.fn();
    s.onChange("theme", theme);
    s.reload({});
    expect(s.get("theme")).toBe("system");
    expect(theme).toHaveBeenCalledWith("system", "theme");
  });

  it("an unchanged reload tells nobody", async () => {
    const { host } = fakeHost({ theme: "dark", keys: { a: "Mod-b" } });
    const s = new SettingsStore(host);
    await s.load();
    const any = vi.fn();
    s.onChange("theme", any);
    s.onChange("keys", any);
    s.reload({ theme: "dark", keys: { a: "Mod-b" } });
    expect(any).not.toHaveBeenCalled();
  });

  it("knows when a save is pending", async () => {
    const { host } = fakeHost(null);
    const s = new SettingsStore(host);
    await s.load();
    expect(s.savePending).toBe(false);
    s.set("zoom", 120);
    expect(s.savePending).toBe(true);
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS + 10);
    expect(s.savePending).toBe(false);
  });
});
