import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DirEntry } from "../host/host";
import { FilesModel, type FilesChange } from "./model";

/** A disk of folders: path -> names (a trailing slash marks a folder). */
let disk: Record<string, string[]>;
let watched: string[];
let reads: string[];
let changes: FilesChange[];

const host = {
  async listDir(path: string): Promise<DirEntry[]> {
    reads.push(path);
    const names = disk[path];
    if (!names) throw new Error("No such folder");
    return names.map((n) => ({ name: n.replace("/", ""), dir: n.endsWith("/") }));
  },
  async watchDirs(paths: string[]) {
    watched = paths;
  },
};

const settle = () => new Promise((r) => setTimeout(r, 0));
const make = (folder: string | null = null) => new FilesModel(host, folder, (c) => changes.push(c));
/** The rows as indented text; "*" marks the active file. */
const text = (m: FilesModel) => m.rows().map((r) => `${"  ".repeat(r.depth)}${r.name}${r.dir ? "/" : ""}${r.current ? " *" : ""}`);

beforeEach(() => {
  disk = {
    "/docs": ["b.md", "guide/", "a.md", "old/"],
    "/docs/guide": ["intro.md", "deep/"],
    "/docs/guide/deep": ["note.md"],
    "/docs/old": [],
    "/other": ["x.md", "sub/"],
    "/other/sub": ["y.md"],
  };
  watched = [];
  reads = [];
  changes = [];
});

describe("FilesModel", () => {
  it("shows the folder of the active file with the file marked, and reads only that folder", async () => {
    const m = make();
    m.setActive("/docs/a.md");
    m.setShown(true);
    await settle();
    expect(text(m)).toEqual(["guide/", "old/", "a.md *", "b.md"]);
    expect(new Set(reads)).toEqual(new Set(["/docs"]));
    expect(watched).toEqual(["/docs"]);
    expect(changes).toContain("revealed");
  });

  it("reads and watches nothing while it is hidden", async () => {
    const m = make("/docs");
    m.setActive("/docs/a.md");
    await settle();
    expect(reads).toEqual([]);
    m.setShown(true);
    await settle();
    expect(watched).toEqual(["/docs"]);
    m.setShown(false);
    await settle();
    expect(watched).toEqual([]);
  });

  it("reads a folder when it is expanded, and stops watching it when it is collapsed", async () => {
    const m = make("/docs");
    m.setActive(null, true);
    m.setShown(true);
    await settle();
    m.toggle("/docs/guide");
    await settle();
    expect(text(m)).toEqual(["guide/", "  deep/", "  intro.md", "old/", "a.md", "b.md"]);
    expect(watched).toEqual(["/docs", "/docs/guide"]);
    m.toggle("/docs/guide");
    await settle();
    expect(text(m)).toEqual(["guide/", "old/", "a.md", "b.md"]);
    expect(watched).toEqual(["/docs"]);
  });

  it("expands the way to a file deep in the opened folder", async () => {
    const m = make("/docs");
    m.setShown(true);
    m.setActive("/docs/guide/deep/note.md");
    await settle();
    expect(m.root).toBe("/docs");
    expect(text(m)).toEqual(["guide/", "  deep/", "    note.md *", "  intro.md", "old/", "a.md", "b.md"]);
  });

  it("follows a file outside the opened folder and comes back to it", async () => {
    const m = make();
    m.setShown(true);
    m.openFolder("/docs");
    m.setActive("/other/x.md");
    await settle();
    expect(text(m)).toEqual(["sub/", "x.md *"]);
    m.setActive("/docs/guide/intro.md");
    await settle();
    expect(m.root).toBe("/docs");
  });

  it("keeps the root when a file in a subfolder is opened from the tree, but not when it is opened in another way", async () => {
    const m = make();
    m.setShown(true);
    m.setActive("/other/x.md");
    m.keepRoot();
    m.setActive("/other/sub/y.md");
    expect(m.root).toBe("/other");

    const n = make();
    n.setActive("/other/x.md");
    n.setActive("/other/sub/y.md");
    expect(n.root).toBe("/other/sub");
  });

  it("an opened folder is shown although the active file is outside; opening that file again shows its folder", async () => {
    const m = make();
    m.setShown(true);
    m.setActive("/other/x.md");
    m.openFolder("/docs");
    m.setActive("/other/x.md"); // some other change of the tab
    expect(m.root).toBe("/docs");
    m.setActive("/other/x.md", true); // opened by the user
    expect(m.root).toBe("/other");
  });

  it("closing the folder goes back to the folder of the active file, or to nothing", async () => {
    const m = make("/docs");
    m.setActive("/docs/guide/intro.md");
    m.closeFolder();
    expect(m.root).toBe("/docs/guide");
    const n = make("/docs");
    n.setActive(null, true);
    n.closeFolder();
    expect(n.root).toBeNull();
    expect(n.rows()).toEqual([]);
  });

  it("follows changes on disk and keeps what is expanded", async () => {
    const m = make("/docs");
    m.setActive(null, true);
    m.setShown(true);
    await settle();
    m.toggle("/docs/guide");
    await settle();
    disk["/docs/guide"].push("new.md");
    m.folderChanged("/docs/guide");
    await settle();
    expect(text(m)).toContain("  new.md");
    disk["/docs"] = ["a.md"];
    m.folderChanged("/docs");
    await settle();
    expect(text(m)).toEqual(["a.md"]);
    expect(watched).toEqual(["/docs"]);
  });

  it("does not redraw when a change leaves the listing as it was, and ignores folders it does not show", async () => {
    const m = make("/docs");
    m.setActive(null, true);
    m.setShown(true);
    await settle();
    changes = [];
    reads = [];
    m.folderChanged("/docs");
    m.folderChanged("/elsewhere");
    await settle();
    expect(reads).toEqual(["/docs"]);
    expect(changes).toEqual([]);
  });

  it("reads a folder once more when it changes while it is being read", async () => {
    const m = make("/docs");
    m.setActive(null, true);
    m.setShown(true);
    await settle();
    const real = host.listDir;
    let release = () => {};
    const spy = vi.spyOn(host, "listDir").mockImplementationOnce(async (p) => {
      const old = await real(p);
      await new Promise<void>((r) => (release = r));
      return old;
    });
    m.folderChanged("/docs");
    await settle();
    disk["/docs"].push("late.md");
    m.folderChanged("/docs");
    release();
    await settle();
    expect(text(m)).toContain("late.md");
    spy.mockRestore();
  });

  it("finds a file that is newer than the listing (Save as)", async () => {
    const m = make("/docs");
    m.setActive(null, true);
    m.setShown(true);
    await settle();
    disk["/docs"].push("saved.md");
    m.setActive("/docs/saved.md");
    await settle();
    expect(text(m)).toContain("saved.md *");
  });

  it("reports a folder that cannot be read, and recovers", async () => {
    const m = make("/gone");
    m.setActive(null, true);
    m.setShown(true);
    await settle();
    expect(m.rootListing?.error).toBe("No such folder");
    disk["/gone"] = ["back.md"];
    m.refresh();
    await settle();
    expect(m.rootListing?.error).toBeUndefined();
    expect(text(m)).toEqual(["back.md"]);
  });
});
