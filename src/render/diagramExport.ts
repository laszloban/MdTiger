// One Mermaid diagram as a file (S14, FR-MERMAID-05): the SVG made self-contained, and a PNG drawn from it.

export interface StandaloneSvg {
  xml: string;
  /** Size in CSS pixels, from the viewBox. */
  width: number;
  height: number;
}

const SVG_NS = "http://www.w3.org/2000/svg";

/**
 * Makes Mermaid's SVG (written for a page: `width="100%"`, a max-width style) into a file that stands on its own: an XML
 * declaration, the namespaces, an explicit size from the viewBox, and a background rectangle in `background` (the theme's
 * page colour), so the diagram looks the same wherever it is opened or pasted.
 */
export function standaloneSvg(svg: string, background: string): StandaloneSvg {
  // Parsed as HTML (as Mermaid serialised it) and written out as XML: the result is well-formed whatever entities it had.
  const tpl = document.createElement("template");
  tpl.innerHTML = svg;
  const el = tpl.content.querySelector("svg");
  if (!el) throw new Error("no SVG in the diagram");
  const vb = (el.getAttribute("viewBox") ?? "").trim().split(/[\s,]+/).map(Number);
  let [x, y, w, h] = vb.length === 4 && vb.every(Number.isFinite) ? vb : [0, 0, NaN, NaN];
  if (!(w > 0 && h > 0)) {
    w = parseFloat(el.getAttribute("width") ?? "") || 300;
    h = parseFloat(el.getAttribute("height") ?? "") || 150;
    x = 0;
    y = 0;
    el.setAttribute("viewBox", `0 0 ${w} ${h}`);
  }
  const width = Math.ceil(w);
  const height = Math.ceil(h);
  el.setAttribute("width", String(width));
  el.setAttribute("height", String(height));
  el.setAttribute("xmlns", SVG_NS);
  el.setAttribute("xmlns:xlink", "http://www.w3.org/1999/xlink");
  el.style.removeProperty("max-width");
  if (!el.getAttribute("style")?.trim()) el.removeAttribute("style");
  if (background) {
    const rect = document.createElementNS(SVG_NS, "rect");
    rect.setAttribute("x", String(x));
    rect.setAttribute("y", String(y));
    rect.setAttribute("width", String(w));
    rect.setAttribute("height", String(h));
    rect.setAttribute("fill", background);
    // After the <style> Mermaid puts first, before every shape.
    const style = el.querySelector(":scope > style");
    el.insertBefore(rect, style ? style.nextSibling : el.firstChild);
  }
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n${new XMLSerializer().serializeToString(el)}\n`;
  return { xml, width, height };
}

/** Pixels per CSS pixel for a PNG: 2x, less when the image would pass 8192 px a side or 16 megapixels (WebKit's canvas limit). */
export function pngScale(width: number, height: number): number {
  return Math.min(2, 8192 / Math.max(width, height, 1), Math.sqrt(16_000_000 / Math.max(width * height, 1)));
}

/** `notes.md`, diagram 2, png -> `notes-diagram-2.png`; an untitled document uses its title. */
export function exportName(doc: { path: string | null; title: string }, index: number, ext: "svg" | "png"): string {
  const base = (doc.path ? (doc.path.split(/[\\/]/).pop() ?? "") : doc.title).replace(/\.(md|markdown)$/i, "") || "diagram";
  return `${base}-diagram-${index}.${ext}`;
}

/** Draws a standalone SVG on a canvas and returns the PNG bytes. */
export async function svgToPng(svg: StandaloneSvg): Promise<Uint8Array> {
  const scale = pngScale(svg.width, svg.height);
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg.xml)}`;
  await img.decode();
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(svg.width * scale));
  canvas.height = Math.max(1, Math.round(svg.height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no canvas");
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/png"));
  if (!blob) throw new Error("the PNG could not be made");
  return new Uint8Array(await blob.arrayBuffer());
}
