import { describe, expect, it } from "vitest";
import { dirName, forceLightTheme } from "./printing";
import { exportNameFor, pdfNameFor } from "./exportFile";
import { DEFAULTS, SettingsStore } from "../core/settings";

describe("pdf names and folders", () => {
  it("suggests the document name with .pdf", () => {
    expect(pdfNameFor({ path: "C:\\docs\\Notes.md", title: "Notes.md" })).toBe("Notes.pdf");
    expect(pdfNameFor({ path: "/a/b/readme.markdown", title: "readme.markdown" })).toBe("readme.pdf");
    expect(pdfNameFor({ path: null, title: "Untitled 2" })).toBe("Untitled 2.pdf");
    expect(exportNameFor({ path: "C:\\docs\\Notes.md", title: "Notes.md" }, "html")).toBe("Notes.html");
  });

  it("finds the folder of a path", () => {
    expect(dirName("C:\\docs\\Notes.md")).toBe("C:\\docs");
    expect(dirName("/a/b/c.md")).toBe("/a/b");
    expect(dirName("c.md")).toBe("");
  });
});

describe("pdf settings", () => {
  it("default to A4, 15 mm, portrait and refuse bad values", async () => {
    expect([DEFAULTS["pdf.pageSize"], DEFAULTS["pdf.margins"], DEFAULTS["pdf.orientation"]]).toEqual(["A4", 15, "portrait"]);
    const s = new SettingsStore({ settingsRead: async () => ({ "pdf.pageSize": "A3", "pdf.margins": 99, "pdf.orientation": "landscape" }), settingsWrite: async () => {} });
    await s.load();
    expect(s.get("pdf.pageSize")).toBe("A4");
    expect(s.get("pdf.margins")).toBe(15);
    expect(s.get("pdf.orientation")).toBe("landscape");
    s.set("pdf.pageSize", "Letter");
    expect(s.get("pdf.pageSize")).toBe("Letter");
  });
});

describe("forceLightTheme", () => {
  it("puts the light theme on the root and gives the old one back, once", () => {
    const root = document.createElement("html");
    root.dataset.theme = "dark";
    const restore = forceLightTheme(root);
    expect(root.dataset.theme).toBe("light");
    restore();
    expect(root.dataset.theme).toBe("dark");
    root.dataset.theme = "light";
    restore(); // a second call changes nothing, also not when the theme was changed meanwhile
    expect(root.dataset.theme).toBe("light");
  });
  it("puts it back when the theme code sets it again meanwhile", async () => {
    const root = document.createElement("html");
    root.dataset.theme = "dark";
    const restore = forceLightTheme(root);
    root.dataset.theme = "dark";
    await new Promise((r) => setTimeout(r, 0));
    expect(root.dataset.theme).toBe("light");
    restore();
    expect(root.dataset.theme).toBe("dark");
  });
  it("does nothing in the light theme", () => {
    const root = document.createElement("html");
    root.dataset.theme = "light";
    forceLightTheme(root)();
    expect(root.dataset.theme).toBe("light");
  });
});
