// The MathJax 4 engine (S13). This module is only ever loaded with a dynamic `import()` (math.ts), so its
// chunk, and the font data it pulls in, stay out of the startup bundle (NFR-01).
//
// TeX input with the AMS, boldsymbol, cancel, color, mathtools and textmacros packages; SVG output with
// the New Computer Modern font and no font cache (each SVG stands alone and can be cached as a string
// and reused). Glyph ranges outside the base font are loaded on demand from the bundled font package:
// `mathjax.asyncLoad` maps MathJax's file names onto lazy chunks, so nothing is fetched from the network.

import { mathjax } from "@mathjax/src/js/mathjax.js";
import { TeX } from "@mathjax/src/js/input/tex.js";
import { SVG } from "@mathjax/src/js/output/svg.js";
import { liteAdaptor } from "@mathjax/src/js/adaptors/liteAdaptor.js";
import { RegisterHTMLHandler } from "@mathjax/src/js/handlers/html.js";
import "@mathjax/src/js/input/tex/base/BaseConfiguration.js";
import "@mathjax/src/js/input/tex/ams/AmsConfiguration.js";
import "@mathjax/src/js/input/tex/boldsymbol/BoldsymbolConfiguration.js";
import "@mathjax/src/js/input/tex/cancel/CancelConfiguration.js";
import "@mathjax/src/js/input/tex/color/ColorConfiguration.js";
import "@mathjax/src/js/input/tex/mathtools/MathtoolsConfiguration.js";
import "@mathjax/src/js/input/tex/textmacros/TextMacrosConfiguration.js";
import { MathJaxNewcmFont } from "@mathjax/mathjax-newcm-font/js/svg.js";

export const PACKAGES = ["base", "ams", "boldsymbol", "cancel", "color", "mathtools", "textmacros"];

const fontFiles = import.meta.glob("/node_modules/@mathjax/mathjax-newcm-font/mjs/svg/dynamic/*.js");
const fontByName = new Map<string, () => Promise<unknown>>();
for (const [path, load] of Object.entries(fontFiles)) fontByName.set(path.slice(path.lastIndexOf("/") + 1), load);

mathjax.asyncLoad = (name: string) => {
  const load = fontByName.get(name.slice(name.lastIndexOf("/") + 1));
  return load ? load() : Promise.reject(new Error(`MathJax file not bundled: ${name}`));
};

const adaptor = liteAdaptor();
RegisterHTMLHandler(adaptor);

const tex = new TeX({
  packages: PACKAGES,
  // Errors are ours to show (math.ts): no red MathJax error node, no silently drawn undefined macro.
  formatError: (_jax: unknown, err: unknown) => {
    throw err;
  },
});
// No inline line breaking: MathJax 4 would split a breakable inline formula into several <svg>s, one per
// possible line, which the cache and the copy text do not expect. A formula stays one picture.
const svg = new SVG({ fontCache: "none", fontData: MathJaxNewcmFont, linebreaks: { inline: false } });
const doc = mathjax.document("", { InputJax: tex, OutputJax: svg });

/** The SVG markup of `source`, or throws MathJax's error (its `message` says what is wrong). */
export async function texToSvg(source: string, display: boolean): Promise<string> {
  const node = await doc.convertPromise(source, { display });
  // `convert` gives an <mjx-container>; the picture is what it holds (one <svg>).
  return adaptor.innerHTML(node);
}
