import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEditorState } from "../editor/createEditor";
import { ATTACH_LEAD, ATTACH_SLICE, LARGE_BLOCKS, RenderedView } from "./view";

const N = LARGE_BLOCKS + 700;
const text = Array.from({ length: N }, (_, i) => (i % 50 === 0 ? `## Heading ${i}` : `Paragraph ${i}.`)).join("\n\n") + "\n";

function make() {
  const state = createEditorState(text, "\n");
  const view = new RenderedView(() => state);
  document.body.append(view.el);
  view.setActive(true);
  return { view, state };
}

describe("a big rendered document goes into the page in slices", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("shows the first blocks at once and the rest in slices, ids and footnotes last", () => {
    const { view } = make();
    expect(view.doc.hasAttribute("data-large")).toBe(true);
    expect(view.doc.children.length).toBe(ATTACH_LEAD);
    vi.advanceTimersByTime(0);
    expect(view.doc.children.length).toBe(ATTACH_LEAD + ATTACH_SLICE);
    vi.runAllTimers();
    expect(view.doc.children.length).toBe(N);
    expect(view.doc.querySelectorAll("h2[id]").length).toBe(Math.ceil(N / 50));
    expect(view.blockRanges().length).toBe(N);
  });

  it("a position in the part that is not in the page yet brings the rest in at once", () => {
    const { view } = make();
    const pos = text.indexOf(`Paragraph ${N - 3}.`);
    const el = view.elementAt(pos);
    expect(el).not.toBeNull();
    expect(el!.isConnected).toBe(true);
    expect(el!.textContent).toBe(`Paragraph ${N - 3}.`);
    expect(view.doc.children.length).toBe(N);
  });

  it("an id lookup sees every heading, and a new render finds the whole page", () => {
    const { view } = make();
    expect(view.elementById("heading-1500")?.textContent).toBe("Heading 1500");
    const { view: v2 } = make();
    v2.invalidate();
    vi.runAllTimers();
    expect(v2.doc.children.length).toBe(N);
  });

  it("a small document is attached at once and has no data-large", () => {
    const state = createEditorState("# A\n\ntext\n", "\n");
    const view = new RenderedView(() => state);
    view.setActive(true);
    expect(view.doc.hasAttribute("data-large")).toBe(false);
    expect(view.doc.children.length).toBe(2);
  });
});
