import { describe, expect, it, vi } from "vitest";
import { DEFAULTS, type ThemeSetting } from "../core/settings";
import { forceLightTheme } from "./printing";
import { mountTheme, resolveTheme } from "./theme";

describe("resolveTheme", () => {
  it("an explicit choice wins over the OS", () => {
    for (const os of [true, false]) {
      expect(resolveTheme("light", os)).toBe("light");
      expect(resolveTheme("dark", os)).toBe("dark");
    }
  });
  it("follow system takes the OS preference", () => {
    expect(resolveTheme("system", true)).toBe("dark");
    expect(resolveTheme("system", false)).toBe("light");
  });
  it("the default setting is system", () => {
    expect(DEFAULTS.theme).toBe("system");
  });
});

function fakes(initial: ThemeSetting, osDark: boolean) {
  let value = initial;
  const handlers: (() => void)[] = [];
  const settings = {
    get: ((k: string) => (k === "theme" ? value : undefined)) as never,
    onChange: ((_k: string, h: () => void) => void handlers.push(h)) as never,
  };
  const mq = new EventTarget() as unknown as MediaQueryList;
  (mq as { matches: boolean }).matches = osDark;
  const host = { setWindowTheme: vi.fn() };
  const root = document.createElement("html");
  return {
    settings,
    host,
    root,
    mq,
    choose(v: ThemeSetting) {
      value = v;
      handlers.forEach((h) => h());
    },
    os(dark: boolean) {
      (mq as { matches: boolean }).matches = dark;
      mq.dispatchEvent(new Event("change"));
    },
  };
}

describe("mountTheme", () => {
  it("sets data-theme at once and tells the window (null for system)", () => {
    const f = fakes("system", true);
    mountTheme(f.settings, f.host, f.root, f.mq);
    expect(f.root.dataset.theme).toBe("dark");
    expect(f.host.setWindowTheme).toHaveBeenLastCalledWith(null);
  });

  it("follows the OS live while the setting is system, and not otherwise", () => {
    const f = fakes("system", false);
    const t = mountTheme(f.settings, f.host, f.root, f.mq);
    const seen: string[] = [];
    t.onApplied((x) => seen.push(x));
    f.os(true);
    expect(f.root.dataset.theme).toBe("dark");
    f.os(false);
    expect(f.root.dataset.theme).toBe("light");
    expect(seen).toEqual(["dark", "light"]);
    f.choose("light");
    f.os(true);
    expect(f.root.dataset.theme).toBe("light");
    expect(seen).toEqual(["dark", "light"]); // no change, no callback
  });

  it("an explicit choice is passed to the window and applied", () => {
    const f = fakes("system", true);
    const t = mountTheme(f.settings, f.host, f.root, f.mq);
    f.choose("light");
    expect(f.root.dataset.theme).toBe("light");
    expect(f.host.setWindowTheme).toHaveBeenLastCalledWith("light");
    expect(t.effective()).toBe("light");
    f.choose("dark");
    expect(f.host.setWindowTheme).toHaveBeenLastCalledWith("dark");
  });
});

describe("theme while printing (#13)", () => {
  it("does not follow the OS while a printout is made, and catches up when it ends", () => {
    const f = fakes("system", true);
    const t = mountTheme(f.settings, f.host, f.root, f.mq);
    const seen: string[] = [];
    t.onApplied((x) => seen.push(x));
    const restore = forceLightTheme(f.root);
    f.os(false); // the print engine reports a light scheme
    expect(seen).toEqual([]);
    expect(t.effective()).toBe("dark");
    restore();
    expect(f.root.dataset.theme).toBe("light"); // the OS really is light now
    expect(seen).toEqual(["light"]);
    expect("printing" in f.root.dataset).toBe(false);
  });
  it("re-renders nothing when the scheme is back to dark when printing ends", () => {
    const f = fakes("system", true);
    const t = mountTheme(f.settings, f.host, f.root, f.mq);
    const seen: string[] = [];
    t.onApplied((x) => seen.push(x));
    const restore = forceLightTheme(f.root);
    f.os(false);
    f.os(true);
    restore();
    expect(seen).toEqual([]);
    expect(f.root.dataset.theme).toBe("dark");
  });
});
