import { describe, expect, it } from "vitest";
import { fontStack, parseBase } from "./appearance";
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
