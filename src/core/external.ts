// Files changed outside MdTiger (FR-FILE-04, S10): what to do about it, and the controller that does it.
//
// The decision (`decideExternal`) and the reading position after a reload (`mapTopPosition`) are pure and unit-tested.
// `ExternalChanges` connects them to the shell's file watcher (`host.onFileEvent`), the workspace and the views.

import type { FileData, FileEvent, Host } from "../host/host";
import type { Doc } from "./doc";
import { log } from "./log";
import type { Workspace } from "./workspace";

export type ExternalAction =
  /** Nothing to do (our own save, or nothing changed). */
  | "ignore"
  /** The file has to be read before deciding. */
  | "read"
  /** The text on disk equals the tab's text: only the bookkeeping (modification time) changes. */
  | "adopt"
  /** No local edits: show the file's text silently. */
  | "reload"
  /** Local edits: a banner asks. */
  | "banner-changed"
  /** The file is gone: a banner offers to recreate it. */
  | "banner-deleted";

export interface ExternalInput {
  event: "changed" | "removed";
  /** `changed`: the file's modification time now. */
  diskMtime?: number;
  /** The modification time the tab knows (its last read or own save). */
  knownMtime: number;
  /** The tab's text differs from what was last read or saved. */
  edited: boolean;
  /** The tab already shows "deleted on disk". */
  missing: boolean;
  /** `changed`, after reading: the file's text equals the tab's text. Undefined before the file was read. */
  sameText?: boolean;
}

/** The reload decision table (FR-FILE-04). A file that comes back after a deletion is just a change. */
export function decideExternal(i: ExternalInput): ExternalAction {
  if (i.event === "removed") return i.missing ? "ignore" : "banner-deleted";
  if (!i.missing && i.diskMtime === i.knownMtime) return "ignore"; // our own save
  if (i.sameText === undefined) return "read";
  if (i.sameText) return "adopt";
  return i.edited ? "banner-changed" : "reload";
}

/** Where the top of the view goes after the text changed from `oldText` to `newText`: the offset of the line that was at
 *  `pos` if it is still there, else the nearest identical line, else the same offset clamped to the new text. Always the
 *  start of a line. */
export function mapTopPosition(oldText: string, newText: string, pos: number): number {
  const p = Math.max(0, Math.min(pos, oldText.length));
  const lineStart = (t: string, at: number) => (at <= 0 ? 0 : t.lastIndexOf("\n", at - 1) + 1);
  const lineEnd = (t: string, at: number) => {
    const e = t.indexOf("\n", at);
    return e < 0 ? t.length : e;
  };
  const start = lineStart(oldText, p);
  const line = oldText.slice(start, lineEnd(oldText, start)).replace(/\r$/, "");
  if (line.trim()) {
    // Same place, same line: nothing moved above it.
    if (newText.startsWith(line, start) && (start === 0 || newText[start - 1] === "\n")) return start;
    // Else the identical line nearest to the old offset.
    let best = -1;
    let at = 0;
    for (;;) {
      const i = newText.indexOf(line, at);
      if (i < 0) break;
      const atStart = i === 0 || newText[i - 1] === "\n";
      const rest = newText[i + line.length];
      const atEnd = rest === undefined || rest === "\n" || rest === "\r";
      if (atStart && atEnd && (best < 0 || Math.abs(i - start) < Math.abs(best - start))) best = i;
      if (i > start && best >= 0 && i - start > Math.abs(best - start)) break; // further matches are only further away
      at = i + 1;
    }
    if (best >= 0) return best;
  }
  return lineStart(newText, Math.min(p, newText.length));
}

export interface ExternalDeps {
  host: Pick<Host, "stat" | "readFile" | "watchFile" | "unwatchFile" | "watchRearm" | "onFileEvent">;
  ws: Workspace;
  /** A short hint in the status bar. */
  hint(text: string): void;
  /** The source offset at the top of the view of the shown tab. */
  topPos(): number;
  /** Puts a source offset at the top of the shown tab's views. */
  scrollTo(doc: Doc, pos: number): void;
}

/** Watches the files of the open tabs and applies the rules of FR-FILE-04. */
export class ExternalChanges {
  private watched = new Map<string, string>(); // lower-case key -> path as watched
  /** One check at a time per tab: events for the same file arrive in bursts. */
  private chain = new Map<Doc, Promise<void>>();

  constructor(private readonly d: ExternalDeps) {}

  start(): void {
    this.d.host.onFileEvent((e) => this.onEvent(e));
    this.d.ws.onChange(() => this.syncWatches());
    this.syncWatches();
  }

  /** Watches exactly the files of the open tabs; the shell drops a folder with its last file. */
  syncWatches(): void {
    const want = new Map<string, string>();
    for (const doc of this.d.ws.docs) if (doc.path) want.set(doc.path.toLowerCase(), doc.path);
    for (const [k, path] of this.watched) {
      if (!want.has(k)) {
        this.watched.delete(k);
        void this.d.host.unwatchFile(path).catch((e) => log.warn(`watch: unwatch ${path}: ${e}`));
      }
    }
    for (const [k, path] of want) {
      if (this.watched.has(k)) continue;
      this.watched.set(k, path);
      void this.d.host.watchFile(path).catch((e) => log.warn(`watch: cannot watch ${path}: ${e}`));
    }
  }

  private onEvent(e: FileEvent): void {
    const doc = this.d.ws.findByPath(e.path);
    if (doc) this.enqueue(doc, e);
  }

  private enqueue(doc: Doc, e: FileEvent): void {
    const prev = this.chain.get(doc) ?? Promise.resolve();
    const next = prev
      .then(() => this.process(doc, e))
      .catch((err) => log.error(`external change of ${doc.path}: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`));
    this.chain.set(doc, next);
    void next.then(() => {
      if (this.chain.get(doc) === next) this.chain.delete(doc);
    });
  }

  /** After resume (the machine slept, watcher events may have been missed): looks at every open file and re-arms the watchers. */
  async recheckAll(): Promise<void> {
    await this.d.host.watchRearm().catch((e) => log.warn(`watch: re-arm failed: ${e}`));
    const jobs: Promise<void>[] = [];
    for (const doc of this.d.ws.docs) {
      const path = doc.path;
      if (!path) continue;
      jobs.push(
        this.d.host
          .stat(path)
          .catch((e) => {
            log.warn(`resume: cannot stat ${path}: ${e}`);
            return undefined;
          })
          .then((st) => {
            if (st === undefined) return;
            if (st === null) this.enqueue(doc, { type: "removed", path });
            else if (st.mtime !== doc.mtime || doc.missing) this.enqueue(doc, { type: "changed", path, mtime: st.mtime });
          }),
      );
    }
    await Promise.all(jobs);
    await Promise.all([...this.chain.values()]);
  }

  private async process(doc: Doc, e: FileEvent): Promise<void> {
    if (!this.d.ws.docs.includes(doc) || !doc.path) return;
    const path = doc.path;
    const base = { knownMtime: doc.mtime, edited: doc.edited, missing: doc.missing };
    if (e.type === "removed") {
      // A rename-away can race a rename-in (save by temp file): look again before believing it.
      const st = await this.d.host.stat(path).catch(() => null);
      if (st === null) this.deleted(doc);
      else await this.process(doc, { type: "changed", path, mtime: st.mtime });
      return;
    }
    if (decideExternal({ event: "changed", diskMtime: e.mtime, ...base }) === "ignore") return;
    let data: FileData;
    try {
      data = await this.d.host.readFile(path);
    } catch (err) {
      // Gone between the event and the read, or locked by the other program: the next event or resume tries again.
      log.warn(`external change: cannot read ${path}: ${err}`);
      if ((await this.d.host.stat(path).catch(() => null)) === null) this.deleted(doc);
      return;
    }
    if (!this.d.ws.docs.includes(doc) || doc.path !== path) return;
    const action = decideExternal({ event: "changed", diskMtime: data.mtime, knownMtime: doc.mtime, edited: doc.edited, missing: doc.missing, sameText: data.text === doc.text });
    switch (action) {
      case "ignore":
        return;
      case "adopt":
        this.d.ws.adoptDisk(doc, data);
        return;
      case "reload":
        this.reload(doc, data, true);
        return;
      case "banner-changed":
        this.changedBanner(doc, data);
        return;
      default:
        return;
    }
  }

  /** Shows the file's text in the tab, keeping the reading position. */
  private reload(doc: Doc, data: FileData, announce: boolean): void {
    const shown = doc.id === this.d.ws.activeId;
    const oldText = doc.text;
    const before = shown ? this.d.topPos() : doc.topPos;
    this.d.ws.applyDisk(doc, data);
    const after = mapTopPosition(oldText, doc.text, before);
    if (shown) {
      // The views lay the new text out in the next frames; the position goes in after that.
      requestAnimationFrame(() => requestAnimationFrame(() => this.d.ws.activeId === doc.id && this.d.scrollTo(doc, after)));
    } else {
      doc.topPos = after;
      doc.scrollTop = 0;
    }
    if (announce) this.d.hint(shown ? "Reloaded – changed outside MdTiger" : `Reloaded ${doc.title} – changed outside MdTiger`);
    log.info(`reloaded ${doc.path}: changed outside MdTiger`);
  }

  private changedBanner(doc: Doc, data: FileData): void {
    doc.banner = {
      kind: "changed",
      text: "Changed on disk.",
      diskMtime: data.mtime,
      actions: [
        { id: "banner-reload", label: "Reload (lose my edits)", run: () => void this.reloadNow(doc) },
        { id: "banner-keep", label: "Keep mine", run: () => this.keepMine(doc) },
      ],
    };
    log.info(`changed on disk while edited here: ${doc.path}`);
    this.d.ws.touch();
  }

  private deleted(doc: Doc): void {
    if (doc.missing) return;
    doc.missing = true;
    doc.banner = {
      kind: "deleted",
      text: "Deleted on disk.",
      actions: [
        { id: "banner-save", label: "Save", run: () => void this.recreate(doc) },
        { id: "banner-close", label: "Close", run: () => void this.closeMissing(doc) },
      ],
    };
    this.d.ws.flushDraft(doc); // the text now exists only here: keep a draft of it
    log.info(`deleted or moved away on disk: ${doc.path}`);
    this.d.ws.touch();
  }

  /** Banner: *Reload (lose my edits)*. One undoable transaction, so Ctrl+Z brings the edits back. */
  async reloadNow(doc: Doc): Promise<void> {
    if (!doc.path) return;
    try {
      this.reload(doc, await this.d.host.readFile(doc.path), false);
    } catch (e) {
      log.warn(`reload of ${doc.path} failed: ${e}`);
      if ((await this.d.host.stat(doc.path).catch(() => null)) === null) this.deleted(doc);
      else this.d.hint(`Cannot reload ${doc.title}`);
    }
  }

  /** Banner: *Keep mine*. The tab's text stays; the next save overwrites the file. The base time moves to the file's current
   *  one, so the draft no longer looks older than the file. */
  keepMine(doc: Doc): void {
    if (doc.banner?.diskMtime !== undefined) doc.mtime = doc.banner.diskMtime;
    doc.banner = null;
    this.d.ws.flushDraft(doc);
    this.d.ws.touch();
  }

  /** Banner: *Save* on a deleted file. */
  private async recreate(doc: Doc): Promise<void> {
    if (!doc.path) return;
    const path = doc.path;
    if (await this.d.ws.save(doc)) {
      // The folder may have been deleted too: its watcher is gone.
      await this.d.host.unwatchFile(path).catch(() => {});
      await this.d.host.watchFile(path).catch((e) => log.warn(`watch: cannot watch ${path}: ${e}`));
    }
  }

  /** Banner: *Close* on a deleted file: closes the tab; it asks only if there are edits as well. */
  private async closeMissing(doc: Doc): Promise<void> {
    doc.missing = false;
    doc.banner = null;
    this.d.ws.touch();
    await this.d.ws.close([doc]);
  }

  /** For tests: the paths that are watched now. */
  watchedPaths(): string[] {
    return [...this.watched.values()];
  }
}
