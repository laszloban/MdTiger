// Export to HTML (S16, FR-EXPORT-02): one self-contained file that looks like the Rendered view, with the active style and
// theme, images as data: URIs, Mermaid diagrams and math as SVG, and no scripts. The flow around it (Save dialog,
// preparation, status hint) is the one Export to PDF uses (exportFile.ts). Loaded with the first HTML export.

import type { Doc } from "../core/doc";
import { log } from "../core/log";
import type { ExportHost } from "../host/exportHost";
import type { SettingsStore } from "../core/settings";
import { classifyLink } from "../render/links";
import { cleanForExport, htmlPage, pageTitle, pickCss } from "../render/htmlDocument";
import { CUSTOM_PREFIX, overrideRules } from "./appearance";
import tokensCss from "../styles/tokens.css?raw";
import baseCss from "../styles/base.css?raw";
import printCss from "../styles/print.css?raw";
import githubCss from "../styles/render/github.css?raw";
import documentCss from "../styles/render/document.css?raw";
import compactCss from "../styles/render/compact.css?raw";

const BUILTIN_CSS: Record<string, string> = { github: githubCss, document: documentCss, compact: compactCss };

/** The CSS of the file: tokens, the rendered view's rules, the active built-in style, print rules, then the custom style
 *  and the user's settings (zoom 100 %). */
export function exportCss(style: string, custom: string | null, overrides: string[]): string {
  return [
    "@layer render;",
    pickCss(tokensCss),
    pickCss(baseCss),
    pickCss(BUILTIN_CSS[style] ?? githubCss),
    pickCss(printCss),
    custom ?? "",
    overrides.join("\n"),
  ]
    .filter((s) => s.trim())
    .join("\n");
}

export interface ImageResult {
  embedded: number;
  /** Web images the server did not allow to be copied: they stay links in the file. */
  linked: number;
  /** Local images that could not be read: their placeholder text stays. */
  failed: number;
}

/** A web image drawn into a canvas, as a PNG data URI; null when the server does not allow it (CORS) or it fails. */
function webImageDataUrl(url: string): Promise<string | null> {
  return new Promise((res) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    const timer = setTimeout(() => res(null), 8000);
    img.onload = () => {
      clearTimeout(timer);
      try {
        const c = document.createElement("canvas");
        c.width = img.naturalWidth;
        c.height = img.naturalHeight;
        c.getContext("2d")!.drawImage(img, 0, 0);
        res(c.toDataURL("image/png"));
      } catch {
        res(null);
      }
    };
    img.onerror = () => {
      clearTimeout(timer);
      res(null);
    };
    img.src = url;
  });
}

/** Replaces the images of the cleaned copy by data: URIs. `docPath` resolves relative paths. */
export async function embedImages(doc: HTMLElement, docPath: string | null, shell: ExportHost): Promise<ImageResult> {
  const r: ImageResult = { embedded: 0, linked: 0, failed: 0 };
  const jobs = Array.from(doc.querySelectorAll<HTMLElement>(".image-placeholder")).map(async (span) => {
    const img = span.querySelector<HTMLImageElement>("img");
    if (!img || img.hidden || span.classList.contains("image-failed")) {
      img?.remove();
      span.classList.add("image-failed");
      if (img) r.failed++;
      return;
    }
    img.removeAttribute("loading");
    img.removeAttribute("decoding");
    const target = (span.dataset.src ?? "").trim();
    span.removeAttribute("data-src");
    if (/^data:image\//i.test(target)) {
      img.src = target;
      return;
    }
    if (/^https?:\/\//i.test(target)) {
      const data = await webImageDataUrl(target);
      if (data) {
        img.src = data;
        r.embedded++;
      } else {
        img.src = target;
        r.linked++;
      }
      return;
    }
    const c = classifyLink(target, docPath);
    try {
      if (c.kind !== "markdown" && c.kind !== "file") throw new Error("not a local file");
      img.src = await shell.imageDataUrl(c.path);
      r.embedded++;
    } catch (e) {
      log.warn(`html export: image not embedded: ${target}: ${e instanceof Error ? e.message : String(e)}`);
      img.remove();
      span.classList.remove("image-loaded");
      span.classList.add("image-failed");
      r.failed++;
    }
  });
  await Promise.all(jobs);
  return r;
}

/** Builds the file's text for a prepared document (everything lazy is already in the page). */
export async function buildHtml(doc: Doc, settings: Pick<SettingsStore, "get">, shell: ExportHost): Promise<{ html: string; images: ImageResult }> {
  const live = doc.rendered.doc;
  const copy = live.cloneNode(true) as HTMLElement;
  cleanForExport(copy);
  const images = await embedImages(copy, doc.path, shell);
  const root = document.documentElement;
  const style = root.dataset.style ?? "github";
  const customOn = settings.get("style").startsWith(CUSTOM_PREFIX) && !!root.dataset.custom;
  const custom = customOn ? (document.getElementById("custom-style")?.textContent ?? null) : null;
  const rootAttrs: Record<string, string> = {
    "data-theme": root.dataset.theme === "dark" ? "dark" : "light",
    "data-style": style,
    class: ["code-wrap", "code-lineNumbers"].filter((c) => root.classList.contains(c)).join(" "),
  };
  if (customOn) rootAttrs["data-custom"] = root.dataset.custom ?? "";
  const rootStyle = Array.from(root.style)
    .filter((p) => p.startsWith("--"))
    .map((p) => `${p}: ${p === "--zoom" ? "1" : root.style.getPropertyValue(p).trim()}`)
    .join("; ");
  const pane = live.parentElement;
  const paneAttrs: Record<string, string> = {};
  for (const a of Array.from(pane?.attributes ?? [])) if (a.name === "data-width-mode") paneAttrs[a.name] = a.value;
  const html = htmlPage({
    doc: copy,
    title: pageTitle(copy, doc.title),
    css: exportCss(style, custom, overrideRules(settings, style, 100)),
    rootAttrs,
    paneAttrs,
    rootStyle,
    generator: `MdTiger ${typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : ""}`.trim(),
  });
  return { html, images };
}

/** What the status hint says about images that are not in the file ("" when all are). */
export function imageNote(r: ImageResult): string {
  return [
    r.linked ? `${r.linked} web image${r.linked > 1 ? "s" : ""} linked, not embedded` : "",
    r.failed ? `${r.failed} image${r.failed > 1 ? "s" : ""} missing` : "",
  ]
    .filter(Boolean)
    .join(", ");
}
