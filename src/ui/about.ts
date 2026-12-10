// About MdTiger (§3.9): icon, version, licence, the GitHub repository, the WebView2 version, the log folder.

import type { Host } from "../host/host";
import { holdOverlay } from "./dialog";
import logoUrl from "./logo.png";

export const REPO_URL = "https://github.com/laszloban/MdTiger";

/** The WebView2 runtime version, from the user agent (`Edg/<version>`); null if it is not there. */
export function webViewVersion(userAgent = navigator.userAgent): string | null {
  return /\bEdg\/([\d.]+)/.exec(userAgent)?.[1] ?? null;
}

export interface AboutDeps {
  host: Pick<Host, "logDir">;
  openUrl(url: string): Promise<void>;
  openPath(path: string): Promise<void>;
}

export function mountAbout(deps: AboutDeps): { open(): void; close(): void; isOpen(): boolean } {
  let overlay: HTMLElement | null = null;
  let release: (() => void) | null = null;
  let previousFocus: HTMLElement | null = null;

  const close = () => {
    if (!overlay) return;
    document.removeEventListener("keydown", onKey, true);
    overlay.remove();
    overlay = null;
    release?.();
    release = null;
    previousFocus?.focus?.();
    previousFocus = null;
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === "Tab") {
      const items = [...(overlay?.querySelectorAll<HTMLElement>("button") ?? [])];
      if (!items.length) return;
      e.preventDefault();
      const i = items.indexOf(document.activeElement as HTMLElement);
      items[(i + (e.shiftKey ? -1 : 1) + items.length) % items.length].focus();
    } else if (e.ctrlKey || e.metaKey) e.stopPropagation();
  };

  const link = (id: string, text: string, run: () => void) => {
    const b = document.createElement("button");
    b.type = "button";
    b.id = id;
    b.className = "link-button";
    b.textContent = text;
    b.addEventListener("click", run);
    return b;
  };

  const open = () => {
    if (overlay) return;
    previousFocus = document.activeElement as HTMLElement | null;
    release = holdOverlay();
    overlay = document.createElement("div");
    overlay.id = "about-overlay";
    const box = document.createElement("div");
    box.id = "about";
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-modal", "true");
    box.setAttribute("aria-labelledby", "about-title");
    const logo = document.createElement("img");
    logo.src = logoUrl;
    logo.alt = "";
    logo.width = 72;
    logo.height = 72;
    const title = document.createElement("h2");
    title.id = "about-title";
    title.textContent = "MdTiger";
    const line = (id: string, text: string) => {
      const p = document.createElement("p");
      p.id = id;
      p.textContent = text;
      return p;
    };
    const wv = webViewVersion();
    const links = document.createElement("div");
    links.id = "about-links";
    links.append(
      link("about-repo", "GitHub repository", () => void deps.openUrl(REPO_URL)),
      link("about-logs", "Open the log folder", () => void deps.host.logDir().then((p) => deps.openPath(p))),
    );
    const ok = document.createElement("button");
    ok.type = "button";
    ok.id = "about-close";
    ok.className = "primary";
    ok.textContent = "Close";
    ok.addEventListener("click", close);
    box.append(
      logo,
      title,
      line("about-version", `Version ${__APP_VERSION__}`),
      line("about-license", "MIT licence"),
      line("about-webview", `WebView2 ${wv ?? "(version unknown)"}`),
      links,
      ok,
    );
    overlay.append(box);
    overlay.addEventListener("mousedown", (e) => {
      if (e.target === overlay) close();
    });
    document.body.append(overlay);
    document.addEventListener("keydown", onKey, true);
    ok.focus();
  };

  return { open, close, isOpen: () => overlay !== null };
}
