// Resume detection (NFR-10, S10): a timer that fires much later than scheduled means the machine slept or hibernated. File
// watchers can miss changes made meanwhile, so the app re-checks every open file and retries failed images. Portable and
// needs nothing from the shell; the clock is injected so tests do not wait.

export interface ResumeOptions {
  /** A gap between two ticks longer than this is a resume. */
  gapMs?: number;
  /** A second resume within this time is ignored (one wake-up often shows twice). */
  debounceMs?: number;
}

export class ResumeDetector {
  private last: number;
  private lastFired: number | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private readonly gapMs: number;
  private readonly debounceMs: number;

  constructor(
    private readonly now: () => number,
    private readonly onResume: (gapMs: number) => void,
    opts: ResumeOptions = {},
  ) {
    this.gapMs = opts.gapMs ?? 5000;
    this.debounceMs = opts.debounceMs ?? 2000;
    this.last = now();
  }

  /** One look at the clock (the interval calls this once a second). True if it found a resume. */
  tick(): boolean {
    const t = this.now();
    const gap = t - this.last;
    this.last = t;
    if (gap <= this.gapMs) return false;
    if (this.lastFired !== null && t - this.lastFired < this.debounceMs) return false;
    this.lastFired = t;
    this.onResume(gap);
    return true;
  }

  start(intervalMs = 1000): void {
    this.stop();
    this.last = this.now();
    this.timer = setInterval(() => this.tick(), intervalMs);
  }

  stop(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
  }
}
