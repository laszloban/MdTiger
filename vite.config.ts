import type { IncomingMessage, ServerResponse } from "node:http";
import { readdirSync, readFileSync } from "node:fs";
import { resolve, sep } from "node:path";
import { defineConfig } from "vitest/config";

const version = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")).version as string;

/** Dev server only: `/__list?dir=` lists a folder of tests/fixtures for the browser host, by the rules of
 *  src-tauri/src/folders.rs (folders and Markdown files, no dot names). */
const listFixtures = {
  name: "list-fixtures",
  apply: "serve" as const,
  configureServer(server: { middlewares: { use(path: string, fn: (req: IncomingMessage, res: ServerResponse) => void): void } }) {
    const root = resolve("tests/fixtures");
    server.middlewares.use("/__list", (req, res) => {
      const dir = resolve(root, new URL(req.url ?? "", "http://x").searchParams.get("dir") ?? "");
      try {
        if (dir !== root && !dir.startsWith(root + sep)) throw new Error("outside tests/fixtures");
        const entries = readdirSync(dir, { withFileTypes: true })
          .filter((e) => !e.name.startsWith(".") && (e.isDirectory() || /\.(md|markdown)$/i.test(e.name)))
          .map((e) => ({ name: e.name, dir: e.isDirectory() }));
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify(entries));
      } catch (e) {
        res.statusCode = 404;
        res.end(String(e));
      }
    });
  },
};

// Relative base so dist/ loads from the Tauri custom protocol. tests/fixtures
// is served in dev mode only (browser host); it is not copied into dist/.
export default defineConfig(({ command }) => ({
  base: "./",
  plugins: [listFixtures],
  define: { __APP_VERSION__: JSON.stringify(version) },
  publicDir: command === "serve" ? "tests/fixtures" : false,
  build: { target: "es2022", outDir: "dist", emptyOutDir: true },
  server: { port: 5178, strictPort: true },
  // MathJax's font ranges import the font class by a relative path: pre-bundling would give the dev server a
  // second copy of it, and \mathbb and friends would fail to load (S13). The build is not affected.
  optimizeDeps: { exclude: ["@mathjax/src", "@mathjax/mathjax-newcm-font"] },
  test: {
    environment: "happy-dom",
    include: ["src/**/*.test.ts", "tools/**/*.test.mjs"],
    // The HTML export (S16) imports the style sheets as text (`?raw`); Vitest would hand it empty strings otherwise.
    css: { include: [/src\/styles\/.+\.css/] },
  },
}));
