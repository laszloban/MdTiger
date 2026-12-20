// The zoom view and the export of one Mermaid diagram (S14, FR-MERMAID-05). The diagram's Zoom button (or a double
// click on the diagram) opens an overlay that shows a copy of the SVG already on screen, with zoom (wheel, buttons,
// keys) and pan (drag, arrow keys). The SVG and PNG buttons, in the block's chrome and in the overlay, save the diagram
// through a Save dialog. Like the palette, the overlay holds the app's commands still while it shows.

import { createElement, Scan, X, ZoomIn, ZoomOut, type IconNode } from "lucide";
import type { Doc } from "../core/doc";
import { log } from "../core/log";
import { fileName } from "../core/paths";
import type { Workspace } from "../core/workspace";
import type { Host } from "../host/host";
import { exportName, standaloneSvg, svgToPng } from "../render/diagramExport";
import { diagramBackground, renderForExport, setDiagramActions } from "../render/mermaid";
import { holdOverlay } from "./dialog";
import type { Layout } from "./layout";
import { dirName } from "./printing";

// ------------------------------------------------------------------ zoom arithmetic (pure)

export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 8;
/** Fit never enlarges more than this: a two-node diagram should not fill the screen. */
const FIT_MAX = 4;
const STEP = 1.25;

/** What the stage shows: the diagram scaled by `scale`, its top left corner at (`x`, `y`) in stage pixels. */
export interface ZoomState {
  scale: number;
  x: number;
  y: number;
}

export function clampZoom(s: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, s));
}

/** Zooms by `factor` keeping the diagram point under (`px`, `py`) where it is. */
export function zoomAt(v: ZoomState, factor: number, px: number, py: number): ZoomState {
  const scale = clampZoom(v.scale * factor);
  const k = scale / v.scale;
  return { scale, x: px - (px - v.x) * k, y: py - (py - v.y) * k };
}

/** The whole diagram (`cw` x `ch`) centred in the stage (`vw` x `vh`) with a margin. */
export function fitZoom(cw: number, ch: number, vw: number, vh: number, pad = 24): ZoomState {
  const s = clampZoom(Math.min(FIT_MAX, (vw - 2 * pad) / Math.max(cw, 1), (vh - 2 * pad) / Math.max(ch, 1)));
  return centred(s, cw, ch, vw, vh);
}

/** `scale` with the diagram centred. */
export function centred(scale: number, cw: number, ch: number, vw: number, vh: number): ZoomState {
  return { scale, x: (vw - cw * scale) / 2, y: (vh - ch * scale) / 2 };
}

// ------------------------------------------------------------------ the overlay

/** A copy of the block's on-screen SVG with its own ids (Mermaid's styles and markers refer to the root id) and a size. */
function svgCopy(block: HTMLElement): { el: SVGSVGElement; width: number; height: number } | null {
  const src = block.querySelector<SVGSVGElement>(".mermaid-svg svg");
  if (!src) return null;
  const id = src.id;
  const html = id ? src.outerHTML.split(id).join(`${id}-zoom`) : src.outerHTML;
  const tpl = document.createElement("template");
  tpl.innerHTML = html;
  const el = tpl.content.querySelector("svg");
  if (!el) return null;
  const vb = (el.getAttribute("viewBox") ?? "").split(/[\s,]+/).map(Number);
  const box = src.getBoundingClientRect();
  const width = vb.length === 4 && vb[2] > 0 ? vb[2] : box.width || 300;
  const height = vb.length === 4 && vb[3] > 0 ? vb[3] : box.height || 150;
  el.setAttribute("width", String(width));
  el.setAttribute("height", String(height));
  el.style.removeProperty("max-width");
  return { el, width, height };
}

function iconButton(id: string, icon: IconNode | null, label: string, title: string): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.id = id;
  b.className = "dv-btn";
  b.title = title;
  b.setAttribute("aria-label", title);
  if (icon) b.append(createElement(icon, { width: 16, height: 16, "aria-hidden": "true" }));
  if (label) b.append(document.createTextNode(label));
  return b;
}

export interface DiagramViewer {
  open(block: HTMLElement): void;
  close(): void;
  /** The zoom state while open (tests). */
  state(): ZoomState | null;
  isOpen(): boolean;
}

export function createDiagramViewer(onExport: (block: HTMLElement, ext: "svg" | "png") => void): DiagramViewer {
  let root: HTMLElement | null = null;
  let release: (() => void) | null = null;
  let previousFocus: HTMLElement | null = null;
  let view: ZoomState = { scale: 1, x: 0, y: 0 };
  let size = { w: 0, h: 0 };
  let canvas: HTMLElement | null = null;
  let level: HTMLElement | null = null;
  let stage: HTMLElement | null = null;

  const apply = () => {
    if (!canvas || !level) return;
    canvas.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.scale})`;
    level.textContent = `${Math.round(view.scale * 100)}%`;
  };
  const stageSize = () => ({ w: stage?.clientWidth ?? 0, h: stage?.clientHeight ?? 0 });
  const zoomCentre = (factor: number) => {
    const s = stageSize();
    view = zoomAt(view, factor, s.w / 2, s.h / 2);
    apply();
  };
  const fit = () => {
    const s = stageSize();
    view = fitZoom(size.w, size.h, s.w, s.h);
    apply();
  };
  const actual = () => {
    const s = stageSize();
    view = centred(1, size.w, size.h, s.w, s.h);
    apply();
  };
  const pan = (dx: number, dy: number) => {
    view = { ...view, x: view.x + dx, y: view.y + dy };
    apply();
  };

  function close(): void {
    if (!root) return;
    root.remove();
    root = canvas = level = stage = null;
    release?.();
    release = null;
    previousFocus?.focus({ preventScroll: true });
    previousFocus = null;
  }

  function open(block: HTMLElement): void {
    close();
    const copy = svgCopy(block);
    if (!copy) return;
    previousFocus = document.activeElement as HTMLElement | null;
    release = holdOverlay();
    size = { w: copy.width, h: copy.height };

    root = document.createElement("div");
    root.id = "diagram-viewer";
    root.setAttribute("role", "dialog");
    root.setAttribute("aria-label", "Diagram");
    const panel = document.createElement("div");
    panel.className = "dv-panel";
    panel.tabIndex = -1;
    const bar = document.createElement("div");
    bar.className = "dv-toolbar";
    level = document.createElement("span");
    level.className = "dv-level";
    level.id = "dv-level";
    const out = iconButton("dv-zoom-out", ZoomOut, "", "Zoom out (-)");
    const into = iconButton("dv-zoom-in", ZoomIn, "", "Zoom in (+)");
    const fitBtn = iconButton("dv-fit", Scan, "", "Fit to the window (0)");
    const one = iconButton("dv-actual", null, "100%", "Actual size (1)");
    const svgBtn = iconButton("dv-export-svg", null, "SVG", "Export the diagram as an SVG file");
    const pngBtn = iconButton("dv-export-png", null, "PNG", "Export the diagram as a PNG image");
    const closeBtn = iconButton("dv-close", X, "", "Close (Esc)");
    const gap = () => Object.assign(document.createElement("span"), { className: "dv-gap" });
    bar.append(out, level, into, fitBtn, one, gap(), svgBtn, pngBtn, gap(), closeBtn);
    stage = document.createElement("div");
    stage.className = "dv-stage";
    canvas = document.createElement("div");
    canvas.className = "dv-canvas";
    canvas.append(copy.el);
    stage.append(canvas);
    panel.append(bar, stage);
    root.append(panel);
    document.body.append(root);

    out.onclick = () => zoomCentre(1 / STEP);
    into.onclick = () => zoomCentre(STEP);
    fitBtn.onclick = fit;
    one.onclick = actual;
    svgBtn.onclick = () => onExport(block, "svg");
    pngBtn.onclick = () => onExport(block, "png");
    closeBtn.onclick = close;
    // A click on the dimmed backdrop closes, a click inside the panel does not.
    root.addEventListener("pointerdown", (e) => {
      if (e.target === root) close();
    });

    stage.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        const r = stage!.getBoundingClientRect();
        const px = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? 400 : 1;
        view = zoomAt(view, Math.exp(-e.deltaY * px * 0.0015), e.clientX - r.left, e.clientY - r.top);
        apply();
      },
      { passive: false },
    );
    let drag: { x: number; y: number; id: number } | null = null;
    stage.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      drag = { x: e.clientX, y: e.clientY, id: e.pointerId };
      stage!.setPointerCapture?.(e.pointerId);
      stage!.classList.add("dragging");
      e.preventDefault();
    });
    stage.addEventListener("pointermove", (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      pan(e.clientX - drag.x, e.clientY - drag.y);
      drag = { ...drag, x: e.clientX, y: e.clientY };
    });
    const endDrag = () => {
      drag = null;
      stage?.classList.remove("dragging");
    };
    stage.addEventListener("pointerup", endDrag);
    stage.addEventListener("pointercancel", endDrag);

    root.addEventListener("keydown", (e) => {
      if (e.altKey) return;
      let done = true;
      switch (e.code) {
        case "Escape":
          close();
          break;
        case "Equal":
        case "NumpadAdd":
          zoomCentre(STEP);
          break;
        case "Minus":
        case "NumpadSubtract":
          zoomCentre(1 / STEP);
          break;
        case "Digit0":
        case "Numpad0":
          fit();
          break;
        case "Digit1":
        case "Numpad1":
          actual();
          break;
        case "ArrowLeft":
          pan(40, 0);
          break;
        case "ArrowRight":
          pan(-40, 0);
          break;
        case "ArrowUp":
          pan(0, 40);
          break;
        case "ArrowDown":
          pan(0, -40);
          break;
        default:
          done = false;
      }
      // Enter and Space on a focused toolbar button stay with the button.
      if (done) {
        e.preventDefault();
        e.stopPropagation();
      }
    });

    fit();
    panel.focus({ preventScroll: true });
  }

  return { open, close, state: () => (root ? { ...view } : null), isOpen: () => !!root };
}

// ------------------------------------------------------------------ wiring

export interface DiagramDeps {
  host: Pick<Host, "pickExportPath" | "writeBytes">;
  ws: Pick<Workspace, "active" | "docs">;
  layout: Pick<Layout, "setStatus">;
  /** Test hooks (test mode only): `nextExportPath` replaces the Save dialog once, as `nextPdfPath` does for the PDF. */
  overrides?: object;
}

export interface Diagrams {
  viewer: DiagramViewer;
  export(block: HTMLElement, ext: "svg" | "png"): Promise<void>;
}

export function mountDiagrams(d: DiagramDeps): Diagrams {
  const hooks = d.overrides as { nextExportPath?: string | null } | undefined;
  if (hooks && !("nextExportPath" in hooks)) hooks.nextExportPath = null;

  const docOf = (block: HTMLElement): Doc | null => d.ws.docs.find((x) => x.rendered?.el.contains(block)) ?? d.ws.active ?? null;

  async function exportDiagram(block: HTMLElement, ext: "svg" | "png"): Promise<void> {
    const doc = docOf(block);
    if (!doc) return;
    if (block.dataset.state !== "done") {
      d.layout.setStatus("The diagram is not rendered");
      return;
    }
    const index = Array.from(doc.rendered.el.querySelectorAll(".mermaid-block")).indexOf(block) + 1;
    let target: string | null;
    if (hooks?.nextExportPath) {
      target = hooks.nextExportPath;
      hooks.nextExportPath = null;
    } else {
      try {
        target = await d.host.pickExportPath(exportName(doc, Math.max(index, 1), ext), ext, doc.path ? dirName(doc.path) : null);
      } catch (e) {
        log.error(`diagram save dialog failed: ${e}`);
        d.layout.setStatus("Cannot show the Save dialog");
        return;
      }
    }
    if (!target) return;
    if (!target.toLowerCase().endsWith(`.${ext}`)) target += `.${ext}`;
    const name = fileName(target);
    try {
      const svg = standaloneSvg(await renderForExport(block), diagramBackground());
      const bytes = ext === "svg" ? new TextEncoder().encode(svg.xml) : await svgToPng(svg);
      await d.host.writeBytes(target, bytes);
      d.layout.setStatus(`Saved ${name}`);
    } catch (e) {
      log.warn(`diagram export to ${target} failed: ${e instanceof Error ? e.message : String(e)}`);
      d.layout.setStatus(`Cannot save ${name}`);
    }
  }

  const viewer = createDiagramViewer((b, ext) => void exportDiagram(b, ext));
  setDiagramActions({ open: (b) => viewer.open(b), export: (b, ext) => void exportDiagram(b, ext) });
  // A double click on a rendered diagram opens the zoom view.
  document.addEventListener("dblclick", (e) => {
    const svg = (e.target as Element | null)?.closest?.(".rendered-doc .mermaid-block[data-state='done'] .mermaid-svg");
    const block = svg?.closest<HTMLElement>(".mermaid-block");
    if (!block) return;
    getSelection()?.removeAllRanges();
    viewer.open(block);
  });
  return { viewer, export: exportDiagram };
}
