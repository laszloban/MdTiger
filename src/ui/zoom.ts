// Zoom of the content, rendered and source, not the toolbar (FR-STYLE-05).
// Ctrl+Plus, Ctrl+Minus, Ctrl+0 and Ctrl+wheel, 50 to 300 %.
//
// Keyboard layouts: on a Hungarian keyboard "+" is Shift+3 and "0" sits left of
// "1", so these keys are matched by the typed character, not by the physical
// key, plus the numpad keys. (Ctrl+Shift+3 on that layout is zoom in; that
// is why the heading shortcuts are Alt+1 to 6, S08-03.)

import { ZOOM_MAX, ZOOM_MIN } from "../core/settings";

export const ZOOM_STEPS: readonly number[] = [50, 67, 80, 90, 100, 110, 125, 150, 175, 200, 250, 300];

export type ZoomAction = "in" | "out" | "reset";

type KeyLike = Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "altKey" | "metaKey" | "shiftKey">;

/** The zoom action of a key press, or null. Ctrl (or Cmd) is required; Ctrl+Alt is AltGr, never a shortcut. */
export function zoomKeyAction(e: KeyLike): ZoomAction | null {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return null;
  if (e.key === "+" || e.code === "NumpadAdd") return "in";
  if (e.key === "=" && !e.shiftKey) return "in"; // US layout: Ctrl+= is the unshifted plus key
  if ((e.key === "-" && !e.shiftKey) || e.code === "NumpadSubtract") return "out";
  if ((e.key === "0" && !e.shiftKey) || e.code === "Numpad0") return "reset";
  return null;
}

/** The next step above or below `current` (clamped to 50 to 300 %). */
export function stepZoom(current: number, dir: 1 | -1): number {
  if (dir > 0) return ZOOM_STEPS.find((s) => s > current) ?? ZOOM_MAX;
  return [...ZOOM_STEPS].reverse().find((s) => s < current) ?? ZOOM_MIN;
}
