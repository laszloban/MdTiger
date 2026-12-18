import { describe, expect, it } from "vitest";
import type { FindBackend, FindOptions } from "../editor/find";
import { FindRouter, type FindSide } from "./findRouter";

function fake(name: string, log: string[]): FindBackend {
  return {
    setQuery: (o) => void log.push(`${name}.setQuery(${o.search})`),
    reveal: () => (log.push(`${name}.reveal`), true),
    next: () => (log.push(`${name}.next`), true),
    prev: () => (log.push(`${name}.prev`), true),
    replaceCurrent: () => (log.push(`${name}.replaceCurrent`), true),
    replaceAll: () => (log.push(`${name}.replaceAll`), 2),
    count: () => ({ total: name === "source" ? 1 : 2, capped: false, invalid: false }),
    currentIndex: () => 0,
    clear: () => void log.push(`${name}.clear`),
    onChange: () => () => {},
    ...(name === "rendered" ? { sourceCount: () => ({ total: 9, capped: false, invalid: false }) } : {}),
  };
}
const q = (search: string): FindOptions => ({ search, replace: "", caseSensitive: false, wholeWord: false, regexp: false });

describe("FindRouter", () => {
  it("uses the backend of the current side and moves the query over when the side changes", () => {
    const log: string[] = [];
    let side: FindSide = "rendered";
    const r = new FindRouter({ source: fake("source", log), rendered: fake("rendered", log) }, () => side);
    r.setQuery(q("a"));
    expect(r.count().total).toBe(2);
    expect(r.sourceCount()?.total).toBe(9);
    side = "source";
    log.length = 0;
    r.next();
    expect(log).toEqual(["rendered.clear", "source.setQuery(a)", "source.next"]);
    expect(r.count().total).toBe(1);
    expect(r.sourceCount()).toBeNull();
  });

  it("clear clears both and forgets the query", () => {
    const log: string[] = [];
    const r = new FindRouter({ source: fake("source", log), rendered: fake("rendered", log) }, () => "source");
    r.setQuery(q("a"));
    log.length = 0;
    r.clear();
    expect(log.sort()).toEqual(["rendered.clear", "source.clear"]);
    log.length = 0;
    r.next();
    expect(log).toEqual(["source.next"]); // no query to hand over
  });

  it("replace goes to the current side", () => {
    const log: string[] = [];
    const r = new FindRouter({ source: fake("source", log), rendered: fake("rendered", log) }, () => "rendered");
    r.setQuery(q("a"));
    log.length = 0;
    expect(r.replaceAll()).toBe(2);
    r.replaceCurrent();
    expect(log).toEqual(["rendered.replaceAll", "rendered.replaceCurrent"]);
  });
});
