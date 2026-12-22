// What the app remembers between runs that is not a setting (state.json, next to settings.json): the
// recent files (FR-FILE-07), the tabs of the last session (FR-FILE-07) and the last used view mode
// (FR-APP-04). The window's own bounds are kept by the shell (window.json).

import type { Host } from "../host/host";
import { isMode, type Mode } from "./doc";
import type { Session, SessionTab } from "./drafts";
import { log } from "./log";
import { cleanRecent } from "./recent";


export const STATE_SAVE_DELAY_MS = 300;

export class AppStateStore {
  recent: string[] = [];
  /** The tabs of the last session: files only (untitled documents live in the drafts). */
  session: Session | null = null;
  lastMode: Mode | null = null;
  /** The folder the last PDF was exported to (S11). */
  pdfDir: string | null = null;
  /** The folder opened in the Files tab (S20). */
  folder: string | null = null;
  /** The commands run from the palette most recently, newest first. */
  recentCommands: string[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private writing: Promise<void> = Promise.resolve();

  constructor(
    private readonly host: Pick<Host, "stateRead" | "stateWrite">,
    private readonly delayMs = STATE_SAVE_DELAY_MS,
  ) {}

  /** Reads state.json; anything unusable is ignored. Never throws. */
  async load(maxRecent = 50): Promise<void> {
    let raw: Record<string, unknown> | null = null;
    try {
      raw = await this.host.stateRead();
    } catch (e) {
      log.warn(`state: could not read state.json: ${e}`);
    }
    this.recent = cleanRecent(raw?.recent, maxRecent);
    this.lastMode = isMode(raw?.lastMode) ? raw.lastMode : null;
    this.pdfDir = typeof raw?.pdfDir === "string" && raw.pdfDir ? raw.pdfDir : null;
    this.folder = typeof raw?.folder === "string" && raw.folder ? raw.folder : null;
    this.session = parseSession(raw?.session);
    this.recentCommands = Array.isArray(raw?.recentCommands) ? raw.recentCommands.filter((x): x is string => typeof x === "string").slice(0, 8) : [];
  }

  setRecent(list: string[]): void {
    if (JSON.stringify(list) === JSON.stringify(this.recent)) return;
    this.recent = list;
    this.schedule();
  }

  setSession(session: Session | null): void {
    if (JSON.stringify(session) === JSON.stringify(this.session)) return;
    this.session = session;
    this.schedule();
  }

  setPdfDir(dir: string): void {
    if (this.pdfDir === dir) return;
    this.pdfDir = dir;
    this.schedule();
  }

  setFolder(folder: string | null): void {
    if (this.folder === folder) return;
    this.folder = folder;
    this.schedule();
  }

  setRecentCommands(ids: string[]): void {
    if (JSON.stringify(ids) === JSON.stringify(this.recentCommands)) return;
    this.recentCommands = ids;
    this.schedule();
  }

  setLastMode(mode: Mode): void {
    if (this.lastMode === mode) return;
    this.lastMode = mode;
    this.schedule();
  }

  private schedule(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), this.delayMs);
  }

  flush(): Promise<void> {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const snapshot = { recent: this.recent, session: this.session, lastMode: this.lastMode, recentCommands: this.recentCommands, pdfDir: this.pdfDir, folder: this.folder };
    this.writing = this.writing.then(() => this.host.stateWrite(snapshot)).catch((e) => log.error(`state: save failed: ${e}`));
    return this.writing;
  }
}

/** A stored session: only tabs with a path and an id are kept. Null if no tab is left. */
export function parseSession(value: unknown): Session | null {
  if (!value || typeof value !== "object") return null;
  const v = value as { tabs?: unknown; active?: unknown };
  if (!Array.isArray(v.tabs)) return null;
  const tabs: SessionTab[] = [];
  for (const t of v.tabs as Partial<SessionTab>[]) {
    if (!t || typeof t.path !== "string" || !t.path || typeof t.id !== "string") continue;
    tabs.push({
      path: t.path,
      id: t.id,
      mode: isMode(t.mode) ? t.mode : undefined,
      fold: Array.isArray(t.fold) ? t.fold.filter((k): k is string => typeof k === "string") : undefined,
    });
  }
  return tabs.length ? { tabs, active: typeof v.active === "string" ? v.active : null } : null;
}

/** The session as stored: the tabs that have a file. The active tab is kept only if it is one of them. */
export function persistableSession(session: Session): Session | null {
  const tabs = session.tabs.filter((t) => t.path !== null);
  if (!tabs.length) return null;
  return { tabs, active: tabs.some((t) => t.id === session.active) ? session.active : null };
}
