import type { Host } from "./host";

const SETTINGS_KEY = "mdtiger.settings";

// Development host: runs in a normal browser against the Vite dev server,
// which serves tests/fixtures. Saving stays in memory; settings go to
// localStorage. The Files tree lists tests/fixtures through a small endpoint of
// the dev server (vite.config.ts); "" is that folder.
export function createBrowserHost(): Host {
  const written = new Map<string, string>();
  let watched: string[] = [];
  return {
    name: "browser",
    async initialFiles() {
      const q = new URLSearchParams(location.search).get("file");
      return q ? [q] : [];
    },
    async initialFolder() {
      return new URLSearchParams(location.search).get("folder");
    },
    async listDir(path) {
      const r = await fetch(`./__list?dir=${encodeURIComponent(path)}`);
      if (!r.ok) throw new Error(await r.text());
      return r.json();
    },
    // No dialog here: always the sample folder.
    async pickFolder() {
      return "tree";
    },
    async watchDirs(paths) {
      watched = paths;
    },
    onDirEvent(handler) {
      setInterval(() => watched.forEach(handler), 2000);
    },
    async readFile(path) {
      if (written.has(path)) return { text: written.get(path)!, bom: false, lossy: false, mtime: Date.now() };
      const r = await fetch("./" + path.replace(/\\/g, "/"));
      if (!r.ok) throw new Error(`HTTP ${r.status} for ${path}`);
      const buf = new Uint8Array(await r.arrayBuffer());
      const bom = buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf;
      const text = new TextDecoder().decode(bom ? buf.subarray(3) : buf);
      return { text, bom, lossy: false, mtime: Date.now() };
    },
    async writeFile(path, text) {
      written.set(path, text);
      return { mtime: Date.now() };
    },
    async stat() {
      return { mtime: 0 };
    },
    async pickFiles() {
      return [];
    },
    async pickSavePath() {
      return null;
    },
    async pickPdfPath() {
      return null;
    },
    async exportPdf() {
      throw new Error("PDF export needs the desktop app");
    },
    async print() {
      window.print();
    },
    async pickExportPath() {
      return null;
    },
    async writeBytes() {
      throw new Error("Saving files needs the desktop app");
    },
    setTitle(title) {
      document.title = title;
    },
    async testMode() {
      return false;
    },
    onCloseRequest() {},
    async draftGet(key) {
      return localStorage.getItem(key);
    },
    async draftSet(key, value) {
      localStorage.setItem(key, value);
    },
    async draftRemove(key) {
      localStorage.removeItem(key);
    },
    onEvent() {},
    async settingsRead() {
      try {
        const raw = localStorage.getItem(SETTINGS_KEY);
        const v = raw ? JSON.parse(raw) : null;
        return v && typeof v === "object" && !Array.isArray(v) ? v : null;
      } catch {
        return null;
      }
    },
    async settingsWrite(settings) {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings, null, 2));
    },
    async watchFile() {},
    async unwatchFile() {},
    async watchRearm() {},
    onFileEvent() {},
    async settingsMtime() {
      return null;
    },
    async settingsPath() {
      return "";
    },
    async stateRead() {
      try {
        const v = JSON.parse(localStorage.getItem("mdtiger.state") ?? "null");
        return v && typeof v === "object" && !Array.isArray(v) ? v : null;
      } catch {
        return null;
      }
    },
    async stateWrite(state) {
      localStorage.setItem("mdtiger.state", JSON.stringify(state));
    },
    async clipboardText() {
      return navigator.clipboard.readText();
    },
    async clipboardHtml() {
      return "";
    },
    async clipboardSaveImage() {
      return null;
    },
    async saveImage() {
      throw new Error("saving pasted images needs the desktop app");
    },
    async isDebugBuild() {
      return true;
    },
    async logDir() {
      return "";
    },
    async defaultAppStatus() {
      return { isDefault: true, currentProgId: null };
    },
    async openDefaultAppsSettings() {},
    ready(info) {
      console.info(`[mdtiger] ready after ${info.msSinceNavigation.toFixed(0)} ms`);
    },
    fileUrl: (path) => "./" + path.replace(/\\/g, "/"),
    async openUrl(url) {
      window.open(url, "_blank", "noopener");
    },
    async openPath() {},
    async revealPath() {},
    setWindowTheme() {},
    async stylesDir() {
      return "";
    },
    async stylesList() {
      return [];
    },
    async styleRead() {
      return null;
    },
    log(level, message) {
      console[level](`[mdtiger] ${message}`);
    },
  };
}
