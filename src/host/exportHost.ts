// The shell calls of the HTML export (S16, FR-EXPORT-02). Kept out of the Host interface on purpose: this module is loaded
// with the export (dynamic import), so the startup bundle does not grow (S13-01). Same boundary rule as host.ts: nothing
// platform-specific outside src/host.

import { invoke } from "@tauri-apps/api/core";
import type { Host } from "./host";

export interface ExportHost {
  /** Native Save dialog for an HTML file: `defaultName` in `dir` (default: Documents). Null if cancelled. */
  pickHtmlPath(defaultName: string, dir: string | null): Promise<string | null>;
  /** Writes the file (UTF-8, no BOM, atomic). Rejects with a message. */
  writeHtml(path: string, html: string): Promise<void>;
  /** A local image file as a `data:` URI. Rejects with a message (missing, too big, not an image). */
  imageDataUrl(path: string): Promise<string>;
}

export function exportHost(host: Pick<Host, "name" | "writeFile" | "pickExportPath">): ExportHost {
  if (host.name === "tauri") {
    return {
      pickHtmlPath: (defaultName, dir) => host.pickExportPath(defaultName, "html", dir),
      writeHtml: async (path, html) => void (await host.writeFile(path, html, false)),
      imageDataUrl: (path) => invoke<string>("image_data_url", { path }),
    };
  }
  // Development host in a browser: the file is downloaded; images come from the dev server.
  return {
    pickHtmlPath: async (defaultName) => defaultName,
    async writeHtml(path, html) {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([html], { type: "text/html" }));
      a.download = path.split(/[\\/]/).pop() ?? "export.html";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    },
    async imageDataUrl(path) {
      const r = await fetch("./" + path.replace(/\\/g, "/"));
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const blob = await r.blob();
      return await new Promise<string>((res, rej) => {
        const f = new FileReader();
        f.onload = () => res(String(f.result));
        f.onerror = () => rej(new Error("cannot read the image"));
        f.readAsDataURL(blob);
      });
    },
  };
}
