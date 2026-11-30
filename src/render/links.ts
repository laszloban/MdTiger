// Link handling (FR-LINK-02): classifying a link target, and following it.
// `classifyLink` is pure; `LinkFollower` does the actions through small
// dependencies so it can be tested without the app.

import { resolvePath } from "../host/host";
import { fileName, isMarkdownPath } from "../core/paths";

export type LinkTarget =
  /** `#id`: a heading (or footnote) of the same document. */
  | { kind: "anchor"; id: string }
  /** A Markdown file, with an optional anchor into it. */
  | { kind: "markdown"; path: string; anchor: string | null }
  /** `http(s)`, `mailto:`, `tel:`: the default browser or mail app. */
  | { kind: "external"; url: string }
  /** Any other local file: the OS default application. */
  | { kind: "file"; path: string }
  /** Nothing to follow (empty target, or a relative path in a document that has no file yet). */
  | { kind: "none" };

const DRIVE = /^[a-zA-Z]:[\\/]/;

function decode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** `file:///C:/x/y.md` → `C:/x/y.md`; `file://server/share/x` → `\server\share\x`. */
function fileUrlToPath(url: string): string {
  const rest = url.replace(/^file:/i, "");
  const m = /^\/\/\/?([a-zA-Z]:.*)$/.exec(rest);
  if (m) return decode(m[1]);
  if (rest.startsWith("//")) return "\\\\" + decode(rest.slice(2)).replace(/\//g, "\\");
  return decode(rest);
}

/** What a link's target (the `href` as written in the document) means for the document at `docPath`. */
export function classifyLink(href: string, docPath: string | null): LinkTarget {
  const raw = href.trim();
  if (!raw) return { kind: "none" };
  if (raw.startsWith("#")) return raw.length > 1 ? { kind: "anchor", id: decode(raw.slice(1)) } : { kind: "none" };
  if (/^(https?:|mailto:|tel:)/i.test(raw)) return { kind: "external", url: raw };

  let target = raw;
  if (/^file:/i.test(target)) target = fileUrlToPath(target);
  else if (!DRIVE.test(target) && !target.startsWith("\\\\")) target = decode(target);
  // Split an optional #anchor (a Windows path never contains `#` meaningfully for us).
  let anchor: string | null = null;
  const hash = target.indexOf("#");
  if (hash >= 0) {
    anchor = decode(target.slice(hash + 1)) || null;
    target = target.slice(0, hash);
  }
  // A query string means nothing for a local file.
  const q = target.indexOf("?");
  if (q >= 0 && !DRIVE.test(target)) target = target.slice(0, q);
  if (!target) return anchor ? { kind: "anchor", id: anchor } : { kind: "none" };

  const absolute = DRIVE.test(target) || target.startsWith("\\\\") || target.startsWith("/");
  if (!absolute && !docPath) return { kind: "none" };
  const path = absolute ? target : resolvePath(docPath!, target);
  return isMarkdownPath(path) ? { kind: "markdown", path, anchor } : { kind: "file", path };
}

/** Files the OS would run rather than show. A link in a document must never start a program. */
const PROGRAM_EXTENSIONS = /\.(exe|com|bat|cmd|msi|msp|scr|pif|ps1|psm1|vbs|vbe|js|jse|wsf|wsh|hta|lnk|reg|cpl|jar|dll|appref-ms|application|gadget)$/i;

export function isProgramPath(path: string): boolean {
  return PROGRAM_EXTENSIONS.test(path.trim());
}

export interface FollowDeps {
  /** Scrolls the document the link is in to the heading `id`; false if there is none. */
  jumpToAnchor(id: string): boolean;
  /** Opens a Markdown file in a tab (or switches to it) and jumps to the anchor. False if it could not be opened. */
  openMarkdown(path: string, anchor: string | null): Promise<boolean>;
  openUrl(url: string): Promise<void>;
  openPath(path: string): Promise<void>;
  exists(path: string): Promise<boolean>;
  hint(text: string): void;
  log(message: string): void;
}

/** Follows a link target. Never throws; problems become a status hint. */
export async function followLink(href: string, docPath: string | null, d: FollowDeps): Promise<void> {
  const t = classifyLink(href, docPath);
  try {
    switch (t.kind) {
      case "none":
        if (href.trim() && !href.trim().startsWith("#")) d.hint(`Cannot resolve the link: save the document first (${href.trim()})`);
        return;
      case "anchor":
        if (!d.jumpToAnchor(t.id)) d.hint(`No heading #${t.id} in this document`);
        return;
      case "external":
        await d.openUrl(t.url);
        return;
      case "markdown":
        if (!(await d.exists(t.path))) {
          d.hint(`File not found: ${t.path}`);
          return;
        }
        await d.openMarkdown(t.path, t.anchor);
        return;
      case "file":
        if (isProgramPath(t.path)) {
          d.hint(`Not opened: ${fileName(t.path)} is a program or script`);
          return;
        }
        if (!(await d.exists(t.path))) {
          d.hint(`File not found: ${t.path}`);
          return;
        }
        await d.openPath(t.path);
        return;
    }
  } catch (e) {
    d.log(`link failed: ${href}: ${e instanceof Error ? e.message : String(e)}`);
    d.hint(`Cannot open ${t.kind === "markdown" || t.kind === "file" ? fileName(t.path) : href}`);
  }
}
