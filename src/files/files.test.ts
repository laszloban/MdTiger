// The side panel and the Files tab in a DOM: tabs, rows, mouse and keyboard. The rules and the model have their own tests.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { SettingsStore } from "../core/settings";
import type { DirEntry } from "../host/host";
import { buildLayout } from "../ui/layout";
import { mountSidePanel, type SidePanel } from "../ui/sidePanel";
import { mountFiles, type FilesHandle } from "./files";

const DISK: Record<string, DirEntry[]> = {
  "/docs": [{ name: "a.md", dir: false }, { name: "guide", dir: true }],
  "/docs/guide": [{ name: "intro.md", dir: false }],
};
const settle = () => new Promise((r) => setTimeout(r, 0));

let settings: SettingsStore;
let side: SidePanel;
let files: FilesHandle;
let active: { path: string } | undefined;
let wsChanged: () => void;
let folder: string | null;
const open = vi.fn(async (path: string) => {
  active = { path };
  wsChanged();
});
const focusDoc = vi.fn();

const rowEl = (name: string) => [...document.querySelectorAll<HTMLElement>("#files-tree .ol-row")].find((r) => r.querySelector(".ol-label")!.textContent === name)!;
const names = () => [...document.querySelectorAll("#files-tree .ol-label")].map((l) => l.textContent);
const key = (k: string) => document.getElementById("files-tree")!.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
const focused = () => document.querySelector("#files-tree .focused .ol-label")?.textContent;

beforeEach(async () => {
  document.body.replaceChildren();
  open.mockClear();
  focusDoc.mockClear();
  active = undefined;
  folder = null;
  settings = new SettingsStore({ settingsRead: async () => null, settingsWrite: async () => {} });
  const layout = buildLayout(document.body, settings);
  side = mountSidePanel(layout, settings);
  files = mountFiles({
    pane: side.panes.files,
    host: { listDir: async (p) => DISK[p] ?? Promise.reject(new Error("gone")), watchDirs: async () => {}, onDirEvent() {} },
    ws: {
      get active() {
        return active as never;
      },
      onChange: (cb: () => void) => void (wsChanged = cb),
    },
    settings,
    state: {
      get folder() {
        return folder;
      },
      setFolder: (f) => void (folder = f),
    },
    open,
    focusDoc,
    pickFolder: vi.fn(),
  });
  Object.defineProperty(document.getElementById("files-tree"), "clientHeight", { value: 400, configurable: true });
});

describe("side panel", () => {
  const shown = () => ({ panel: !document.getElementById("outline")!.hidden, outline: !side.panes.outline.hidden, files: !side.panes.files.hidden });

  it("switches tabs and remembers the choice in the settings", () => {
    expect(shown()).toEqual({ panel: true, outline: true, files: false });
    document.getElementById("panel-tab-files")!.click();
    expect(shown()).toEqual({ panel: true, outline: false, files: true });
    expect(settings.get("panel.tab")).toBe("files");
    expect(document.getElementById("panel-tab-files")!.getAttribute("aria-selected")).toBe("true");
  });

  it("a tab's shortcut shows it, and hides the panel when it is shown already", () => {
    side.toggleTab("files");
    expect(shown()).toMatchObject({ panel: true, files: true });
    side.toggleTab("outline");
    expect(shown()).toMatchObject({ panel: true, outline: true });
    side.toggleTab("outline");
    expect(shown().panel).toBe(false);
    side.toggleTab("files");
    expect(shown()).toMatchObject({ panel: true, files: true });
  });

  it("the toolbar button hides and shows the panel with the same tab", () => {
    side.show("files");
    document.getElementById("outline-toggle")!.click();
    expect(shown().panel).toBe(false);
    document.getElementById("outline-toggle")!.click();
    expect(shown()).toMatchObject({ panel: true, files: true });
  });
});

describe("Files tab", () => {
  it("offers to open a folder while there is none", () => {
    side.show("files");
    expect(document.getElementById("files-empty")!.hidden).toBe(false);
    expect(document.getElementById("files-empty")!.textContent).toContain("No folder open");
  });

  it("shows an opened folder and remembers it", async () => {
    side.show("files");
    files.openFolder("/docs");
    await settle();
    expect(folder).toBe("/docs");
    expect(document.getElementById("files-root")!.textContent).toBe("docs");
    expect(names()).toEqual(["guide", "a.md"]);
  });

  it("a click expands a folder, and opens a file and marks it", async () => {
    side.show("files");
    files.openFolder("/docs");
    await settle();
    rowEl("guide").click();
    await settle();
    expect(names()).toEqual(["guide", "intro.md", "a.md"]);
    rowEl("intro.md").click();
    await settle();
    expect(open).toHaveBeenCalledWith("/docs/guide/intro.md");
    expect(focusDoc).toHaveBeenCalled();
    expect(rowEl("intro.md").classList.contains("current")).toBe(true);
    expect(files.root()).toBe("/docs");
  });

  it("works with the keyboard as the outline does", async () => {
    side.show("files");
    files.openFolder("/docs");
    await settle();
    document.getElementById("files-tree")!.focus();
    expect(focused()).toBe("guide");
    key("ArrowRight"); // expands
    await settle();
    expect(names()).toContain("intro.md");
    key("ArrowRight"); // goes into it
    expect(focused()).toBe("intro.md");
    key("Enter");
    await settle();
    expect(open).toHaveBeenCalledWith("/docs/guide/intro.md");
    expect(focusDoc).not.toHaveBeenCalled();
    expect(document.activeElement?.id).toBe("files-tree");
    key("ArrowLeft"); // to the folder
    expect(focused()).toBe("guide");
    key("ArrowLeft"); // collapses it
    expect(names()).toEqual(["guide", "a.md"]);
    key("End");
    expect(focused()).toBe("a.md");
    key("Home");
    expect(focused()).toBe("guide");
  });

  it("says so when the folder cannot be read", async () => {
    side.show("files");
    files.openFolder("/gone");
    await settle();
    expect(document.getElementById("files-empty")!.textContent).toContain("Cannot read this folder");
  });
});
