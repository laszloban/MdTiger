// What the paste listener reads at once, before the lazily loaded clipboard code is there (S15). Kept small: this
// file is in the startup chunk.

/** The first image file of a paste event's data, if any. */
export function imageFileOf(data: DataTransfer): File | null {
  for (const item of Array.from(data.items ?? [])) {
    if (item.kind === "file" && item.type.startsWith("image/")) {
      const f = item.getAsFile();
      if (f) return f;
    }
  }
  for (const f of Array.from(data.files ?? [])) if (f.type.startsWith("image/")) return f;
  return null;
}
