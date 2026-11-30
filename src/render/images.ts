// Images (FR-LINK-01, FR-LINK-05): the renderer leaves a placeholder span per
// image (`.image-placeholder`, `data-src` = the target as written). Here it
// gets its real `<img>`. Rendering never waits for an image; while it loads,
// and when it fails, the placeholder shows the alt text and the URL. Failures
// are logged at `info` and remembered so a later step can retry them (S10).

import type { Host } from "../host/host";
import { classifyLink } from "./links";

/** The URL an `<img>` can load for an image target, or null if it can't be shown. */
export function imageSource(target: string, docPath: string | null, host: Pick<Host, "fileUrl">): string | null {
  const t = target.trim();
  if (/^https?:\/\//i.test(t) || /^data:image\//i.test(t)) return t;
  if (/^[a-z][a-z0-9+.-]*:/i.test(t) && !/^(file:|[a-z]:[\\/])/i.test(t)) return null;
  const c = classifyLink(t, docPath);
  if (c.kind === "markdown" || c.kind === "file") return host.fileUrl(c.path);
  return null;
}

export interface ImageDeps {
  host: Pick<Host, "fileUrl" | "log">;
  docPath(): string | null;
}

/** Images that failed to load; `retryFailed` loads them again (after a network change or resume). */
export class ImageLoader {
  readonly failed = new Set<HTMLImageElement>();

  constructor(private readonly d: ImageDeps) {}

  /** Turns the placeholders under `roots` into images. Idempotent. */
  attach(roots: HTMLElement[]): void {
    for (const root of roots) {
      const spans = root.matches(".image-placeholder") ? [root] : [];
      spans.push(...Array.from(root.querySelectorAll<HTMLElement>(".image-placeholder")));
      for (const span of spans) this.one(span);
    }
  }

  private one(span: HTMLElement): void {
    if (span.dataset.img) return;
    span.dataset.img = "1";
    const target = span.dataset.src ?? "";
    const alt = span.textContent ?? "";
    const src = imageSource(target, this.d.docPath(), this.d.host);
    // The placeholder text: the alt text, and the URL where it differs.
    span.textContent = "";
    const label = document.createElement("span");
    label.className = "image-label";
    label.textContent = alt && alt !== target ? `${alt} (${target})` : target;
    span.append(label);
    if (src === null) {
      span.classList.add("image-failed");
      this.d.host.log("info", `image not shown: ${target}`);
      return;
    }
    const img = document.createElement("img");
    img.alt = alt;
    img.loading = "lazy";
    img.decoding = "async";
    img.className = "md-image";
    img.addEventListener("load", () => {
      span.classList.remove("image-failed");
      span.classList.add("image-loaded");
      this.failed.delete(img);
    });
    img.addEventListener("error", () => {
      span.classList.remove("image-loaded");
      span.classList.add("image-failed");
      img.hidden = true;
      this.failed.add(img);
      this.d.host.log("info", `image failed to load: ${target}`);
    });
    img.src = src;
    span.append(img);
  }

  /** Loads the failed images again (the URL gets a throwaway query so the browser does not reuse the failure). */
  retryFailed(): void {
    for (const img of Array.from(this.failed)) {
      if (!img.isConnected) {
        this.failed.delete(img);
        continue;
      }
      const base = img.getAttribute("src") ?? "";
      img.hidden = false;
      img.src = base.replace(/([?&])retry=\d+/, "") + (base.includes("?") ? "&" : "?") + "retry=" + Date.now();
    }
  }
}

