// The open documents: tabs, active tab, opening, saving, closing, drafts and
// the session. UI-free: dialogs and notifications are injected, so unit tests
// and the end-to-end hooks drive the same code.

import { EditorView } from "@codemirror/view";
import { createEditorState, createEditorView, type EditorOptions } from "../editor/createEditor";
import type { FileData, Host } from "../host/host";
import { foldsChanged } from "../editor/folding";
import { ctrlClickLinks } from "../editor/linkClick";
import { RenderedView } from "../render/view";
import { Doc, detectLineSeparator, isMode, type LineSeparator, type Mode } from "./doc";
import {
  clearDraft,
  decideDraft,
  draftKey,
  readDraft,
  readSession,
  writeDraft,
  writeSession,
  type Draft,
  type DraftStorage,
  type DraftStore,
  type Session,
} from "./drafts";
import { log } from "./log";
import { modeForNewDoc } from "./settings";
import { fileName, samePath, withDefaultExtension } from "./paths";

/** How long after the last change a draft is written. */
export const DRAFT_DELAY_MS = 1000;

export type CloseChoice = "save" | "saveAll" | "discard" | "cancel";

export interface WorkspaceDeps {
  host: Host;
  /** Drafts. */
  drafts: DraftStore;
  /** The session (open tabs); survives a renderer reload only. */
  session: DraftStorage;
  /** A short hint in the status bar (errors, "Not a Markdown file"). */
  hint(text: string): void;
  /** A non-blocking notification. */
  notify(text: string): void;
  /** Asks what to do with an unsaved document. `othersDirty` = more unsaved ones follow. */
  confirmClose(doc: Doc, othersDirty: number): Promise<CloseChoice>;
  /** Editor settings read when a document's editor state is created. */
  editorOptions?: () => EditorOptions;
  /** The mode new tabs open in (the `defaultMode` setting). */
  defaultMode?: () => Mode;
  /** The session changed (tabs, order, active tab, modes): the app stores it for the next start (FR-FILE-07). */
  persistSession?(session: Session): void;
  /** A file was opened by the user or saved under a new name: it goes on the recent list (FR-FILE-07). */
  recentFile?(path: string): void;
  /** The user opened this file, also when its tab was open (and active) already. Unlike `recentFile`, not for a save. */
  fileOpened?(path: string): void;
  /** The user chose a view mode for a tab: the "last used mode" (FR-APP-04). */
  modeChosen?(mode: Mode): void;
  /** Called for every new tab, after its views exist: gives the rendered view its interactive side (S05). */
  attachRendered?(doc: Doc): void;
  /** A link was Ctrl+clicked in the source editor of this tab. */
  followLink?(doc: Doc, href: string): void;
  /** Test hooks: bypass the native dialogs. */
  overrides?: { nextPickPath: string[] | null; nextSavePath: string | null };
}

export interface DocSnapshot {
  id: string;
  path: string | null;
  title: string;
  dirty: boolean;
  active: boolean;
  lossy: boolean;
  bom: boolean;
  lineSeparator: LineSeparator;
  text: string;
  banner: string | null;
  mode: Mode;
}

export class Workspace {
  docs: Doc[] = [];
  activeId: string | null = null;
  private listeners = new Set<() => void>();
  private nextId = 1;
  private untitledCount = 0;
  /** True while the tabs of the last session are being opened: the half-built session is not stored. */
  private restoring = false;
  /** Resolves when the background part of `restorePersisted` is done (tests wait for it). */
  restored: Promise<void> = Promise.resolve();

  constructor(private readonly d: WorkspaceDeps) {}

  get active(): Doc | undefined {
    return this.docs.find((x) => x.id === this.activeId);
  }

  /** Called after any change to the tab list, the active tab, titles or dirty state. */
  onChange(cb: () => void): void {
    this.listeners.add(cb);
  }

  private selListeners = new Set<(doc: Doc) => void>();

  /** Called when the cursor or selection of a document moves (also when typing moves it). */
  onSelection(cb: (doc: Doc) => void): void {
    this.selListeners.add(cb);
  }

  private emit(): void {
    for (const cb of this.listeners) cb();
  }

  /** Tells the views that something about a tab changed that they show (a banner, the unsaved marker). */
  touch(): void {
    this.emit();
  }

  snapshot(): DocSnapshot[] {
    return this.docs.map((x) => ({
      id: x.id,
      path: x.path,
      title: x.title,
      dirty: x.isDirty,
      active: x.id === this.activeId,
      lossy: x.lossy,
      bom: x.bom,
      lineSeparator: x.lineSeparator,
      text: x.text,
      banner: x.banner?.kind ?? null,
      mode: x.mode,
    }));
  }

  findByPath(path: string): Doc | undefined {
    return this.docs.find((x) => x.path !== null && samePath(x.path, path));
  }

  // ------------------------------------------------------------------ views

  private extensionsFor(doc: Doc) {
    return [
      EditorView.updateListener.of((u) => {
        if (foldsChanged(u)) doc.rendered.applyFolds();
        if (u.selectionSet) for (const cb of this.selListeners) cb(doc);
        if (!u.docChanged) return;
        doc.tasks.map(u.changes);
        doc.rendered.notify(u.changes);
        this.scheduleDraft(doc);
        this.emit();
      }),
      ctrlClickLinks((href) => this.d.followLink?.(doc, href)),
    ];
  }

  private makeView(doc: Doc, text: string): void {
    doc.rendered = new RenderedView(() => doc.view.state);
    doc.mode = this.d.defaultMode?.() ?? "rendered";
    doc.view = createEditorView(createEditorState(text, doc.lineSeparator, this.extensionsFor(doc), this.d.editorOptions?.()));
    this.d.attachRendered?.(doc);
  }

  // ------------------------------------------------------------------ drafts

  private keyOf(doc: Doc): string {
    return draftKey(doc.path, doc.id);
  }

  private scheduleDraft(doc: Doc): void {
    if (doc.draftTimer) clearTimeout(doc.draftTimer);
    doc.draftTimer = setTimeout(() => {
      doc.draftTimer = null;
      this.flushDraft(doc);
    }, DRAFT_DELAY_MS);
  }

  /** Writes the draft now if the document is dirty, removes it if not. */
  flushDraft(doc: Doc): void {
    if (doc.draftTimer) {
      clearTimeout(doc.draftTimer);
      doc.draftTimer = null;
    }
    if (!this.docs.includes(doc)) return;
    if (doc.isDirty) {
      void writeDraft(this.d.drafts, this.keyOf(doc), {
        text: doc.text,
        baseMtime: doc.mtime,
        bom: doc.bom,
        lineSeparator: doc.lineSeparator,
      });
    } else {
      void clearDraft(this.d.drafts, this.keyOf(doc));
    }
  }

  private dropDraft(doc: Doc, key = this.keyOf(doc)): void {
    if (doc.draftTimer) {
      clearTimeout(doc.draftTimer);
      doc.draftTimer = null;
    }
    void clearDraft(this.d.drafts, key);
  }

  /** Banner action: throw the restored draft away and show the file's text. */
  discardDraft(doc: Doc): void {
    this.dropDraft(doc);
    if (doc.banner?.kind === "restored") {
      const v = doc.view;
      v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: doc.savedDoc } });
    }
    doc.banner = null;
    this.emit();
  }

  /** Banner action for an older draft: apply it over the file's current text. */
  async useDraft(doc: Doc): Promise<void> {
    const draft = await readDraft(this.d.drafts, this.keyOf(doc));
    doc.banner = null;
    if (draft) {
      doc.bom = draft.bom;
      doc.lineSeparator = draft.lineSeparator;
      doc.view.setState(createEditorState(draft.text, draft.lineSeparator, this.extensionsFor(doc), this.d.editorOptions?.()));
      doc.rendered.invalidate();
      this.scheduleDraft(doc);
    }
    this.emit();
  }

  // ------------------------------------------------------------------ external changes (S10)

  /** The file on disk now has this text (read by `external.ts`): the tab shows it. One undoable transaction that replaces only
   *  the part that differs, so the cursor and the undo history stay; the tab is clean afterwards. If the line separator of the
   *  file changed the editor state is rebuilt (the separator is part of the state), which drops the undo history. */
  applyDisk(doc: Doc, data: FileData): void {
    const sep = detectLineSeparator(data.text);
    const v = doc.view;
    if (sep !== doc.lineSeparator) {
      doc.lineSeparator = sep;
      v.setState(createEditorState(data.text, sep, this.extensionsFor(doc), this.d.editorOptions?.()));
      doc.rendered.invalidate();
    } else {
      const next = v.state.toText(data.text);
      const prev = v.state.doc;
      if (!prev.eq(next)) {
        const a = prev.toString();
        const b = next.toString();
        const max = Math.min(a.length, b.length);
        let pre = 0;
        while (pre < max && a.charCodeAt(pre) === b.charCodeAt(pre)) pre++;
        let suf = 0;
        while (suf < max - pre && a.charCodeAt(a.length - 1 - suf) === b.charCodeAt(b.length - 1 - suf)) suf++;
        v.dispatch({ changes: { from: pre, to: a.length - suf, insert: b.slice(pre, b.length - suf) }, userEvent: "input.reload" });
      }
    }
    this.adoptDisk(doc, data);
  }

  /** The tab's text is the file's text (it was reloaded, or an outside change turned out to be identical): the tab is clean. */
  adoptDisk(doc: Doc, data: FileData): void {
    doc.savedDoc = doc.view.state.doc;
    doc.mtime = data.mtime;
    doc.bom = data.bom;
    doc.lossy = data.lossy;
    doc.missing = false;
    doc.tasks.clear();
    if (doc.banner?.kind === "changed" || doc.banner?.kind === "deleted") doc.banner = null;
    this.dropDraft(doc);
    this.emit();
  }

  /** Stores the session now (the outline's fold state changed). */
  saveSession(): void {
    this.writeSessionNow();
  }

  /** Sets a tab's view mode (the views follow through `onChange`). */
  setMode(doc: Doc, mode: Mode): void {
    if (doc.mode === mode) return;
    doc.mode = mode;
    this.d.modeChosen?.(mode);
    this.writeSessionNow();
    this.emit();
  }

  // ------------------------------------------------------------------ session

  private writeSessionNow(): void {
    const session: Session = {
      tabs: this.docs.map((x) => ({ path: x.path, id: x.id, mode: x.mode, fold: x.fold.outline.size ? [...x.fold.outline] : undefined })),
      active: this.activeId,
    };
    writeSession(this.d.session, session);
    if (!this.restoring) this.d.persistSession?.(session);
  }

  /** Reopens the tabs of the last app session (FR-FILE-07): the active tab first, so the window is usable at once, the
   *  others behind it (`restored` resolves when they are in). Files that are gone are skipped (logged, no hint).
   *  Returns false if no tab could be opened. */
  async restorePersisted(s: Session): Promise<boolean> {
    const tabs = s.tabs.filter((t): t is typeof t & { path: string } => !!t.path);
    const apply = (doc: Doc | null, t: (typeof tabs)[number]) => {
      if (!doc) return;
      if (isMode(t.mode)) doc.mode = t.mode;
      if (Array.isArray(t.fold)) for (const k of t.fold) if (typeof k === "string") doc.fold.outline.add(k);
    };
    const first = tabs.find((t) => t.id === s.active) ?? tabs[tabs.length - 1];
    if (!first) return false;
    this.restoring = true;
    // The active tab first; if its file is gone, the nearest one that still exists.
    const order = [first, ...tabs.filter((t) => t !== first)];
    let lead: (typeof tabs)[number] | null = null;
    for (const t of order) {
      const doc = await this.open(t.path, { activate: true, id: t.id, quiet: true });
      apply(doc, t);
      if (doc) {
        lead = t;
        break;
      }
    }
    if (!lead) {
      this.restoring = false;
      return false;
    }
    const rest = tabs.filter((t) => t !== lead);
    this.restored = (async () => {
      for (const t of rest) apply(await this.open(t.path, { activate: false, id: t.id, quiet: true }), t);
      this.reorder(tabs.map((t) => t.id));
      this.restoring = false;
      this.writeSessionNow();
      this.emit();
      log.info(`last session restored: ${this.docs.length} of ${tabs.length} tab(s)`);
    })();
    return true;
  }

  /** Reopens the tabs of the previous page load (after a renderer restart).
   *  Returns false if there was no session. */
  async restoreSession(): Promise<boolean> {
    const s = readSession(this.d.session);
    if (!s) return false;
    for (const t of s.tabs) {
      if (t.path) await this.open(t.path, { activate: false, id: t.id, quiet: true });
      else this.newDoc(t.id, await readDraft(this.d.drafts, draftKey(null, t.id)));
      const doc = this.docs.find((x) => x.id === t.id);
      if (doc && isMode(t.mode)) doc.mode = t.mode;
      if (doc && Array.isArray(t.fold)) for (const k of t.fold) if (typeof k === "string") doc.fold.outline.add(k);
    }
    const active = this.docs.find((x) => x.id === s.active) ?? this.docs[this.docs.length - 1];
    if (active) this.activate(active.id);
    log.info(`session restored: ${this.docs.length} tab(s)`);
    return true;
  }

  // ------------------------------------------------------------------ opening

  /** Opens a file in a tab, or switches to its tab if it is open already. */
  async open(path: string, opts: { activate?: boolean; id?: string; quiet?: boolean } = {}): Promise<Doc | null> {
    // `quiet` (a session restore): no hint for a missing file, not a "recent" event.
    const existing = this.findByPath(path);
    if (existing) {
      if (opts.activate !== false) this.activate(existing.id);
      if (!opts.quiet) {
        this.d.recentFile?.(path);
        this.d.fileOpened?.(existing.path ?? path);
      }
      return existing;
    }
    let data;
    try {
      data = await this.d.host.readFile(path);
    } catch (e) {
      const reason = e instanceof Error ? e.message : String(e);
      if (opts.quiet) {
        log.warn(`session: skipping ${path}: ${reason}`);
        return null;
      }
      log.error(`open failed: ${path}: ${reason}`);
      this.d.hint(`Cannot open ${fileName(path)}: ${reason}`);
      return null;
    }
    // The same file may have been opened while we were reading it.
    const raced = this.findByPath(path);
    if (raced) {
      if (opts.activate !== false) this.activate(raced.id);
      return raced;
    }
    const sep = detectLineSeparator(data.text);
    const savedDoc = createEditorState(data.text, sep).doc;
    const doc = new Doc(opts.id ?? `t${this.nextId++}`, {
      path,
      bom: data.bom,
      lineSeparator: sep,
      savedDoc,
      mtime: data.mtime,
      lossy: data.lossy,
      untitledNo: 0,
    });
    this.bumpIdCounter(doc.id);
    if (data.lossy) log.warn(`opened with invalid UTF-8 bytes replaced: ${path}`);

    let startText = data.text;
    const draft = await readDraft(this.d.drafts, draftKey(path, doc.id));
    if (draft && draft.text !== data.text) {
      if (decideDraft(draft, data.mtime) === "restore") {
        startText = draft.text;
        doc.banner = { kind: "restored", text: "Unsaved changes restored" };
      } else {
        doc.banner = { kind: "stale", text: "An older unsaved draft exists" };
      }
    } else if (draft) {
      void clearDraft(this.d.drafts, draftKey(path, doc.id));
    }
    this.makeView(doc, startText);
    this.docs.push(doc);
    if (opts.activate !== false) this.activeId = doc.id;
    this.writeSessionNow();
    this.emit();
    if (!opts.quiet) {
      log.info(`opened ${path}`);
      this.d.recentFile?.(path);
      this.d.fileOpened?.(path);
    }
    return doc;
  }

  async openMany(paths: string[]): Promise<void> {
    for (const p of paths) await this.open(p);
  }

  private bumpIdCounter(id: string): void {
    const m = /^t(\d+)$/.exec(id);
    if (m) this.nextId = Math.max(this.nextId, Number(m[1]) + 1);
  }

  /** An empty untitled document (Ctrl+N). */
  newDoc(id?: string, draft: Draft | null = null): Doc {
    const docId = id ?? `t${this.nextId++}`;
    this.bumpIdCounter(docId);
    const doc = new Doc(docId, {
      path: null,
      bom: false,
      lineSeparator: "\n",
      savedDoc: createEditorState("", "\n").doc,
      mtime: 0,
      lossy: false,
      untitledNo: ++this.untitledCount,
    });
    this.makeView(doc, draft?.text ?? "");
    // Ctrl+N: an empty document is for typing, so it never starts in Rendered (session restore sets its own mode).
    if (id === undefined) doc.mode = modeForNewDoc(doc.mode);
    if (draft?.text) doc.banner = { kind: "restored", text: "Unsaved changes restored" };
    this.docs.push(doc);
    this.activeId = doc.id;
    this.writeSessionNow();
    this.emit();
    return doc;
  }

  /** Ctrl+O. */
  async openDialog(): Promise<void> {
    let paths: string[];
    const o = this.d.overrides;
    if (o?.nextPickPath) {
      paths = o.nextPickPath;
      o.nextPickPath = null;
    } else {
      try {
        paths = await this.d.host.pickFiles();
      } catch (e) {
        log.error(`open dialog failed: ${e}`);
        this.d.hint("Cannot show the Open dialog");
        return;
      }
    }
    await this.openMany(paths);
  }

  // ------------------------------------------------------------------ tabs

  activate(id: string): void {
    if (this.activeId === id || !this.docs.some((x) => x.id === id)) return;
    this.activeId = id;
    this.writeSessionNow();
    this.emit();
  }

  /** Switches to the next (delta 1) or previous (delta -1) tab, wrapping around. */
  cycle(delta: number): void {
    if (this.docs.length < 2) return;
    const i = this.docs.findIndex((x) => x.id === this.activeId);
    const n = this.docs.length;
    this.activate(this.docs[(((i + delta) % n) + n) % n].id);
  }

  /** Puts the tabs in this order (ids not listed keep their relative order at the end). */
  reorder(ids: string[]): void {
    const byId = new Map(this.docs.map((x) => [x.id, x]));
    const next = ids.map((i) => byId.get(i)).filter((x): x is Doc => !!x);
    for (const x of this.docs) if (!next.includes(x)) next.push(x);
    if (next.every((x, i) => x === this.docs[i])) return;
    this.docs = next;
    this.writeSessionNow();
    this.emit();
  }

  // ------------------------------------------------------------------ saving

  async save(doc: Doc | undefined = this.active): Promise<boolean> {
    if (!doc) return false;
    return doc.path ? this.write(doc, doc.path) : this.saveAs(doc);
  }

  async saveAs(doc: Doc | undefined = this.active): Promise<boolean> {
    if (!doc) return false;
    let chosen: string | null;
    const o = this.d.overrides;
    if (o?.nextSavePath) {
      chosen = o.nextSavePath;
      o.nextSavePath = null;
    } else {
      try {
        chosen = await this.d.host.pickSavePath(doc.path ? fileName(doc.path) : `${doc.title}.md`);
      } catch (e) {
        log.error(`save dialog failed: ${e}`);
        this.d.hint("Cannot show the Save dialog");
        return false;
      }
    }
    if (!chosen) return false;
    return this.write(doc, withDefaultExtension(chosen));
  }

  private async write(doc: Doc, path: string): Promise<boolean> {
    // What is written is what counts as saved, even if typing continues meanwhile.
    const snapshot = doc.view.state.doc;
    const text = doc.text;
    let mtime: number;
    try {
      ({ mtime } = await this.d.host.writeFile(path, text, doc.bom));
    } catch (e) {
      const reason = e instanceof Error ? e.message : String(e);
      log.error(`save failed: ${path}: ${reason}`);
      this.d.hint(`Cannot save ${fileName(path)}: ${reason}`);
      return false;
    }
    const oldKey = this.keyOf(doc);
    doc.path = path;
    doc.savedDoc = snapshot;
    doc.tasks.clear();
    doc.mtime = mtime;
    doc.missing = false;
    this.dropDraft(doc, oldKey);
    this.dropDraft(doc);
    if (doc.banner) doc.banner = null; // a save also answers "changed on disk" / "deleted on disk": it overwrites or recreates the file
    if (doc.lossy) {
      doc.lossy = false;
      log.warn(`saved with invalid UTF-8 bytes replaced by U+FFFD: ${path}`);
      this.d.notify(`Saved ${fileName(path)}. Invalid UTF-8 bytes in the original file were replaced with U+FFFD (�).`);
    }
    log.info(`saved ${path}`);
    this.d.recentFile?.(path);
    // Typing during the write leaves the document dirty: keep its draft.
    if (doc.isDirty) this.scheduleDraft(doc);
    this.writeSessionNow();
    this.emit();
    return true;
  }

  // ------------------------------------------------------------------ closing

  /** Asks about every unsaved document in `docs` (saving if the user says so).
   *  Returns false if the user cancelled. Nothing is closed here. */
  private async settle(docs: Doc[]): Promise<boolean> {
    let saveAll = false;
    for (let i = 0; i < docs.length; i++) {
      const doc = docs[i];
      if (!doc.isDirty) continue;
      if (saveAll) {
        if (!(await this.save(doc))) return false;
        continue;
      }
      const othersDirty = docs.slice(i + 1).filter((x) => x.isDirty).length;
      this.activate(doc.id);
      const choice = await this.d.confirmClose(doc, othersDirty);
      if (choice === "cancel") return false;
      if (choice === "discard") {
        this.dropDraft(doc);
        continue;
      }
      if (choice === "saveAll") saveAll = true;
      if (!(await this.save(doc))) return false;
    }
    return true;
  }

  private remove(doc: Doc): void {
    const i = this.docs.indexOf(doc);
    if (i < 0) return;
    this.docs.splice(i, 1);
    if (doc.draftTimer) clearTimeout(doc.draftTimer);
    doc.view.destroy();
    if (this.activeId === doc.id) this.activeId = (this.docs[i] ?? this.docs[i - 1])?.id ?? null;
  }

  /** Closes the given tabs, asking about unsaved ones. False if cancelled. */
  async close(docs: Doc[]): Promise<boolean> {
    const list = this.docs.filter((x) => docs.includes(x));
    if (!(await this.settle(list))) {
      this.emit();
      return false;
    }
    // Discarded or saved: now the draft files must go with the tabs.
    for (const doc of list) {
      this.dropDraft(doc);
      this.remove(doc);
    }
    this.writeSessionNow();
    this.emit();
    return true;
  }

  closeActive(): Promise<boolean> {
    const a = this.active;
    return a ? this.close([a]) : Promise.resolve(true);
  }

  closeAll(): Promise<boolean> {
    return this.close([...this.docs]);
  }

  closeOthers(): Promise<boolean> {
    return this.close(this.docs.filter((x) => x.id !== this.activeId));
  }

  /** Window close: asks about every unsaved document; tabs stay as they are. */
  confirmWindowClose(): Promise<boolean> {
    return this.settle([...this.docs]);
  }
}
