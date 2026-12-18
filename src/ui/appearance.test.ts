import { describe, expect, it } from "vitest";
import { fontStack, mountAppearance, parseBase, userFont } from "./appearance";
import { stepZoom, zoomKeyAction, ZOOM_STEPS } from "./zoom";

describe("parseBase (custom style base comment)", () => {
  it("reads the first-line comment", () => {
    expect(parseBase("/* base: document */\nh1 { color: red }")).toBe("document");
    expect(parseBase("/*base:compact*/")).toBe("compact");
    expect(parseBase("﻿  /* BASE : GitHub */ x")).toBe("github");
  });
  it("defaults to github when missing, unknown or not first", () => {
    expect(parseBase("h1 { }")).toBe("github");
    expect(parseBase("/* base: fancy */")).toBe("github");
    expect(parseBase("h1 { }\n/* base: document */")).toBe("github");
    expect(parseBase("")).toBe("github");
  });
});

describe("fontStack", () => {
  it("appends the fallback", () => {
    expect(fontStack("Cascadia Mono, Consolas", "monospace")).toBe("Cascadia Mono, Consolas, monospace");
    expect(fontStack("  ", "monospace")).toBe("monospace");
  });
});

const key = (o: Partial<KeyboardEvent>) => ({ key: "", code: "", ctrlKey: true, altKey: false, metaKey: false, shiftKey: false, ...o });

describe("zoomKeyAction (typed character, any layout)", () => {
  it("plus: typed +, also with Shift (Hungarian Shift+3), US Ctrl+=, numpad", () => {
    expect(zoomKeyAction(key({ key: "+", code: "Digit3", shiftKey: true }))).toBe("in");
    expect(zoomKeyAction(key({ key: "+", code: "Equal", shiftKey: true }))).toBe("in");
    expect(zoomKeyAction(key({ key: "=", code: "Equal" }))).toBe("in");
    expect(zoomKeyAction(key({ key: "+", code: "NumpadAdd" }))).toBe("in");
  });
  it("minus and zero, also on the numpad and where the key sits elsewhere", () => {
    expect(zoomKeyAction(key({ key: "-", code: "Slash" }))).toBe("out"); // Hungarian layout
    expect(zoomKeyAction(key({ key: "-", code: "NumpadSubtract" }))).toBe("out");
    expect(zoomKeyAction(key({ key: "0", code: "Backquote" }))).toBe("reset"); // Hungarian layout
    expect(zoomKeyAction(key({ key: "0", code: "Numpad0" }))).toBe("reset");
    expect(zoomKeyAction(key({ key: "Insert", code: "Numpad0" }))).toBe("reset"); // NumLock off
  });
  it("needs Ctrl, refuses Ctrl+Alt (AltGr) and Ctrl+Shift+0 (paragraph)", () => {
    expect(zoomKeyAction(key({ key: "+", ctrlKey: false }))).toBeNull();
    expect(zoomKeyAction(key({ key: "+", altKey: true }))).toBeNull();
    expect(zoomKeyAction(key({ key: ")", code: "Digit0", shiftKey: true }))).toBeNull();
    expect(zoomKeyAction(key({ key: "a" }))).toBeNull();
  });
});

describe("stepZoom", () => {
  it("steps through 50 to 300 and stops at the ends", () => {
    expect(ZOOM_STEPS[0]).toBe(50);
    expect(ZOOM_STEPS[ZOOM_STEPS.length - 1]).toBe(300);
    expect(stepZoom(100, 1)).toBe(110);
    expect(stepZoom(100, -1)).toBe(90);
    expect(stepZoom(300, 1)).toBe(300);
    expect(stepZoom(50, -1)).toBe(50);
    expect(stepZoom(105, 1)).toBe(110);
  });
});

describe("settings win over styles (user overrides)", () => {
  it("userFont: empty or the default means the style font, anything else is the user font", () => {
    expect(userFont("", "Segoe UI")).toBe("");
    expect(userFont("  ", "Segoe UI")).toBe("");
    expect(userFont("Segoe UI", "Segoe UI")).toBe("");
    expect(userFont("Georgia", "Segoe UI")).toBe("Georgia");
  });

  it("userFont strips characters that could leave the declaration", () => {
    expect(userFont("Georgia; } body { color: red", "x")).toBe("Georgia  body  color: red");
    expect(userFont("a!important", "x")).toBe("aimportant");
  });

  const make = (values: Record<string, unknown>) => {
    const root = document.createElement("html");
    const store = { get: (k: string) => values[k], onChange: () => () => {} };
    document.getElementById("user-overrides")?.remove();
    mountAppearance(store as never, { stylesList: async () => [], styleRead: async () => null, stylesDir: async () => "", watchFile: async () => {}, unwatchFile: async () => {}, onFileEvent: () => {} }, root);
    return document.getElementById("user-overrides")!.textContent!;
  };
  const base = { "font.body": "Segoe UI", "font.mono": "Cascadia Mono, Consolas", "font.size": 16, "content.width": 800, "content.widthMode": "fixed", zoom: 100, style: "github" };

  it("writes nothing while every setting is at its default", () => {
    expect(make(base)).toBe("");
  });

  it("repeats a chosen font, size, width and zoom as important rules", () => {
    const css = make({ ...base, "font.body": "Georgia", "font.mono": "Consolas", "font.size": 20, "content.width": 600, zoom: 150 });
    expect(css).toMatch(/--font-body: Georgia, sans-serif !important/);
    expect(css).toMatch(/--font-mono: Consolas, monospace !important/);
    expect(css).toMatch(/font-size: calc\(20px \* 1.5 \* 1\) !important/);
    expect(css).toMatch(/max-width: calc\(600px \* 1.5\) !important/);
  });

  it("full width wins over the style", () => {
    expect(make({ ...base, "content.widthMode": "full" })).toMatch(/max-width: none !important/);
  });
});
