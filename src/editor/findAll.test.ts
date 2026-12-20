// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { createEditorState } from "./createEditor";
import type { FindOptions } from "./find";
import { findInDocs, MAX_PER_DOC, MAX_TOTAL, type FindAllSource } from "./findAll";
import { findAllSummary, renderFindAll } from "../ui/findAll";

const opts = (search: string, extra: Partial<FindOptions> = {}): FindOptions => ({ search, replace: "", caseSensitive: false, wholeWord: false, regexp: false, ...extra });
const doc = (id: string, text: string, title = `${id}.md`): FindAllSource => ({ id, title, state: createEditorState(text, "\n") });

describe("findInDocs", () => {
  const docs = [doc("a", "Apple pie\nno match here\napple tart, apple"), doc("b", "nothing"), doc("c", "Pineapple\n# APPLE")];

  it("lists the matches per tab in tab order, with line numbers; tabs without matches are left out", () => {
    const r = findInDocs(docs, opts("apple"));
    expect(r.total).toBe(5);
    expect(r.groups.map((g) => [g.docId, g.matches.length])).toEqual([
      ["a", 3],
      ["c", 2],
    ]);
    expect(r.groups[0].matches.map((m) => m.line)).toEqual([1, 3, 3]);
    expect(r.groups[0].matches[1]).toMatchObject({ before: "", match: "apple", after: " tart, apple" });
    expect(r.groups[1].title).toBe("c.md");
  });

  it("follows match case, whole word and regex like Source-mode find", () => {
    expect(findInDocs(docs, opts("apple", { caseSensitive: true })).total).toBe(3);
    expect(findInDocs(docs, opts("apple", { wholeWord: true })).total).toBe(4);
    const re = findInDocs(docs, opts("^#\\s+\\w+", { regexp: true }));
    expect(re.total).toBe(1);
    expect(re.groups[0].matches[0].match).toBe("# APPLE");
    // Plain searches are literal.
    expect(findInDocs(docs, opts("a.p")).total).toBe(0);
  });

  it("reports an invalid regex and an empty search", () => {
    expect(findInDocs(docs, opts("(", { regexp: true })).invalid).toBe(true);
    expect(findInDocs(docs, opts(""))).toEqual({ groups: [], total: 0, capped: false, invalid: false });
  });

  it("caps per tab and in all", () => {
    const many = doc("m", "x ".repeat(MAX_PER_DOC + 50));
    const r = findInDocs([many], opts("x"));
    expect(r.groups[0].matches).toHaveLength(MAX_PER_DOC);
    expect(r.groups[0].capped).toBe(true);
    expect(r.capped).toBe(true);
    const tabs = Array.from({ length: 8 }, (_, i) => doc(`t${i}`, "x ".repeat(MAX_PER_DOC)));
    const all = findInDocs(tabs, opts("x"));
    expect(all.total).toBe(MAX_TOTAL);
    expect(all.capped).toBe(true);
  });

  it("cuts long lines around the match", () => {
    const long = "word ".repeat(40) + "TARGET" + " tail".repeat(60);
    const m = findInDocs([doc("l", long)], opts("TARGET")).groups[0].matches[0];
    expect(m.before.startsWith("...")).toBe(true);
    expect(m.after.endsWith("...")).toBe(true);
    expect(m.before.length + m.match.length + m.after.length).toBeLessThan(220);
  });
});

describe("the result list", () => {
  it("shows a summary, one group per tab and one row per match; a click picks it", () => {
    const docs = [doc("a", "one apple\ntwo apples"), doc("b", "apple")];
    const r = findInDocs(docs, opts("apple"));
    const list = document.createElement("div");
    const picks: unknown[] = [];
    renderFindAll(list, r, true, "b", (p) => picks.push(p));
    expect(list.querySelector(".find-all-summary")!.textContent).toBe("3 results in 2 tabs");
    expect([...list.querySelectorAll(".find-all-group")].map((g) => g.classList.contains("active"))).toEqual([false, true]);
    const rows = list.querySelectorAll<HTMLButtonElement>(".find-all-row");
    expect(rows).toHaveLength(3);
    expect(rows[1].querySelector(".find-all-hit")!.textContent).toBe("apple");
    rows[1].click();
    expect(picks).toEqual([{ docId: "a", from: 14, to: 19 }]);
  });

  it("summaries", () => {
    const none = { groups: [], total: 0, capped: false, invalid: false };
    expect(findAllSummary(none, false)).toBe("Type to search all open tabs");
    expect(findAllSummary(none, true)).toBe("No results in the open tabs");
    expect(findAllSummary({ ...none, invalid: true }, true)).toBe("Invalid regex");
  });
});
