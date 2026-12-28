// Copy button for inline code spans (FR-CODE-07, S16). One button for the whole window, shown just above the right end of
// the hovered `code` (outside `pre`), so it never covers the span: selecting text and following links work as before.
// Loaded the first time inline code is hovered (rich.ts).

import { copyPlain, flashCopied } from "./code";

let btn: HTMLButtonElement | null = null;
let target: HTMLElement | null = null;
let hideTimer = 0;

function hide(): void {
  clearTimeout(hideTimer);
  if (btn) btn.hidden = true;
  target = null;
}

/** Hides the button a moment after the pointer left the span or the button, unless it came back. */
function hideSoon(): void {
  clearTimeout(hideTimer);
  hideTimer = window.setTimeout(() => {
    if (!btn?.matches(":hover") && !target?.matches(":hover")) hide();
  }, 250);
}

function button(): HTMLButtonElement {
  if (btn) {
    if (!btn.isConnected) document.body.append(btn);
    return btn;
  }
  const b = document.createElement("button");
  b.type = "button";
  b.className = "inline-copy";
  b.textContent = "Copy";
  b.title = "Copy code";
  b.setAttribute("aria-label", "Copy code");
  b.hidden = true;
  // Keep the focus (and the selection) where it is.
  b.addEventListener("mousedown", (e) => e.preventDefault());
  b.addEventListener("click", () => {
    const text = target?.textContent ?? "";
    void copyPlain(text).then(() => flashCopied(b));
  });
  b.addEventListener("mouseleave", hideSoon);
  document.body.append(b);
  // Anything that moves the text or means typing takes the button away.
  document.addEventListener("scroll", hide, true);
  document.addEventListener("keydown", hide, true);
  window.addEventListener("blur", hide);
  btn = b;
  return b;
}

/** Shows the copy button for the inline code `code` (inside the rendered pane `pane`). */
export function showInlineCopy(code: HTMLElement, pane: HTMLElement): void {
  if (!pane.contains(code) || code.closest("pre")) return;
  const b = button();
  clearTimeout(hideTimer);
  if (target !== code) {
    target?.removeEventListener("mouseleave", hideSoon);
    target = code;
    code.addEventListener("mouseleave", hideSoon);
    if (!b.classList.contains("copied")) b.textContent = "Copy";
  }
  b.hidden = false;
  // The last line box of the span (it may wrap), its right end; above it, kept inside the pane.
  const rects = code.getClientRects();
  const r = rects.length ? rects[rects.length - 1] : code.getBoundingClientRect();
  const p = pane.getBoundingClientRect();
  const w = b.offsetWidth;
  const h = b.offsetHeight;
  const left = Math.max(p.left + 2, Math.min(r.right - w, p.right - w - 2));
  const top = r.top - h - 2 >= p.top ? r.top - h - 2 : r.bottom + 2;
  b.style.left = `${Math.round(left)}px`;
  b.style.top = `${Math.round(top)}px`;
}

/** For tests: the button, if it was made. */
export function inlineCopyButton(): HTMLButtonElement | null {
  return btn;
}
