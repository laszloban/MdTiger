// A small PDF reader for the end-to-end tests: page sizes, link targets and the text of what Chromium's PDF
// writer (Skia) produced. Not a general parser: it inflates every stream, reads the ToUnicode maps of the fonts
// and decodes the hex strings of the page content with each of them.

import { inflateSync } from "node:zlib";

/** `[width, height]` of every `/MediaBox` (points). */
export function mediaBoxes(buf) {
  const s = buf.toString("latin1");
  return [...s.matchAll(/\/MediaBox\s*\[\s*([-\d.\s]+)\]/g)].map((m) => {
    const [x0, y0, x1, y1] = m[1].trim().split(/\s+/).map(Number);
    return [x1 - x0, y1 - y0];
  });
}

/** The targets of the link annotations. */
export function linkUris(buf) {
  const s = buf.toString("latin1");
  return [...s.matchAll(/\/URI\s*\(((?:\\.|[^)\\])*)\)/g)].map((m) => m[1].replace(/\\(.)/g, "$1"));
}

function streams(buf) {
  const out = [];
  const s = buf.toString("latin1");
  const re = /(?<!end)stream\r?\n/g;
  for (let m = re.exec(s); m; m = re.exec(s)) {
    const start = m.index + m[0].length;
    const end = s.indexOf("endstream", start);
    if (end < 0) break;
    const raw = buf.subarray(start, end);
    let data = null;
    try {
      data = inflateSync(raw);
    } catch {
      data = raw;
    }
    out.push(data.toString("latin1"));
    re.lastIndex = end;
  }
  return out;
}

function parseCMap(text) {
  const map = new Map();
  const unicode = (hex) => {
    let r = "";
    for (let i = 0; i + 3 < hex.length + 1; i += 4) r += String.fromCharCode(parseInt(hex.slice(i, i + 4), 16));
    return r;
  };
  for (const block of text.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const m of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) map.set(parseInt(m[1], 16), unicode(m[2]));
  }
  for (const block of text.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const m of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(?:<([0-9a-fA-F]+)>|\[([^\]]*)\])/g)) {
      const lo = parseInt(m[1], 16);
      const hi = parseInt(m[2], 16);
      if (m[3]) {
        const base = parseInt(m[3], 16);
        const width = m[3].length;
        for (let c = lo; c <= hi; c++) map.set(c, unicode((base + c - lo).toString(16).padStart(width, "0")));
      } else {
        const items = [...m[4].matchAll(/<([0-9a-fA-F]+)>/g)].map((x) => x[1]);
        items.forEach((h, i) => map.set(lo + i, unicode(h)));
      }
    }
  }
  return map;
}

/** The text of the pages, one string per font map (whitespace removed, so the check does not depend on how spaces are drawn). */
export function pdfTexts(buf) {
  const all = streams(buf);
  const maps = all.filter((t) => /beginbfchar|beginbfrange/.test(t)).map(parseCMap);
  const content = all.filter((t) => /\bBT\b/.test(t) && /\bET\b/.test(t));
  const hexes = [];
  for (const c of content) for (const m of c.matchAll(/<([0-9a-fA-F]{2,})>/g)) hexes.push(m[1]);
  return maps.map((map) => {
    let text = "";
    for (const h of hexes) {
      for (let i = 0; i + 4 <= h.length; i += 4) text += map.get(parseInt(h.slice(i, i + 4), 16)) ?? "";
    }
    return text.replace(/\s+/g, "");
  });
}

export const pdfHasText = (buf, needle) => pdfTexts(buf).some((t) => t.includes(needle.replace(/\s+/g, "")));

/** The colours the page content paints with (`r g b rg` / `RG` and `g` / `G`), as "#rrggbb" with how often each is set. */
export function paintColors(buf) {
  const counts = new Map();
  const hex = (v) => Math.round(Number(v) * 255).toString(16).padStart(2, "0");
  for (const data of streams(buf)) {
    for (const m of data.matchAll(/(?:^|\s)([\d.]+) ([\d.]+) ([\d.]+) (?:rg|RG)(?=\s)/g)) {
      const c = "#" + hex(m[1]) + hex(m[2]) + hex(m[3]);
      counts.set(c, (counts.get(c) || 0) + 1);
    }
    for (const m of data.matchAll(/(?:^|\s)([\d.]+) (?:g|G)(?=\s)/g)) {
      const c = "#" + hex(m[1]).repeat(3);
      counts.set(c, (counts.get(c) || 0) + 1);
    }
  }
  return counts;
}
