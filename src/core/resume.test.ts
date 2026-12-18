import { describe, expect, it } from "vitest";
import { ResumeDetector } from "./resume";

function setup(opts = {}) {
  let t = 1000;
  const fired: number[] = [];
  const d = new ResumeDetector(() => t, (gap) => fired.push(gap), opts);
  return { d, fired, advance: (ms: number) => (t += ms) };
}

describe("ResumeDetector (timer-gap check)", () => {
  it("stays quiet while the ticks are one second apart", () => {
    const { d, fired, advance } = setup();
    for (let i = 0; i < 20; i++) {
      advance(1000);
      expect(d.tick()).toBe(false);
    }
    expect(fired).toEqual([]);
  });
  it("tolerates a busy page (gap up to 5 s)", () => {
    const { d, fired, advance } = setup();
    advance(5000);
    expect(d.tick()).toBe(false);
    expect(fired).toEqual([]);
  });
  it("reports a gap over 5 s once, with its length", () => {
    const { d, fired, advance } = setup();
    advance(8 * 3600 * 1000);
    expect(d.tick()).toBe(true);
    expect(fired).toEqual([8 * 3600 * 1000]);
    advance(1000);
    expect(d.tick()).toBe(false);
  });
  it("debounces a second wake-up right after the first", () => {
    const { d, fired, advance } = setup({ debounceMs: 10_000 });
    advance(60_000);
    d.tick();
    advance(6000);
    expect(d.tick()).toBe(false);
    advance(60_000);
    expect(d.tick()).toBe(true);
    expect(fired.length).toBe(2);
  });
  it("uses the given thresholds", () => {
    const { d, advance } = setup({ gapMs: 500 });
    advance(600);
    expect(d.tick()).toBe(true);
  });
});
