// The clipboard code of S15 is loaded on first use (or when the app is idle), not at startup: it only runs on paste
// and copy (NFR-01, the entry-chunk budget in tools/check-bundle.mjs). A copy event must fill the clipboard at once,
// so the copy handlers use `clipboardImpl()` and fall back to the browser's own copy while it is still null.

export type ClipboardImpl = typeof import("./impl");

let impl: ClipboardImpl | null = null;
let pending: Promise<ClipboardImpl> | null = null;

/** The loaded module, or null if it is not there yet. */
export function clipboardImpl(): ClipboardImpl | null {
  return impl;
}

/** Loads the module (once); a failed load can be retried. */
export function loadClipboardImpl(): Promise<ClipboardImpl> {
  pending ??= import("./impl").then(
    (m) => (impl = m),
    (e) => {
      pending = null;
      throw e;
    },
  );
  return pending;
}

/** Tests: forget the loaded module (the next use goes through `loadClipboardImpl` again). */
export function forgetClipboardImplForTests(): void {
  impl = null;
  pending = null;
}
