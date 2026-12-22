// The rules of the Files tree (FR-FILE-08, S20), as pure functions: which folder is the root, the sort order, and paths.

import { fileName, normalizePath, samePath } from "../core/paths";
import type { DirEntry } from "../host/host";

/** The folder a file is in; the root of a drive or file system keeps its separator. "" for a bare name (the dev host). */
export function dirName(path: string): string {
  const i = Math.max(path.lastIndexOf("\\"), path.lastIndexOf("/"));
  if (i < 0) return "";
  const isRoot = i === 0 || (i === 2 && path[1] === ":");
  return path.slice(0, isRoot ? i + 1 : i);
}

export function joinPath(dir: string, name: string): string {
  if (!dir || /[\\/]$/.test(dir)) return dir + name;
  return `${dir}${dir.includes("\\") ? "\\" : "/"}${name}`;
}

/** What the panel calls a folder: its name, or the whole path for a drive or file system root. */
export function folderLabel(path: string): string {
  return fileName(path) || path || "/";
}

/** The path of `path` below `dir` ("" if it is `dir` itself), or null if it is not inside. */
function relativeTo(dir: string, path: string): string | null {
  const d = normalizePath(dir);
  const p = normalizePath(path);
  if (p === d) return "";
  const prefix = d === "" || d.endsWith("\\") ? d : `${d}\\`;
  return p.startsWith(prefix) ? p.slice(prefix.length) : null;
}

export function isInside(dir: string, path: string): boolean {
  return !!relativeTo(dir, path);
}

/** Whether the tree of `dir` can show `path`: it is inside, and no hidden (dot) folder is on the way. */
export function treeCanShow(dir: string, path: string): boolean {
  const rel = relativeTo(dir, path);
  return !!rel && !rel.split("\\").slice(0, -1).some((s) => s.startsWith("."));
}

export interface RootInput {
  /** The folder the user opened, if any. */
  folder: string | null;
  /** The folder of a file that was the root while the user opened a file from the tree: it stays for the files inside it. */
  browsed: string | null;
  /** The root shown now. */
  root: string | null;
  /** The file of the active tab; null for an untitled document or no tab. */
  path: string | null;
}

/** The root of the tree for the active file: the opened folder while the file is inside it, else the folder it is in. */
export function chooseRoot({ folder, browsed, root, path }: RootInput): string | null {
  if (path === null) return root ?? folder;
  if (folder !== null && treeCanShow(folder, path)) return folder;
  if (browsed !== null && treeCanShow(browsed, path)) return browsed;
  return dirName(path);
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** Folders first, then by name as a person would sort them (case ignored, "2" before "10"). */
export function sortEntries(entries: readonly DirEntry[]): DirEntry[] {
  return [...entries].sort((a, b) => Number(b.dir) - Number(a.dir) || collator.compare(a.name, b.name) || (a.name < b.name ? -1 : 1));
}

/** The entry of `dir` that is `path`, or the folder on the way to it. An exact spelling wins over one that differs in case. */
export function entryTowards(dir: string, entries: readonly DirEntry[], path: string): DirEntry | undefined {
  const on = entries.filter((e) => {
    const p = joinPath(dir, e.name);
    return e.dir ? isInside(p, path) : samePath(p, path);
  });
  return on.find((e) => path.startsWith(joinPath(dir, e.name))) ?? on[0];
}
