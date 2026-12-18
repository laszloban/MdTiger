import { describe, expect, it } from "vitest";
import { HISTORY_MAX, NavHistory, type NavEntry } from "./history";

const at = (pos: number, tabId = "t1", path: string | null = "a.md"): NavEntry => ({ tabId, path, sourcePos: pos });

describe("NavHistory", () => {
  it("starts empty", () => {
    const h = new NavHistory();
    expect(h.canBack).toBe(false);
    expect(h.canForward).toBe(false);
    expect(h.back(at(0))).toBeNull();
    expect(h.forward(at(0))).toBeNull();
  });

  it("goes back to where the reader jumped from, and forward again", () => {
    const h = new NavHistory();
    h.push(at(10));
    h.push(at(20, "t2", "b.md"));
    expect(h.canBack).toBe(true);
    const e1 = h.back(at(30, "t2", "b.md"));
    expect(e1).toEqual(at(20, "t2", "b.md"));
    const e2 = h.back(at(20, "t2", "b.md"));
    expect(e2).toEqual(at(10));
    expect(h.canBack).toBe(false);
    expect(h.canForward).toBe(true);
    expect(h.forward(at(10))).toEqual(at(20, "t2", "b.md"));
    expect(h.forward(at(20, "t2", "b.md"))).toEqual(at(30, "t2", "b.md"));
    expect(h.canForward).toBe(false);
  });

  it("a new jump after going back drops the forward entries", () => {
    const h = new NavHistory();
    h.push(at(1));
    h.push(at(2));
    h.back(at(3));
    expect(h.canForward).toBe(true);
    h.push(at(5));
    expect(h.canForward).toBe(false);
    expect(h.back(at(6))).toEqual(at(5));
    expect(h.back(at(5))).toEqual(at(1));
  });

  it("keeps at most HISTORY_MAX entries, the oldest go first", () => {
    const h = new NavHistory();
    for (let i = 0; i < HISTORY_MAX + 20; i++) h.push(at(i));
    expect(h.size).toBe(HISTORY_MAX);
    let last: NavEntry | null = null;
    let n = 0;
    for (let e = h.back(at(-1)); e; e = h.back(at(-1))) {
      last = e;
      n++;
    }
    expect(n).toBe(HISTORY_MAX);
    expect(last?.sourcePos).toBe(20);
  });

  it("the same place twice in a row is stored once", () => {
    const h = new NavHistory();
    h.push(at(7));
    h.push(at(7));
    expect(h.back(at(9))).toEqual(at(7));
    expect(h.canBack).toBe(false);
  });

  it("prune removes entries by predicate", () => {
    const h = new NavHistory();
    h.push(at(1, "t1", null));
    h.push(at(2, "t2", "b.md"));
    h.prune((e) => e.path !== null);
    expect(h.back(at(3))).toEqual(at(2, "t2", "b.md"));
    expect(h.canBack).toBe(false);
  });
});
