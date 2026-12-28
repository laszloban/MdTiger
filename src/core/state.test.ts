import { describe, expect, it, vi } from "vitest";
import { AppStateStore, parseSession, persistableSession } from "./state";

describe("app state", () => {
  it("reads what was stored, and ignores what is unusable", async () => {
    const host = {
      stateRead: async () => ({
        recent: ["C:\\a.md", 3, "c:\\A.md", "C:\\b.md"],
        lastMode: "split",
        folder: "C:\\docs",
        recentCommands: ["format.bold", 7],
        session: { tabs: [{ path: "C:\\a.md", id: "t1", mode: "source" }, { path: null, id: "t2" }, { path: "C:\\b.md", id: "t3", mode: "weird" }, { path: "C:\\c.md", id: "t4", mode: "live" }], active: "t3" },
      }),
      stateWrite: vi.fn(async () => {}),
    };
    const s = new AppStateStore(host);
    await s.load();
    expect(s.recent).toEqual(["C:\\a.md", "C:\\b.md"]);
    expect(s.lastMode).toBe("split");
    expect(s.recentCommands).toEqual(["format.bold"]);
    expect(s.pdfDir).toBeNull();
    expect(s.folder).toBe("C:\\docs");
    expect(s.session).toEqual({
      tabs: [
        { path: "C:\\a.md", id: "t1", mode: "source", fold: undefined },
        { path: "C:\\b.md", id: "t3", mode: undefined, fold: undefined },
        { path: "C:\\c.md", id: "t4", mode: "live", fold: undefined },
      ],
      active: "t3",
    });
  });

  it("starts empty with no file, a broken file or a failing read", async () => {
    for (const read of [async () => null, async () => ({ recent: "x", session: 5, lastMode: "nope" }), async () => Promise.reject(new Error("no"))]) {
      const s = new AppStateStore({ stateRead: read, stateWrite: async () => {} });
      await s.load();
      expect(s.recent).toEqual([]);
      expect(s.session).toBeNull();
      expect(s.lastMode).toBeNull();
    }
  });

  it("saves once after a burst of changes", async () => {
    vi.useFakeTimers();
    const write = vi.fn(async () => {});
    const s = new AppStateStore({ stateRead: async () => null, stateWrite: write }, 50);
    s.setRecent(["a"]);
    s.setLastMode("source");
    s.setRecent(["b", "a"]);
    expect(write).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(60);
    expect(write).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledWith({ recent: ["b", "a"], session: null, lastMode: "source", recentCommands: [], pdfDir: null, folder: null });
    vi.useRealTimers();
  });

  it("does not save when nothing changed", async () => {
    vi.useFakeTimers();
    const write = vi.fn(async () => {});
    const s = new AppStateStore({ stateRead: async () => null, stateWrite: write }, 50);
    s.setRecent([]);
    s.setLastMode("split");
    s.setLastMode("split");
    await vi.advanceTimersByTimeAsync(60);
    expect(write).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });
});

describe("the stored session", () => {
  it("keeps only tabs with a file, and the active one only if it is such a tab", () => {
    expect(
      persistableSession({
        tabs: [
          { path: null, id: "t1" },
          { path: "C:\\a.md", id: "t2", mode: "split" },
        ],
        active: "t1",
      }),
    ).toEqual({ tabs: [{ path: "C:\\a.md", id: "t2", mode: "split" }], active: null });
    expect(persistableSession({ tabs: [{ path: null, id: "t1" }], active: "t1" })).toBeNull();
  });

  it("parseSession drops tabs without a path or id and returns null when none is left", () => {
    expect(parseSession({ tabs: [{ path: "C:\\a.md" }], active: null })).toBeNull();
    expect(parseSession("x")).toBeNull();
  });
});
