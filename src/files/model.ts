// The Files tree without its DOM (S20): the root, which folders are expanded, their listings, and keeping them current.
//
// Folders are read when they are first shown. "Live" folders are the ones on screen (the root and the expanded folders
// below it): exactly those are watched by the shell and read again when it reports a change. Nothing is read or watched
// while the tree is hidden.

import { log } from "../core/log";
import { samePath } from "../core/paths";
import type { DirEntry, Host } from "../host/host";
import { chooseRoot, dirName, entryTowards, joinPath, sortEntries } from "./rules";

export interface FileRow {
  path: string;
  name: string;
  dir: boolean;
  /** 0 for the entries of the root. */
  depth: number;
  expanded: boolean;
  /** The file of the active tab. */
  current: boolean;
  /** An expanded folder that could not be read. */
  error?: string;
}

interface Listing {
  entries: DirEntry[];
  error?: string;
}

export type FilesChange =
  /** The rows changed. */
  | "rows"
  /** The active file has just been made visible: bring its row into view. */
  | "revealed";

export class FilesModel {
  root: string | null = null;
  private browsed: string | null = null;
  private active: string | null = null;
  private shown = false;
  private readonly expanded = new Set<string>();
  private readonly listings = new Map<string, Listing>();
  private readonly loading = new Map<string, { again: boolean; done: Promise<void> }>();
  private live = new Set<string>();
  private watching: Promise<void> = Promise.resolve();
  private reveals = 0;

  constructor(
    private readonly host: Pick<Host, "listDir" | "watchDirs">,
    /** The folder the user opened (kept between runs by the caller). */
    private folder: string | null,
    private readonly changed: (what: FilesChange) => void,
  ) {}

  // ---- what is shown

  /** The listing of the root: undefined while it is being read for the first time. */
  get rootListing(): Readonly<Listing> | undefined {
    return this.root === null ? undefined : this.listings.get(this.root);
  }

  rows(): FileRow[] {
    const out: FileRow[] = [];
    const add = (dir: string, depth: number) => {
      for (const e of this.listings.get(dir)?.entries ?? []) {
        const path = joinPath(dir, e.name);
        const expanded = e.dir && this.expanded.has(path);
        const current = !e.dir && this.active !== null && samePath(path, this.active);
        out.push({ path, name: e.name, dir: e.dir, depth, expanded, current, error: expanded ? this.listings.get(path)?.error : undefined });
        if (expanded) add(path, depth + 1);
      }
    };
    if (this.root !== null) add(this.root, 0);
    return out;
  }

  // ---- the root

  /** The active tab has this file now. `opened`: the user has just opened it, so it is shown even if it was active before. */
  setActive(path: string | null, opened = false): void {
    if (path === this.active && !opened) return;
    this.active = path;
    this.setRoot(chooseRoot({ folder: this.folder, browsed: this.browsed, root: this.root, path }));
  }

  openFolder(path: string): void {
    this.folder = path;
    this.setRoot(path);
  }

  closeFolder(): void {
    this.folder = this.browsed = null;
    this.setRoot(this.active === null ? null : dirName(this.active));
  }

  /** A file is about to be opened from the tree: the tree must not jump into its folder. */
  keepRoot(): void {
    if (this.root !== this.folder) this.browsed = this.root;
  }

  private setRoot(root: string | null): void {
    this.root = root;
    this.sync();
    this.changed("rows");
    void this.reveal();
  }

  // ---- folding

  toggle(path: string, expand = !this.expanded.has(path)): void {
    if (expand) this.expanded.add(path);
    else this.expanded.delete(path);
    this.sync();
    this.changed("rows");
  }

  collapseAll(): void {
    this.expanded.clear();
    this.sync();
    this.changed("rows");
  }

  // ---- reading and watching

  /** The tree came into view (everything is read again) or went out of it. */
  setShown(shown: boolean): void {
    if (shown === this.shown) return;
    this.shown = shown;
    this.sync();
    if (shown) void this.reveal();
  }

  /** The shell reports that something in this folder changed. */
  folderChanged(path: string): void {
    if (!this.live.has(path)) return;
    void this.load(path);
    // A folder that was deleted and made again under its name looks unchanged from here: read the live ones in it too.
    for (const d of this.live) if (d !== path && dirName(d) === path) void this.load(d);
  }

  /** Reads everything on screen again (resume from sleep). */
  refresh(): void {
    for (const d of this.live) void this.load(d);
  }

  /** Settles which folders are live: starts watching and reading new ones, stops watching the rest. */
  private sync(): void {
    const want = new Set<string>();
    const add = (dir: string) => {
      want.add(dir);
      for (const e of this.listings.get(dir)?.entries ?? []) {
        const p = joinPath(dir, e.name);
        if (e.dir && this.expanded.has(p)) add(p);
      }
    };
    if (this.shown && this.root !== null) add(this.root);
    const added = [...want].filter((d) => !this.live.has(d));
    if (!added.length && want.size === this.live.size) return;
    this.live = want;
    // Watched first, read afterwards: a change in between is not missed.
    this.watching = this.watching.then(() => this.host.watchDirs([...want])).catch((e) => log.warn(`files: cannot watch: ${e}`));
    void this.watching.then(() => {
      for (const d of added) if (this.live.has(d)) void this.load(d);
    });
  }

  /** Reads a folder; a call while it is being read makes it read once more afterwards. */
  private load(dir: string): Promise<void> {
    const running = this.loading.get(dir);
    if (running) {
      running.again = true;
      return running.done;
    }
    const job = { again: false, done: Promise.resolve() };
    this.loading.set(dir, job);
    job.done = (async () => {
      let next: Listing;
      do {
        job.again = false;
        try {
          next = { entries: sortEntries(await this.host.listDir(dir)) };
        } catch (e) {
          next = { entries: [], error: e instanceof Error ? e.message : String(e) };
          log.warn(`files: cannot read ${dir}: ${next.error}`);
        }
      } while (job.again);
      this.loading.delete(dir);
      const same = JSON.stringify(next) === JSON.stringify(this.listings.get(dir));
      this.listings.set(dir, next);
      if (same) return;
      this.sync();
      this.changed("rows");
    })();
    return job.done;
  }

  /** Expands the folders on the way to the active file. */
  private async reveal(): Promise<void> {
    const mine = ++this.reveals;
    const path = this.active;
    if (!this.shown || path === null || this.root === null) return;
    let dir = this.root;
    for (;;) {
      if (!this.listings.has(dir)) await (this.loading.get(dir)?.done ?? this.load(dir));
      if (mine !== this.reveals) return;
      let next = entryTowards(dir, this.listings.get(dir)?.entries ?? [], path);
      if (!next) {
        await this.load(dir); // the listing may be older than the file
        if (mine !== this.reveals) return;
        next = entryTowards(dir, this.listings.get(dir)?.entries ?? [], path);
      }
      if (!next) return; // outside the root, or a file the tree does not list
      if (!next.dir) break;
      dir = joinPath(dir, next.name);
      if (!this.expanded.has(dir)) this.toggle(dir, true);
    }
    this.changed("revealed");
  }
}
