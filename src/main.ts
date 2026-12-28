// Bootstrap only: pick the host, load settings, build the layout, wire the
// workspace, report ready.

import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/alerts.css";
import "./styles/diagrams.css";
import "./styles/render/github.css";
import "./styles/render/document.css";
import "./styles/render/compact.css";
import "./styles/print.css";
import { commands } from "./core/commands";
import { installLogging, log } from "./core/log";
import { isMarkdownPath, fileName } from "./core/paths";
import { SettingsStore, ZOOM_MAX, ZOOM_MIN, type ThemeSetting, type WidthModeSetting } from "./core/settings";
import { AppStateStore, persistableSession } from "./core/state";
import { addRecent, cleanRecent, removeRecent } from "./core/recent";
import { Workspace, type CloseChoice } from "./core/workspace";
import { SourceFindBackend } from "./editor/find";
import { RenderedFindBackend } from "./render/findRendered";
import { FindRouter, type FindSide } from "./ui/findRouter";
import { NavHistory, type NavEntry } from "./core/history";
import { mountPrinting } from "./ui/printing";
import { loadedLiveModule, setLineNumbers, setLivePreview, spellSlot } from "./editor/createEditor";
import { applyFormat, FORMAT_COMMANDS, type FormatHost, registerFormatCommands } from "./editor/formatCommands";
import { codeBlocker } from "./editor/formatting";
import { insertTable } from "./editor/tables";
import { detectHost } from "./host";
import type { HostEvent } from "./host/host";
import { redo, undo } from "@codemirror/commands";
import { showDialog, isDialogOpen } from "./ui/dialog";
import { mountFindBar } from "./ui/findBar";
import { formattingBlocker, mountFormatToolbar } from "./ui/formatToolbar";
import { mountGotoLine } from "./ui/gotoLine";
import { bindShortcutTitles, refreshShortcutTitles, shortcutTitle } from "./ui/shortcutTitles";
import { mountModeSwitch } from "./ui/modeSwitch";
import { mountPanes, type Panes } from "./ui/panes";
import { mountOutline } from "./outline/outline";
import { mountSidePanel } from "./ui/sidePanel";
import type { FilesHandle } from "./files/files";
import { foldAllSections, foldSectionAt, revealPosition, toggleSectionOfHeading, unfoldAllSections, unfoldSectionAt } from "./editor/folding";
import { followLink } from "./render/links";
import { ExternalChanges } from "./core/external";
import { ResumeDetector } from "./core/resume";
import { RichContent } from "./render/rich";
import { mermaidLoaded, setDiagramDeps, setMermaidThemeSource } from "./render/mermaid";
import { ArrowLeft, ArrowRight, createElement as lucideElement, Monitor, Moon, SlidersHorizontal, Sun, type IconNode } from "lucide";
import { mountAbout } from "./ui/about";
import type { MathHelp } from "./ui/mathHelp";
import { setMathCompletionHooks } from "./editor/mathCompletion";
import { copyPlain } from "./render/code";
import { mountAppearance } from "./ui/appearance";
import { editActions, mountContextMenu } from "./ui/contextMenu";
import { mountClipboard } from "./clipboard/clipboard";
import { mountDefaultAppPrompt, DEFAULT_APP_DELAY_MS } from "./ui/defaultAppBanner";
import { mountPalette } from "./ui/palette";
import { mountSettingsPanel } from "./ui/settingsPanel";
import { mountTheme } from "./ui/theme";
import { mountWidthSwitch, WIDTH_INFO } from "./ui/widthSwitch";
import { stepZoom, zoomKeyAction } from "./ui/zoom";
import { taskToggleChange } from "./render/tasks";
import type { Doc } from "./core/doc";
import { showsRendered, type Mode } from "./core/doc";
import { buildLayout } from "./ui/layout";
import { createMenu, type MenuItem } from "./ui/menu";
import { mountTabs } from "./ui/tabs";
import { mountViews } from "./ui/views";

async function main(): Promise<void> {
  const host = await detectHost();
  installLogging(host);

  const settings = new SettingsStore(host);
  await settings.load();
  // What the app remembers between runs: recent files, the last session, the last used mode (FR-FILE-07, FR-APP-04).
  const state = new AppStateStore(host);
  await state.load(settings.get("recent.max"));
  // Shortcut overrides are in force before any command registers (FR-APP-03).
  commands.setOverrides(settings.get("keys"));
  bindShortcutTitles(commands);
  settings.onChange("keys", (k) => commands.setOverrides(k));

  // The theme and the look of the content come first, before anything is built or painted (FR-STYLE-01).
  const theme = mountTheme(settings, host);
  setMermaidThemeSource(() => theme.effective());
  const appearance = mountAppearance(settings, host);
  await appearance.apply();

  const layout = buildLayout(document.getElementById("app")!, settings);
  const testMode = await host.testMode();
  const overrides = testMode ? { nextPickPath: null as string[] | null, nextSavePath: null as string | null, nextFolderPath: null as string | null, nextPdfPath: null as string | null } : undefined;

  // Opening links (S05). In test mode the opener is replaced by a recorder, so no browser or app starts.
  const opened: { kind: "url" | "path" | "reveal"; target: string }[] = [];
  const opener = testMode
    ? {
        openUrl: async (target: string) => void opened.push({ kind: "url", target }),
        openPath: async (target: string) => void opened.push({ kind: "path", target }),
        revealPath: async (target: string) => void opened.push({ kind: "reveal", target }),
      }
    : host;
  let panes: Panes | null = null;
  let hoveredHref: string | null = null;
  /** The Files tab, once it has been shown (S20). */
  let files: Promise<FilesHandle> | null = null;
  // ---- navigation history (S11, FR-LINK-03)
  const nav = new NavHistory();
  let syncNavButtons = () => {};
  /** Where the reader is now: the tab and the source offset at the top of the view. */
  const here = (): NavEntry | null => {
    const d = ws.active;
    return d ? { tabId: d.id, path: d.path, sourcePos: panes?.topPos() ?? 0 } : null;
  };
  const pushNav = (e: NavEntry | null) => {
    if (!e) return;
    nav.push(e);
    syncNavButtons();
  };
  /** A jump that takes the reader more than one screen away from where the view is now. */
  const farJump = (doc: Doc, pos: number): boolean => {
    if (!showsRendered(doc.mode)) {
      const v = doc.view;
      return Math.abs(v.lineBlockAt(Math.min(pos, v.state.doc.length)).top - v.scrollDOM.scrollTop) > v.scrollDOM.clientHeight;
    }
    const el = doc.rendered.elementAt(pos);
    if (!el) return true;
    return Math.abs(el.getBoundingClientRect().top - doc.rendered.el.getBoundingClientRect().top) > doc.rendered.el.clientHeight;
  };
  const frames = (n: number) => new Promise<void>((r) => (function tick(i: number) { i <= 0 ? r() : requestAnimationFrame(() => tick(i - 1)); })(n));
  /** Scrolls the views of `doc` to the heading (or footnote) with this id. */
  const jumpToAnchor = (doc: Doc, id: string): boolean => {
    doc.rendered.renderNow();
    const el = doc.rendered.elementById(id);
    if (!el) return false;
    panes?.jumpTo(doc, Number(el.dataset.from ?? 0));
    return true;
  };
  const follow = (doc: Doc, href: string) =>
    void followLink(href, doc.path, {
      jumpToAnchor(id) {
        const before = here();
        const ok = jumpToAnchor(doc, id);
        if (ok) pushNav(before);
        return ok;
      },
      async openMarkdown(path, anchor) {
        const before = here();
        const target = await ws.open(path);
        if (!target) return false;
        if (target.id !== before?.tabId || anchor) pushNav(before);
        if (anchor) {
          // The tab switch restores its own scroll position in the next frame: jump after it.
          await frames(2);
          if (!jumpToAnchor(target, anchor)) layout.setStatus(`No heading #${anchor} in ${target.title}`);
        }
        return true;
      },
      openUrl: (u) => opener.openUrl(u),
      openPath: (p) => opener.openPath(p),
      exists: async (p) => (await host.stat(p).catch(() => null)) !== null,
      hint: (t) => layout.setStatus(t),
      log: (m) => log.warn(m),
    });

  const ws: Workspace = new Workspace({
    host,
    followLink: follow,
    attachRendered(doc) {
      doc.rendered.el.dataset.widthMode = settings.get("content.widthMode");
      doc.rich = new RichContent(doc.rendered, {
        host,
        docPath: () => doc.path,
        followLink: (href) => follow(doc, href),
        toggleTask(from) {
          const change = taskToggleChange(doc.view.state, from, doc.tasks);
          if (!change) return false;
          doc.view.dispatch({ changes: change, userEvent: "input.toggle-task" });
          return true;
        },
        // Leaving a link clears only the link address, never an unrelated message shown meanwhile.
        hoverLink: (href) => {
          if (href !== null) {
            hoveredHref = href;
            layout.setStatus(href);
          } else if (hoveredHref !== null) {
            if (layout.status.textContent === hoveredHref) layout.setStatus("");
            hoveredHref = null;
          }
        },
        undo(redoIt) {
          (redoIt ? redo : undo)(doc.view);
        },
      });
      // The chevron left of a rendered heading (drawn by CSS outside the heading's box) folds its section.
      doc.rendered.el.addEventListener("click", (e) => {
        const h = (e.target as Element | null)?.closest?.("h1,h2,h3,h4,h5,h6") as HTMLElement | null;
        if (!h || h.parentElement !== doc.rendered.doc || e.clientX >= h.getBoundingClientRect().left) return;
        if (toggleSectionOfHeading(doc.view, Number(h.dataset.from))) e.preventDefault();
      });
    },
    drafts: { get: (k) => host.draftGet(k), set: (k, v) => host.draftSet(k, v), remove: (k) => host.draftRemove(k) },
    session: sessionStorage,
    hint: (t) => layout.setStatus(t),
    notify: (t) => layout.notify(t),
    overrides,
    defaultMode: () => {
      const m = settings.get("defaultMode");
      return m === "last" ? (state.lastMode ?? "rendered") : m;
    },
    modeChosen: (m) => state.setLastMode(m),
    recentFile: (p) => state.setRecent(addRecent(state.recent, p, settings.get("recent.max"))),
    fileOpened: (p) => void files?.then((f) => f.opened(p)),
    persistSession: (s) => state.setSession(persistableSession(s)),
    editorOptions: () => ({ lineNumbers: settings.get("editor.lineNumbers") }),
    async confirmClose(doc, othersDirty): Promise<CloseChoice> {
      const buttons: { id: CloseChoice; label: string; primary?: boolean }[] = [{ id: "save", label: "Save", primary: true }];
      if (othersDirty > 0) buttons.push({ id: "saveAll", label: "Save all" });
      buttons.push({ id: "discard", label: "Don't save" }, { id: "cancel", label: "Cancel" });
      return showDialog<CloseChoice>({
        title: "Unsaved changes",
        message: `Save changes to ${doc.title}?`,
        buttons,
        cancelId: "cancel",
      });
    },
  });

  mountTabs(layout.tabs, ws);
  mountViews(layout, ws, host);
  // Autosave (S17, FR-FILE-09), off by default: its code loads when it is switched on.
  let autosave: Promise<unknown> | null = null;
  const startAutosave = () => {
    if (autosave || settings.get("autosave") === "off") return;
    autosave = import("./core/autosave").then(({ autosaveFor }) => autosaveFor(ws, settings));
  };
  startAutosave();
  settings.onChange("autosave", startAutosave);
  // Spell checking (S17, FR-EDIT-09), off by default: its code loads when it is switched on; new tabs get it as they open.
  let spelling = false;
  const applySpelling = () => {
    const on = settings.get("editor.spellcheck");
    if (!on && !spelling) return;
    spelling = true;
    void import("./editor/spelling").then(({ setSpellcheck }) => {
      for (const d of ws.docs) setSpellcheck(d.view, settings.get("editor.spellcheck"), spellSlot);
    });
  };
  applySpelling();
  ws.onChange(applySpelling);
  settings.onChange("editor.spellcheck", applySpelling);

  // ---- commands (a dialog freezes them all: they are disabled while it shows)
  const idle = () => !isDialogOpen();
  const hasDoc = () => idle() && !!ws.active;
  commands.register({ id: "file.new", label: "New", shortcut: "Mod-n", enabled: idle, run: () => void ws.newDoc() });
  commands.register({ id: "file.open", label: "Open…", shortcut: "Mod-o", enabled: idle, run: () => ws.openDialog() });
  commands.register({
    id: "file.openFolder",
    label: "Open folder…",
    enabled: idle,
    async run() {
      const picked = overrides?.nextFolderPath ?? (await host.pickFolder());
      if (overrides) overrides.nextFolderPath = null;
      if (picked !== null) await openFolder(picked);
    },
  });
  commands.register({ id: "file.closeFolder", label: "Close folder", enabled: () => idle() && state.folder !== null, run: async () => (await loadFiles()).closeFolder() });
  commands.register({ id: "file.save", label: "Save", shortcut: "Mod-s", enabled: hasDoc, run: async () => void (await ws.save()) });
  commands.register({ id: "file.saveAs", label: "Save as…", shortcut: "Mod-Shift-s", enabled: hasDoc, run: async () => void (await ws.saveAs()) });
  // ---- print and PDF export (S11)
  const printing = mountPrinting({
    ws,
    settings,
    state,
    host,
    layout,
    isDark: () => theme.effective() === "dark",
    openPath: (p) => opener.openPath(p),
    revealPath: (p) => opener.revealPath(p),
    overrides,
  });
  commands.register({ id: "file.print", label: "Print…", shortcut: "Mod-p", enabled: hasDoc, run: () => printing.print() });
  // ---- one diagram: zoom view and SVG / PNG export (S14)
  setDiagramDeps({ host, ws, layout, overrides });
  commands.register({ id: "file.exportPdf", label: "Export to PDF…", enabled: hasDoc, run: () => printing.exportPdf() });
  commands.register({ id: "file.exportHtml", label: "Export to HTML…", enabled: hasDoc, run: () => printing.exportHtml() });
  // Shows the saved file of the active tab in the file manager, selected (S17, S11-02).
  commands.register({
    id: "file.showInFolder",
    label: "Show in folder",
    enabled: () => hasDoc() && !!ws.active?.path,
    run: () => {
      const p = ws.active?.path;
      if (p) void opener.revealPath(p).catch((e) => log.warn(`reveal ${p}: ${e}`));
    },
  });
  commands.register({ id: "tab.close", label: "Close tab", shortcut: "Mod-w", altShortcuts: ["Mod-F4"], enabled: hasDoc, run: () => void ws.closeActive() });
  commands.register({ id: "tab.closeAll", label: "Close all tabs", enabled: hasDoc, run: () => void ws.closeAll() });
  commands.register({ id: "tab.closeOthers", label: "Close other tabs", enabled: () => idle() && ws.docs.length > 1, run: () => void ws.closeOthers() });
  const multi = () => idle() && ws.docs.length > 1;
  commands.register({ id: "tab.next", label: "Next tab", shortcut: "Mod-Tab", altShortcuts: ["Mod-PageDown"], enabled: multi, run: () => ws.cycle(1) });
  commands.register({ id: "tab.prev", label: "Previous tab", shortcut: "Mod-Shift-Tab", altShortcuts: ["Mod-PageUp"], enabled: multi, run: () => ws.cycle(-1) });
  // ---- editing: find, replace, go to line, undo/redo (S03)
  const activeView = () => ws.active?.view ?? null;
  const goto = mountGotoLine(layout.dock, activeView, () => find.close(false));
  // One bar, two backends: Rendered searches the rendered text, Source the source, Split the side that had the focus last (S11).
  const sourceFind = new SourceFindBackend(activeView);
  let focusSide: FindSide = "source";
  const findSide = (): FindSide => {
    const m = ws.active?.mode;
    return m === "rendered" ? "rendered" : m === "split" ? focusSide : "source";
  };
  const renderedFind = new RenderedFindBackend({
    view: () => (ws.active && showsRendered(ws.active.mode) ? ws.active.rendered : null),
    reveal: (pos) => void (ws.active && revealPosition(ws.active.view, pos)),
    source: sourceFind,
    showInSplit(from) {
      const d = ws.active;
      if (!d) return;
      ws.setMode(d, "split");
      requestAnimationFrame(() => {
        panes?.jumpTo(d, from);
        d.view.focus();
      });
    },
    hint: (t) => layout.setStatus(t, 4000),
  });
  const find = mountFindBar(layout.dock, {
    backend: new FindRouter({ source: sourceFind, rendered: renderedFind }, findSide),
    selectedText() {
      const d = ws.active;
      if (d && findSide() === "rendered") {
        // The text selected in the rendered view (a single line).
        const sel = getSelection();
        if (!sel || sel.isCollapsed || !sel.anchorNode || !d.rendered.el.contains(sel.anchorNode)) return null;
        const t = sel.toString();
        return t.length <= 300 && !/[\r\n]/.test(t) ? t : null;
      }
      const v = activeView();
      if (!v) return null;
      const { from, to } = v.state.selection.main;
      if (from === to || to - from > 300) return null;
      const text = v.state.sliceDoc(from, to);
      return text.includes(String.fromCharCode(10)) || text.includes(String.fromCharCode(13)) ? null : text;
    },
    focusEditor() {
      const d = ws.active;
      if (!d) return;
      if (findSide() === "rendered") d.rendered.el.focus({ preventScroll: true });
      else d.view.focus();
    },
    setStatus: (t) => layout.setStatus(t),
    onOpen: () => goto.close(false),
    // Search all open tabs (S17, FR-SEARCH-02): a picked match is selected in its tab and both views go there.
    allTabs: {
      docs: () => ws.docs.map((d) => ({ id: d.id, title: d.title, state: d.view.state })),
      activeId: () => ws.activeId,
      async pick({ docId, from, to }) {
        const d = ws.docs.find((x) => x.id === docId);
        if (!d) return;
        const before = here();
        const switching = d !== ws.active;
        if (switching) {
          ws.activate(d.id);
          await frames(2); // the tab switch restores its own scroll position in the next frame: jump after it
        }
        if (switching || farJump(d, from)) pushNav(before);
        if (to <= d.view.state.doc.length) d.view.dispatch({ selection: { anchor: from, head: to } }); // the text may have changed since the search
        panes?.jumpTo(d, from, { flash: true });
      },
    },
  });
  ws.onChange(() => find.refreshAll());
  let lastActive: string | null = null;
  let lastFindMode: Mode | null = null;
  ws.onChange(() => {
    const mode = ws.active?.mode ?? null;
    const modeChanged = mode !== lastFindMode;
    lastFindMode = mode;
    if (ws.activeId === lastActive) {
      // The mode of the tab changed (the views are not arranged yet: retarget after the panes followed).
      if (modeChanged && find.isOpen) queueMicrotask(() => find.retarget());
      return;
    }
    lastActive = ws.activeId;
    goto.close(false);
    if (ws.active) queueMicrotask(() => find.retarget());
    else find.close(false);
  });
  // Split: the side that had the focus last is searched.
  document.addEventListener("focusin", (e) => {
    const t = e.target as Element | null;
    const side: FindSide | null = t?.closest?.("#pane-rendered") ? "rendered" : t?.closest?.("#pane-source") ? "source" : null;
    if (!side || side === focusSide) return;
    focusSide = side;
    if (find.isOpen && ws.active?.mode === "split") find.retarget();
  });
  commands.register({ id: "find.open", label: "Find", shortcut: "Mod-f", enabled: hasDoc, run: () => find.open() });
  commands.register({ id: "find.allTabs", label: "Find in all tabs", shortcut: "Mod-Shift-f", enabled: hasDoc, run: () => find.open({ allTabs: true }) });
  commands.register({ id: "find.replace", label: "Replace", shortcut: "Mod-h", enabled: hasDoc, run: () => find.open({ replace: true }) });
  commands.register({ id: "find.next", label: "Find next", shortcut: "F3", enabled: hasDoc, run: () => find.next() });
  commands.register({ id: "find.prev", label: "Find previous", shortcut: "Shift-F3", enabled: hasDoc, run: () => find.prev() });
  commands.register({ id: "edit.goToLine", label: "Go to line", shortcut: "Mod-g", enabled: hasDoc, run: () => goto.open() });
  // No shortcuts on undo/redo: CodeMirror owns Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z while the
  // editor has focus, and a global shortcut would hijack them in the find bar's own fields.
  commands.register({ id: "edit.undo", label: "Undo", enabled: hasDoc, run: () => { const v = activeView(); if (v) { undo(v); v.focus(); } } });
  commands.register({ id: "edit.redo", label: "Redo", enabled: hasDoc, run: () => { const v = activeView(); if (v) { redo(v); v.focus(); } } });
  commands.register({ id: "app.about", label: "About MdTiger", run: () => about.open() });
  commands.register({ id: "palette.open", label: "Command palette", shortcut: "Mod-Shift-p", altShortcuts: ["F1"], run: () => palette.toggle() });
  commands.register({ id: "settings.open", label: "Settings", shortcut: "Mod-,", run: () => settingsPanel.toggle() });
  /** Opens a file or folder of the app's profile; a failure is logged and shown as a hint, never thrown (NFR-11). */
  const openProfilePath = async (what: string, get: () => Promise<string>) => {
    try {
      await opener.openPath(await get());
    } catch (e) {
      log.warn(`cannot open ${what}: ${e}`);
      layout.setStatus(`Cannot open the ${what}`);
    }
  };
  commands.register({ id: "settings.openFile", label: "Open settings file", run: () => openProfilePath("settings file", () => host.settingsPath()) });
  commands.register({ id: "app.openLogFolder", label: "Open log folder", run: () => openProfilePath("log folder", () => host.logDir()) });
  commands.register({
    id: "file.recent.clear",
    label: "Clear recent files",
    run: () => state.setRecent([]),
  });
  // Cut, copy, paste and select all on what has the focus: the editor, the rendered view or a text field (context menu, palette).
  // Rich paste, pasted images and Copy as rich text (S15).
  const clip = mountClipboard({
    host,
    editor: () => (ws.active && ws.active.mode !== "rendered" ? ws.active.view : null),
    rendered: () => (ws.active && showsRendered(ws.active.mode) ? ws.active.rendered.el : null),
    docPath: () => ws.active?.path ?? null,
    hint: (t) => layout.setStatus(t),
  });
  const edit = editActions({ view: activeView, rendered: () => ws.active?.rendered.el ?? null, hint: (t) => layout.setStatus(t), clipboardText: () => host.clipboardText(), pasteRich: (v) => clip.pasteRich(v) });
  commands.register({ id: "edit.cut", label: "Cut", run: () => edit.cut() });
  commands.register({ id: "edit.copy", label: "Copy", run: () => edit.copy() });
  commands.register({ id: "edit.copyRich", label: "Copy as rich text", run: () => void clip.copyRich() });
  commands.register({ id: "edit.paste", label: "Paste", run: () => void edit.paste() });
  commands.register({ id: "edit.pastePlain", label: "Paste as plain text", shortcut: "Mod-Shift-v", run: () => void edit.paste({ plain: true }) });
  commands.register({ id: "edit.selectAll", label: "Select all", run: () => edit.selectAll() });
  commands.attach(document);

  // ---- themes, styles, width mode, zoom (S08): commands first, the toolbar group is mounted after the formatting group
  /** Runs `change` and keeps the block at the top of the rendered view at the top (the text re-flows). */
  const keepReadingPosition = (change: () => void) => {
    const d = ws.active;
    const view = d && showsRendered(d.mode) ? d.rendered : null;
    const pos = view ? view.topSourcePos() : 0;
    const anchor = view?.elementAt(pos) ?? null;
    const paneTop = () => view!.el.getBoundingClientRect().top;
    const offset = anchor ? anchor.getBoundingClientRect().top - paneTop() : 0;
    change();
    if (!view) return;
    // The block that was at the top stays exactly where it was on screen.
    const again = view.elementAt(pos);
    if (again && anchor) view.el.scrollTop += again.getBoundingClientRect().top - paneTop() - offset;
  };
  const setTheme = (t: ThemeSetting) => () => settings.set("theme", t);
  commands.register({ id: "theme.light", label: "Light theme", run: setTheme("light") });
  commands.register({ id: "theme.dark", label: "Dark theme", run: setTheme("dark") });
  commands.register({ id: "theme.system", label: "Follow system theme", run: setTheme("system") });
  const setWidthMode = (m: WidthModeSetting) => keepReadingPosition(() => settings.set("content.widthMode", m));
  for (const w of WIDTH_INFO) commands.register({ id: w.command, label: w.label, run: () => setWidthMode(w.mode) });
  commands.register({
    id: "view.width.cycle",
    label: "Cycle rendered width",
    run: () => setWidthMode(WIDTH_INFO[(WIDTH_INFO.findIndex((w) => w.mode === settings.get("content.widthMode")) + 1) % WIDTH_INFO.length].mode),
  });
  const applyWidthMode = () => {
    for (const d of ws.docs) d.rendered.el.dataset.widthMode = settings.get("content.widthMode");
  };
  settings.onChange("content.widthMode", applyWidthMode);
  const setStyle = (id: string) => () => settings.set("style", id);
  for (const s of ["github", "document", "compact"]) commands.register({ id: `style.${s}`, label: `Rendering style: ${s}`, run: setStyle(s) });
  commands.register({
    id: "style.openFolder",
    label: "Open styles folder",
    run: () => openProfilePath("styles folder", () => host.stylesDir()),
  });
  appearance.onMissing((name) => layout.setStatus(`Style ${name} not found, using GitHub`));
  theme.onApplied(() => {
    for (const d of ws.docs) d.rich?.rerenderDiagrams(); // FR-MERMAID-04
    void loadedLiveModule()?.then((m) => m.rerenderLiveDiagrams()); // and in Live (S18)
  });
  // Zoom: Ctrl+Plus / Minus / 0 by typed character (Hungarian layout), numpad keys, Ctrl+wheel.
  const setZoom = (n: number) => {
    const z = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, n));
    keepReadingPosition(() => settings.set("zoom", z));
    layout.setStatus(`Zoom ${z}%`, 1500);
  };
  commands.register({ id: "view.zoomIn", label: "Zoom in", run: () => setZoom(stepZoom(settings.get("zoom"), 1)) });
  commands.register({ id: "view.zoomOut", label: "Zoom out", run: () => setZoom(stepZoom(settings.get("zoom"), -1)) });
  commands.register({ id: "view.zoomReset", label: "Reset zoom", run: () => setZoom(100) });
  document.addEventListener(
    "keydown",
    (e) => {
      const action = e.isComposing ? null : zoomKeyAction(e);
      if (!action) return;
      e.preventDefault();
      e.stopPropagation(); // before the command dispatcher: Ctrl+Shift+3 is "+" on a Hungarian layout (headings are Alt+digit)
      void commands.run(action === "in" ? "view.zoomIn" : action === "out" ? "view.zoomOut" : "view.zoomReset");
    },
    true,
  );
  document.addEventListener(
    "wheel",
    (e) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      void commands.run(e.deltaY < 0 ? "view.zoomIn" : "view.zoomOut");
    },
    { passive: false, capture: true },
  );

  // ---- palette, settings panel, About, default-app prompt (S09)
  const about = mountAbout({ host, openUrl: (u) => opener.openUrl(u), openPath: (p) => opener.openPath(p) });
  // ---- TeX math help (S13, FR-MD-09); the math autocomplete opens it from its last row. Both, and MathJax, load lazily.
  const typesetMath = (tex: string, display: boolean) => import("./render/math").then((m) => m.typeset(tex, display));
  let mathHelp: Promise<MathHelp> | null = null;
  const mathHelpPanel = () =>
    (mathHelp ??= import("./ui/mathHelp").then((m) =>
      m.mountMathHelp({
        parent: layout.root.querySelector<HTMLElement>("#main")!,
        insertTarget: () => (ws.active && ws.active.mode !== "rendered" ? ws.active.view : null),
        typeset: typesetMath,
        copy: copyPlain,
        setStatus: (t) => layout.setStatus(t),
      }),
    ));
  setMathCompletionHooks({ typeset: typesetMath, openHelp: (q) => void mathHelpPanel().then((h) => h.open(q)) });
  commands.register({ id: "help.math", label: "TeX math help", run: async () => (await mathHelpPanel()).toggle() });
  const palette = mountPalette({ registry: commands, recent: () => state.recentCommands, remember: (ids) => state.setRecentCommands(ids) });
  const defaultApp = mountDefaultAppPrompt({ host, settings, layout });
  const settingsPanel = mountSettingsPanel({
    settings,
    registry: commands,
    appearance,
    host,
    openPath: (p) => opener.openPath(p),
    setWidthMode,
    setZoom,
    makeDefault: () => defaultApp.makeDefault(),
    clearRecent: () => state.setRecent([]),
  });
  settings.onChange("recent.max", (n) => state.setRecent(cleanRecent(state.recent, n)));
  // Line numbers apply to the open tabs at once.
  settings.onChange("editor.lineNumbers", (on) => {
    for (const d of ws.docs) setLineNumbers(d.view, on);
  });

  let styleChoices = await appearance.styles();
  /** Recent files that no longer exist (found when the menu opens; they are shown greyed). */
  const missingRecent = new Set<string>();
  const refreshStyles = async () => {
    styleChoices = await appearance.styles();
    missingRecent.clear();
    await Promise.all(
      state.recent.map(async (p) => {
        if ((await host.stat(p).catch(() => null)) === null) missingRecent.add(p);
      }),
    );
  };
  const recentItems = (): MenuItem[] => {
    const items: MenuItem[] = state.recent.map((p, i) => {
      const gone = missingRecent.has(p);
      const dir = p.slice(0, Math.max(0, Math.max(p.lastIndexOf("\\"), p.lastIndexOf("/"))));
      return {
        key: `recent-${i}`,
        label: fileName(p),
        title: p,
        detail: dir,
        missing: gone,
        section: i === 0 ? "Open recent" : undefined,
        run: () => {
          if (missingRecent.has(p) || gone) {
            state.setRecent(removeRecent(state.recent, p));
            layout.setStatus(`File not found, removed from the recent list: ${fileName(p)}`);
          } else void ws.open(p);
        },
      };
    });
    if (!items.length) return [{ key: "recent-none", label: "No recent files", disabled: true, section: "Open recent" }];
    items.push({ command: "file.recent.clear", key: "recent-clear", label: "Clear list" });
    return items;
  };
  const THEME_ITEMS = [
    { setting: "light" as const, label: "Light", icon: Sun },
    { setting: "dark" as const, label: "Dark", icon: Moon },
    { setting: "system" as const, label: "Follow system", icon: Monitor },
  ];
  const themeItems = (): MenuItem[] =>
    THEME_ITEMS.map((t, i) => ({ command: `theme.${t.setting}`, key: t.setting, label: t.label, checked: settings.get("theme") === t.setting, section: i === 0 ? "Theme" : undefined }));
  const viewItems = (withTheme = true): MenuItem[] => [
    ...(withTheme ? themeItems() : []),
    ...styleChoices.map((s, i) => ({
      key: `style-${s.id}`,
      label: s.label,
      run: () => settings.set("style", s.id),
      checked: appearance.current() === s.id,
      section: i === 0 ? "Rendering style" : undefined,
    })),
    ...WIDTH_INFO.map((w, i) => ({ command: w.command, key: `width-${w.mode}`, checked: settings.get("content.widthMode") === w.mode, section: i === 0 ? "Rendered width" : undefined })),
    { command: "style.openFolder", key: "open-styles", label: "Open styles folder", separator: true },
  ];

  createMenu(layout.toolbar, commands, () => [
    { command: "file.new" },
    { command: "file.open" },
    { command: "file.openFolder" },
    { command: "file.closeFolder" },
    { command: "file.save", separator: true },
    { command: "file.saveAs" },
    { command: "file.print", separator: true },
    { command: "file.exportPdf" },
    { command: "file.exportHtml" },
    { command: "file.showInFolder" },
    { command: "tab.close", separator: true },
    { command: "tab.closeOthers" },
    { command: "tab.closeAll" },
    ...recentItems(),
    ...viewItems(),
    { command: "settings.open", separator: true },
    { command: "palette.open" },
    { command: "help.math" },
    { command: "app.about" },
  ], { id: "app-menu", label: "Menu", beforeOpen: refreshStyles });

  // ---- Back and Forward through link jumps and opened documents (S11, FR-LINK-03)
  // Steps queue up: a second Alt+Left while the first is still arriving goes one step further back.
  let navChain: Promise<void> = Promise.resolve();
  const goNow = async (dir: "back" | "forward") => {
    const cur = here();
    if (!cur) return;
    nav.prune((e) => e.path !== null || ws.docs.some((d) => d.id === e.tabId)); // an untitled tab that was closed is gone
    try {
      const e = dir === "back" ? nav.back(cur) : nav.forward(cur);
      if (!e) return;
      const doc = ws.docs.find((d) => d.id === e.tabId) ?? (e.path ? await ws.open(e.path) : null);
      if (!doc) return;
      ws.activate(doc.id);
      await frames(2); // the tab switch restores its own scroll position in the next frame: jump after it
      panes?.jumpTo(doc, e.sourcePos);
    } finally {
      syncNavButtons();
    }
  };
  const go = (dir: "back" | "forward"): Promise<void> => (navChain = navChain.then(() => goNow(dir)).catch((e) => log.warn(`history step failed: ${e}`)));
  commands.register({ id: "nav.back", label: "Back", shortcut: "Alt-ArrowLeft", enabled: () => hasDoc() && nav.canBack, run: () => go("back") });
  commands.register({ id: "nav.forward", label: "Forward", shortcut: "Alt-ArrowRight", enabled: () => hasDoc() && nav.canForward, run: () => go("forward") });
  const navButton = (id: string, label: string, icon: IconNode, command: string) => {
    const b = document.createElement("button");
    b.type = "button";
    b.id = id;
    b.className = "icon-button";
    b.setAttribute("aria-label", label);
    b.append(lucideElement(icon, { width: 16, height: 16 }));
    b.addEventListener("click", () => void commands.run(command));
    return b;
  };
  const navBack = navButton("nav-back", "Back", ArrowLeft, "nav.back");
  const navForward = navButton("nav-forward", "Forward", ArrowRight, "nav.forward");
  layout.toolbar.append(navBack, navForward);
  shortcutTitle(navBack, "Back", "nav.back");
  shortcutTitle(navForward, "Forward", "nav.forward");
  syncNavButtons = () => {
    navBack.disabled = !nav.canBack;
    navForward.disabled = !nav.canForward;
  };
  ws.onChange(syncNavButtons);
  syncNavButtons();
  // Mouse buttons 4 and 5. WebView2 would navigate its own (empty) history on them: the page takes them first.
  // A press of button 4 or 5 fires pointerdown and then mouseup and / or auxclick (which ones depends on the source of
  // the event): the press arms the step, the first of mouseup / auxclick takes it.
  let armed: number | null = null;
  for (const type of ["pointerdown", "mousedown", "mouseup", "auxclick"] as const) {
    document.addEventListener(
      type,
      (e) => {
        if (e.button !== 3 && e.button !== 4) return;
        e.preventDefault();
        if (type === "pointerdown") armed = e.button;
        else if ((type === "mouseup" || type === "auxclick") && armed === e.button) {
          armed = null;
          void commands.run(e.button === 3 ? "nav.back" : "nav.forward");
        }
      },
      true,
    );
  }

  // ---- modes (S04): the switch in the toolbar, the panes it drives, the shortcuts
  const modeSwitch = mountModeSwitch(layout.toolbar, (m) => {
    if (ws.active) ws.setMode(ws.active, m);
  });
  // Live (S18): the source editor with the live-preview decorations; their module loads with the first tab in Live.
  panes = mountPanes(layout, ws, settings, modeSwitch, (doc, on) =>
    void setLivePreview(doc.view, on, () => ({
      host,
      docPath: () => doc.path,
      toggleTask(from) {
        const change = taskToggleChange(doc.view.state, from, doc.tasks);
        if (!change) return false;
        doc.view.dispatch({ changes: change, userEvent: "input.toggle-task" });
        return true;
      },
      followLink: (href) => follow(doc, href),
    })).catch((e) => log.warn(`live preview: ${e}`)),
  );
  // Files changed outside MdTiger (FR-FILE-04): the shell's watcher reports them, the rules are in core/external.ts.
  const external = new ExternalChanges({
    host,
    ws,
    hint: (t) => layout.setStatus(t, 4000),
    topPos: () => panes!.topPos(),
    scrollTo: (doc, pos) => panes!.jumpTo(doc, pos),
  });
  external.start();
  // An outline jump that takes the reader more than one screen away is a history step (S11).
  const outlinePanes: Panes = {
    topPos: () => panes!.topPos(),
    jumpTo(doc, pos, opts) {
      if (doc === ws.active && farJump(doc, pos)) pushNav(here());
      panes!.jumpTo(doc, pos, opts);
    },
  };
  const side = mountSidePanel(layout, settings);
  const outline = mountOutline(side.panes.outline, layout, ws, settings, outlinePanes);
  commands.register({ id: "outline.toggle", label: "Show or hide the outline", shortcut: "Mod-Shift-o", run: () => side.toggleTab("outline") });
  commands.register({ id: "files.toggle", label: "Show or hide the files", shortcut: "Mod-Shift-e", run: () => side.toggleTab("files") });
  commands.register({ id: "panel.toggle", label: "Show or hide the side panel", run: () => side.toggle() });
  // ---- the Files tab (S20, FR-FILE-08): its code loads when the tab is first shown
  const loadFiles = (): Promise<FilesHandle> =>
    (files ??= import("./files/files").then((m) =>
      m.mountFiles({
        pane: side.panes.files,
        host,
        ws,
        settings,
        state,
        async open(path) {
          const before = here();
          const doc = await ws.open(path);
          if (doc && doc.id !== before?.tabId) pushNav(before);
        },
        focusDoc() {
          const d = ws.active;
          if (d?.mode === "rendered") d.rendered.el.focus({ preventScroll: true });
          else d?.view.focus();
        },
        pickFolder: () => void commands.run("file.openFolder"),
      }),
    ));
  const showFiles = () => {
    if (settings.get("outline.visible") && settings.get("panel.tab") === "files") void loadFiles();
  };
  settings.onChange("outline.visible", showFiles);
  settings.onChange("panel.tab", showFiles);
  const openFolder = async (path: string) => {
    side.show("files");
    (await loadFiles()).openFolder(path);
  };
  // Section folding (FR-NAV-09). No default shortcuts: CodeMirror's fold keys need Ctrl+Alt on a Hungarian layout.
  /** Where the reader is: the heading at the top of the rendered view, else the caret. */
  const foldPos = (d: Doc) => (d.mode === "rendered" ? panes!.topPos() : d.view.state.selection.main.head);
  commands.register({ id: "fold.section", label: "Fold section", enabled: hasDoc, run: () => void (ws.active && foldSectionAt(ws.active.view, foldPos(ws.active))) });
  commands.register({ id: "unfold.section", label: "Unfold section", enabled: hasDoc, run: () => void (ws.active && unfoldSectionAt(ws.active.view, foldPos(ws.active))) });
  commands.register({ id: "fold.all", label: "Fold all sections", enabled: hasDoc, run: () => void (ws.active && foldAllSections(ws.active.view)) });
  commands.register({ id: "unfold.all", label: "Unfold all sections", enabled: hasDoc, run: () => void (ws.active && unfoldAllSections(ws.active.view)) });
  // Code blocks: wrap (FR-CODE-05) and line numbers (FR-CODE-06, S16) are the classes code-wrap and code-lineNumbers on <html>.
  for (const k of ["code.wrap", "code.lineNumbers"] as const) {
    const apply = () => document.documentElement.classList.toggle(k.replace(".", "-"), settings.get(k));
    apply();
    settings.onChange(k, apply);
  }
  const setMode = (m: Mode) => () => {
    if (ws.active) ws.setMode(ws.active, m);
  };
  commands.register({ id: "view.rendered", label: "Rendered view", shortcut: "Mod-1", enabled: hasDoc, run: setMode("rendered") });
  commands.register({ id: "view.source", label: "Source view", shortcut: "Mod-2", enabled: hasDoc, run: setMode("source") });
  commands.register({ id: "view.split", label: "Split view", shortcut: "Mod-3", enabled: hasDoc, run: setMode("split") });
  commands.register({ id: "view.live", label: "Live view", shortcut: "Mod-4", enabled: hasDoc, run: setMode("live") });
  commands.register({
    id: "view.toggleSource",
    label: "Toggle Rendered / Source",
    shortcut: "Mod-e",
    enabled: hasDoc,
    run: () => ws.active && ws.setMode(ws.active, ws.active.mode === "source" ? "rendered" : "source"),
  });

  // ---- formatting (S07): commands, shortcuts and the toolbar group after the mode switch
  const textFieldFocused = () => {
    const a = document.activeElement;
    return a instanceof HTMLInputElement || a instanceof HTMLTextAreaElement || a instanceof HTMLSelectElement;
  };
  const formatHost: FormatHost = {
    view: () => ws.active?.view ?? null,
    tasks: () => ws.active?.tasks,
    // Not in Rendered mode (OI-02), never while typing in the find bar or the outline filter, and not inside code (S07-11).
    enabled: (id) =>
      idle() &&
      !formattingBlocker(!!ws.active, ws.active?.mode ?? null) &&
      !textFieldFocused() &&
      !(ws.active && codeBlocker(ws.active.view.state)(id)),
  };
  registerFormatCommands(commands, formatHost);
  const formatToolbar = mountFormatToolbar(layout.toolbar, {
    registry: commands,
    current: () => (ws.active ? { mode: ws.active.mode, state: ws.active.view.state } : null),
    focusEditor: () => ws.active?.view.focus(),
    insertTable(cols, rows) {
      if (formatHost.view() && !formattingBlocker(true, ws.active?.mode ?? null) && !codeBlocker(ws.active!.view.state)("table.insert")) applyFormat(formatHost, (st) => insertTable(st, cols, rows));
    },
  });
  let formatFrame = 0;
  const scheduleFormatSync = () => {
    if (formatFrame) return;
    formatFrame = requestAnimationFrame(() => {
      formatFrame = 0;
      formatToolbar.sync();
    });
  };
  ws.onChange(scheduleFormatSync);
  ws.onSelection(scheduleFormatSync);
  commands.onShortcutsChange(() => formatToolbar.sync());

  // Why a command is unavailable, for the palette's greyed entries.
  const formatWhy = (id: string) => () => {
    const blocked = formattingBlocker(!!ws.active, ws.active?.mode ?? null);
    if (blocked) return blocked;
    return ws.active ? codeBlocker(ws.active.view.state)(id) : null;
  };
  for (const def of FORMAT_COMMANDS) {
    const c = commands.get(def.id);
    if (c) c.whyDisabled = formatWhy(def.id);
  }
  for (const c of commands.list()) {
    c.whyDisabled ??= () => (!ws.active ? "Open a document first" : "Not available now");
  }

  refreshShortcutTitles(); // every command exists now: tooltips that name a shortcut read it from the registry

  // ---- the context menu (FR-APP-07): the built-in one never appears
  mountContextMenu({
    registry: commands,
    doc: () => ws.active,
    follow,
    hint: (t) => layout.setStatus(t),
    debugBuild: await host.isDebugBuild().catch(() => false),
  });

  // ---- the view controls at the right end of the toolbar (S08): width switch, theme menu, view menu
  const viewBar = document.createElement("div");
  viewBar.id = "view-bar";
  layout.toolbar.append(viewBar);
  const widthSwitch = mountWidthSwitch(viewBar, setWidthMode);
  const syncWidthSwitch = () => widthSwitch.sync(settings.get("content.widthMode"), !!ws.active && ws.active.mode !== "source");
  ws.onChange(syncWidthSwitch);
  settings.onChange("content.widthMode", syncWidthSwitch);
  syncWidthSwitch();
  const themeIcon = (): IconNode => THEME_ITEMS.find((t) => t.setting === settings.get("theme"))!.icon;
  const themeMenu = createMenu(viewBar, commands, themeItems, { id: "theme-menu", label: "Theme", icon: themeIcon(), alignRight: true });
  const syncThemeButton = () => {
    const t = THEME_ITEMS.find((i) => i.setting === settings.get("theme"))!;
    themeMenu.setIcon(t.icon);
    themeMenu.button.title = `Theme: ${t.label}`;
    themeMenu.button.dataset.theme = t.setting;
  };
  settings.onChange("theme", syncThemeButton);
  syncThemeButton();
  createMenu(viewBar, commands, () => viewItems(false), {
    id: "view-menu",
    label: "View",
    icon: SlidersHorizontal,
    alignRight: true,
    beforeOpen: refreshStyles,
  });

  // ---- host events: second instance, drag and drop, window close
  const handleHostEvent = (e: HostEvent) => {
    log.info(`host event: ${e.type} ${e.path}`);
    if (e.type === "folder") return void openFolder(e.path);
    // A file named by another launch is opened as asked; a dropped one must be Markdown.
    if (e.type === "open" || isMarkdownPath(e.path)) void ws.open(e.path);
    else layout.setStatus(`Not a Markdown file: ${fileName(e.path)}`);
  };
  host.onEvent(handleHostEvent);
  host.onCloseRequest(async () => {
    const ok = await ws.confirmWindowClose();
    if (ok) {
      for (const d of ws.docs) ws.flushDraft(d); // nothing pending is lost
      await Promise.all([settings.flush(), state.flush()]);
    }
    return ok;
  });

  // Don't lose a pending setting change or draft when the window goes away.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      void settings.flush();
      void state.flush();
      for (const d of ws.docs) if (d.draftTimer) ws.flushDraft(d);
    }
  });

  // Handle for the end-to-end tests and the developer console.
  const handle: Record<string, unknown> = {
    host,
    settings,
    commands,
    layout,
    workspace: ws,
    get docs() {
      return ws.snapshot();
    },
  };
  if (testMode) {
    handle.testHooks = overrides;
    handle.outline = outline;
    handle.files = loadFiles;
    handle.opened = opened;
    handle.state = state;
    handle.palette = palette;
    handle.settingsPanel = settingsPanel;
    handle.theme = theme;
    handle.appearance = appearance;
    handle.mermaidLoaded = mermaidLoaded;
    // Simulates a host event (a drop or a second instance) without the OS.
    handle.emitHostEvent = handleHostEvent;
    handle.external = external;
    handle.printing = printing;
    handle.nav = nav;
    // Pretends the machine slept for `ms`: the next tick of the resume detector sees the gap.
    handle.simulateResume = (ms = 60000) => {
      clockSkew += ms;
      return resume.tick();
    };
  }
  (window as unknown as { __mdtiger: unknown }).__mdtiger = handle;

  // ---- what to open: the tabs of this page's previous life (renderer
  // restart), else the command-line files; the last one is active.
  if (!(await ws.restoreSession())) {
    if (!settings.get("session.reopen")) state.setFolder(null); // the opened folder belongs to the last session
    const files = await host.initialFiles().catch((e) => {
      log.error(`cannot read the command-line files: ${e}`);
      return [] as string[];
    });
    if (files.length) await ws.openMany(files);
    // No files asked for: the tabs of the last session come back (FR-FILE-07), if the user wants that.
    else if (settings.get("session.reopen") && state.session) await ws.restorePersisted(state.session);
    const folder = await host.initialFolder().catch(() => null);
    if (folder !== null) void openFolder(folder);
  }
  showFiles();

  // ---- settings.json edited on disk applies live (FR-APP-02): the shell's file watcher reports it (S10; it was polled before)
  let settingsMtime = await host.settingsMtime().catch(() => null);
  const checkSettings = async (): Promise<void> => {
    if (settings.savePending) {
      setTimeout(() => void checkSettings(), 300); // a change of ours is about to be written: look afterwards
      return;
    }
    const m = await host.settingsMtime().catch(() => null);
    if (m === null || m === settingsMtime) return;
    settingsMtime = m;
    const stored = await host.settingsRead({ reload: true }).catch(() => null);
    if (stored) settings.reload(stored);
  };
  const settingsPath = await host.settingsPath().catch(() => "");
  if (settingsPath) {
    host.onFileEvent((e) => {
      if (e.path.toLowerCase() === settingsPath.toLowerCase()) void checkSettings();
    });
    await host.watchFile(settingsPath).catch((e) => log.warn(`watch: cannot watch settings.json: ${e}`));
  }

  // ---- resume from sleep and network changes (NFR-10): re-check the files, re-arm the watchers, retry failed images
  const retryImages = () => {
    for (const d of ws.docs) d.rich?.images.retryFailed();
  };
  const onResumed = async (gapMs: number) => {
    log.info(`resume detected (timer gap ${Math.round(gapMs / 1000)} s): re-checking ${ws.docs.length} tab(s)`);
    await external.recheckAll();
    await appearance.recheck();
    void files?.then((f) => f.refresh());
    await checkSettings();
    retryImages();
  };
  let clockSkew = 0;
  const resume = new ResumeDetector(() => Date.now() + clockSkew, (gap) => void onResumed(gap));
  resume.start();
  window.addEventListener("online", () => {
    log.info("network is back: retrying failed images");
    retryImages();
  });
  setTimeout(() => void defaultApp.check(), DEFAULT_APP_DELAY_MS);

  // "Ready" = first frame painted: two animation frames.
  requestAnimationFrame(() =>
    requestAnimationFrame(() => host.ready({ msSinceNavigation: performance.now() })),
  );
}

main().catch((e) => {
  log.error(`startup failed: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
});
