// Mermaid extras (S14): colours from the tokens, the export file, the zoom view.
// @vitest-environment jsdom

import { describe, expect, it } from "vitest";
import { createDiagramViewer, fitZoom, MAX_ZOOM, MIN_ZOOM, zoomAt } from "../ui/diagramViewer";
import { exportName, pngScale, standaloneSvg } from "./diagramExport";
import { DIAGRAM_TOKENS, mermaidConfig, mermaidThemeVariables, readTokens } from "./diagramTheme";

describe("diagram theme", () => {
  const tokens: Record<string, string> = { bg: "#ffffff", "diagram-fill": "#fbe4d2", accent: "#bb4f15", fg: "#1f2328", "fg-muted": "#596270", border: "#d0d4d9", "bg-chrome": "#f3f3f4", "font-body": '"Segoe UI", sans-serif' };

  it("maps the tokens to Mermaid's base theme variables", () => {
    const v = mermaidThemeVariables((n) => tokens[n] ?? "", false);
    expect(v).toMatchObject({ darkMode: false, background: "#ffffff", primaryColor: "#fbe4d2", primaryBorderColor: "#bb4f15", primaryTextColor: "#1f2328", lineColor: "#596270", noteBkgColor: "#f3f3f4", fontFamily: '"Segoe UI", sans-serif' });
    expect(mermaidThemeVariables(() => "", true)).toEqual({ darkMode: true });
  });

  it("builds a base-theme config whose key changes with the colours and the label kind", () => {
    const a = mermaidConfig("light", true, tokens);
    expect(a.theme).toBe("base");
    expect(a.securityLevel).toBe("strict");
    const b = mermaidConfig("light", true, { ...tokens, accent: "#000000" });
    const c = mermaidConfig("light", false, tokens);
    const d = mermaidConfig("dark", true, tokens);
    const keys = new Set([a, b, c, d].map((x) => JSON.stringify(x)));
    expect(keys.size).toBe(4);
  });

  it("reads another theme's tokens and puts the theme back", () => {
    const style = document.createElement("style");
    style.textContent = `:root[data-theme="light"] { --bg: #fff; } :root[data-theme="dark"] { --bg: #111; }`;
    document.head.append(style);
    const root = document.documentElement;
    root.dataset.theme = "dark";
    expect(readTokens("light", ["bg"]).bg).toBe("#fff");
    expect(root.dataset.theme).toBe("dark");
    expect(readTokens("dark", ["bg"]).bg).toBe("#111");
    delete root.dataset.theme;
    readTokens("dark", ["bg"]);
    expect(root.dataset.theme).toBeUndefined();
    style.remove();
    expect(DIAGRAM_TOKENS).toContain("diagram-fill");
  });
});

describe("diagram export", () => {
  const MERMAID_LIKE = `<svg id="mmd-1" width="100%" xmlns="http://www.w3.org/2000/svg" style="max-width: 210.5px;" viewBox="-8 -8 210.5 70"><style>#mmd-1 .node rect{fill:red;}</style><g><text>A&nbsp;B &amp; C</text></g></svg>`;

  it("makes a standalone SVG: size, namespaces, background after the style", () => {
    const out = standaloneSvg(MERMAID_LIKE, "#1b1d21");
    expect(out.width).toBe(211);
    expect(out.height).toBe(70);
    expect(out.xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<svg')).toBe(true);
    const doc = new DOMParser().parseFromString(out.xml, "image/svg+xml");
    expect(doc.querySelector("parsererror")).toBeNull();
    const svg = doc.documentElement;
    expect(svg.getAttribute("width")).toBe("211");
    expect(svg.getAttribute("height")).toBe("70");
    expect(svg.getAttribute("style")).toBeNull();
    expect(svg.children[0].tagName).toBe("style");
    const rect = svg.children[1];
    expect(rect.tagName).toBe("rect");
    expect([rect.getAttribute("x"), rect.getAttribute("y"), rect.getAttribute("fill")]).toEqual(["-8", "-8", "#1b1d21"]);
    expect(svg.textContent).toContain("A\u00a0B & C");
  });

  it("takes the size from width and height when there is no viewBox", () => {
    const out = standaloneSvg(`<svg width="120" height="40"><g/></svg>`, "");
    expect([out.width, out.height]).toEqual([120, 40]);
    expect(out.xml).toContain('viewBox="0 0 120 40"');
    expect(out.xml).not.toContain("<rect");
  });

  it("refuses text without an SVG", () => {
    expect(() => standaloneSvg("<p>no</p>", "#fff")).toThrow();
  });

  it("scales PNGs 2x, less for huge diagrams", () => {
    expect(pngScale(800, 600)).toBe(2);
    expect(pngScale(8000, 200)).toBeCloseTo(8192 / 8000);
    expect(pngScale(4000, 4000) * 4000).toBeLessThanOrEqual(4000);
    expect(pngScale(4000, 4000) ** 2 * 16_000_000).toBeLessThanOrEqual(16_000_000 + 1);
  });

  it("names files after the document and the diagram's position", () => {
    expect(exportName({ path: "C:\\notes\\plan.md", title: "plan.md" }, 2, "png")).toBe("plan-diagram-2.png");
    expect(exportName({ path: "/home/u/Notes.MARKDOWN", title: "x" }, 1, "svg")).toBe("Notes-diagram-1.svg");
    expect(exportName({ path: null, title: "Untitled 3" }, 1, "svg")).toBe("Untitled 3-diagram-1.svg");
  });
});

describe("zoom view", () => {
  it("zooms around a point and clamps", () => {
    const v = zoomAt({ scale: 1, x: 0, y: 0 }, 2, 100, 50);
    expect(v).toEqual({ scale: 2, x: -100, y: -50 });
    expect(zoomAt({ scale: 1, x: 0, y: 0 }, 1000, 0, 0).scale).toBe(MAX_ZOOM);
    expect(zoomAt({ scale: 1, x: 0, y: 0 }, 0.0001, 0, 0).scale).toBe(MIN_ZOOM);
  });

  it("fits and centres, never enlarging more than 4x", () => {
    expect(fitZoom(1000, 500, 548, 548)).toEqual({ scale: 0.5, x: 24, y: 149 });
    expect(fitZoom(10, 10, 1000, 1000).scale).toBe(4);
  });

  it("opens a copy with its own ids, zooms with keys and closes with Esc", () => {
    const block = document.createElement("div");
    block.className = "mermaid-block";
    block.dataset.state = "done";
    block.innerHTML = `<div class="mermaid-svg"><svg id="mmd-7" viewBox="0 0 200 100"><style>#mmd-7 rect{}</style><rect/></svg></div>`;
    document.body.append(block);
    const exported: string[] = [];
    const v = createDiagramViewer((_b, ext) => exported.push(ext));
    v.open(block);
    const root = document.getElementById("diagram-viewer")!;
    expect(root).not.toBeNull();
    const copy = root.querySelector(".dv-canvas svg")!;
    expect(copy.id).toBe("mmd-7-zoom");
    expect(copy.querySelector("style")?.textContent).toContain("#mmd-7-zoom");
    expect(copy.getAttribute("width")).toBe("200");
    const before = v.state()!.scale;
    root.querySelector(".dv-panel")!.dispatchEvent(new KeyboardEvent("keydown", { code: "Equal", bubbles: true }));
    expect(v.state()!.scale).toBeCloseTo(Math.min(MAX_ZOOM, before * 1.25));
    (root.querySelector("#dv-export-png") as HTMLButtonElement).click();
    expect(exported).toEqual(["png"]);
    root.querySelector(".dv-panel")!.dispatchEvent(new KeyboardEvent("keydown", { code: "Escape", bubbles: true }));
    expect(document.getElementById("diagram-viewer")).toBeNull();
    expect(v.isOpen()).toBe(false);
    block.remove();
  });
});
