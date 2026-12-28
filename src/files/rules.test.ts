import { describe, expect, it } from "vitest";
import { chooseRoot, dirName, entryTowards, folderLabel, isInside, joinPath, sortEntries, treeCanShow } from "./rules";

describe("paths of the Files tree", () => {
  it("finds the folder of a file, and keeps the separator of a root", () => {
    expect(dirName("/docs/a.md")).toBe("/docs");
    expect(dirName("/a.md")).toBe("/");
    expect(dirName("C:\\docs\\a.md")).toBe("C:\\docs");
    expect(dirName("C:\\a.md")).toBe("C:\\");
    expect(dirName("\\\\srv\\share\\a.md")).toBe("\\\\srv\\share");
    expect(dirName("plain.md")).toBe("");
  });

  it("joins with the separator of the folder", () => {
    expect(joinPath("/docs", "a.md")).toBe("/docs/a.md");
    expect(joinPath("/", "a.md")).toBe("/a.md");
    expect(joinPath("C:\\docs", "a.md")).toBe("C:\\docs\\a.md");
    expect(joinPath("C:\\", "a.md")).toBe("C:\\a.md");
    expect(joinPath("", "a.md")).toBe("a.md");
  });

  it("labels a folder by its name, a root by its path", () => {
    expect(folderLabel("/home/me/docs")).toBe("docs");
    expect(folderLabel("C:\\")).toBe("C:\\");
    expect(folderLabel("/")).toBe("/");
  });

  it("knows what is inside a folder", () => {
    expect(isInside("/docs", "/docs/sub/a.md")).toBe(true);
    expect(isInside("/docs", "/docs2/a.md")).toBe(false);
    expect(isInside("/docs", "/docs")).toBe(false);
    expect(isInside("/", "/a.md")).toBe(true);
    expect(isInside("C:\\Docs", "c:/docs/a.md")).toBe(true);
    expect(isInside("", "sub/a.md")).toBe(true);
  });

  it("cannot show a file behind a hidden folder", () => {
    expect(treeCanShow("/docs", "/docs/sub/a.md")).toBe(true);
    expect(treeCanShow("/docs", "/docs/.notes/a.md")).toBe(false);
    expect(treeCanShow("/docs/.notes", "/docs/.notes/a.md")).toBe(true);
  });
});

describe("the root", () => {
  const none = { folder: null, browsed: null, root: null };

  it("is the folder of the active file when no folder was opened", () => {
    expect(chooseRoot({ ...none, path: "/docs/sub/a.md" })).toBe("/docs/sub");
    expect(chooseRoot({ ...none, root: "/docs", path: "/docs/sub/a.md" })).toBe("/docs/sub");
  });

  it("stays the opened folder for the files inside it, at any depth", () => {
    expect(chooseRoot({ ...none, folder: "/docs", root: "/docs", path: "/docs/x/y/a.md" })).toBe("/docs");
  });

  it("is the folder of a file outside the opened folder, and the opened folder comes back", () => {
    const outside = chooseRoot({ ...none, folder: "/docs", root: "/docs", path: "/other/b.md" });
    expect(outside).toBe("/other");
    expect(chooseRoot({ ...none, folder: "/docs", root: outside, path: "/docs/x/a.md" })).toBe("/docs");
  });

  it("stays the browsed folder for files opened from the tree", () => {
    expect(chooseRoot({ ...none, browsed: "/other", root: "/other", path: "/other/sub/b.md" })).toBe("/other");
  });

  it("shows a file in a hidden folder in that folder", () => {
    expect(chooseRoot({ ...none, folder: "/docs", root: "/docs", path: "/docs/.notes/a.md" })).toBe("/docs/.notes");
  });

  it("does not change for an untitled document or when the last tab closes", () => {
    expect(chooseRoot({ ...none, folder: "/docs", root: "/other", path: null })).toBe("/other");
    expect(chooseRoot({ ...none, folder: "/docs", path: null })).toBe("/docs");
    expect(chooseRoot({ ...none, path: null })).toBeNull();
  });
});

describe("entries", () => {
  const f = (name: string) => ({ name, dir: false });
  const d = (name: string) => ({ name, dir: true });

  it("sorts folders first, ignores case and compares numbers as numbers", () => {
    const sorted = sortEntries([f("b.md"), f("chapter 10.md"), f("Chapter 2.md"), d("zeta"), d("Alpha"), f("árvíz.md"), f("a.md")]);
    expect(sorted.map((e) => e.name)).toEqual(["Alpha", "zeta", "a.md", "árvíz.md", "b.md", "Chapter 2.md", "chapter 10.md"]);
  });

  it("finds the entry on the way to a file; the exact spelling wins", () => {
    const list = [d("Sub"), d("sub"), d("sub2"), f("a.md")];
    expect(entryTowards("/docs", list, "/docs/sub/x/b.md")).toEqual(d("sub"));
    expect(entryTowards("/docs", list, "/docs/SUB2/b.md")).toEqual(d("sub2"));
    expect(entryTowards("/docs", list, "/docs/A.md")).toEqual(f("a.md"));
    expect(entryTowards("/docs", list, "/docs/none.md")).toBeUndefined();
  });
});
