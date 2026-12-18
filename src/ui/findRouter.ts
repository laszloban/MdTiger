// One find bar, two backends (S11): the source editor's and the rendered view's. The router picks the one that
// belongs to what the reader is looking at: Rendered -> rendered, Source -> source, Split -> the side that
// had the focus last. When that changes while the bar is open, the old backend is cleared and the new one gets
// the query, so the highlighting follows.

import type { FindBackend, FindCount, FindOptions } from "../editor/find";

export type FindSide = "source" | "rendered";

export class FindRouter implements FindBackend {
  private options: FindOptions | null = null;
  private last: FindSide | null = null;

  constructor(
    private readonly backends: Record<FindSide, FindBackend>,
    /** Which side the reader is on now. */
    private readonly pick: () => FindSide,
  ) {}

  /** The backend for the current side; switches over first if the side changed. */
  private cur(): FindBackend {
    const side = this.pick();
    if (side !== this.last) {
      if (this.last) this.backends[this.last].clear();
      this.last = side;
      if (this.options) this.backends[side].setQuery(this.options);
    }
    return this.backends[side];
  }

  /** The side that is searched now (tests). */
  get side(): FindSide {
    return this.pick();
  }

  setQuery(options: FindOptions): void {
    this.options = options;
    this.cur().setQuery(options);
  }
  reveal(): boolean {
    return this.cur().reveal();
  }
  next(): boolean {
    return this.cur().next();
  }
  prev(): boolean {
    return this.cur().prev();
  }
  replaceCurrent(): boolean {
    return this.cur().replaceCurrent();
  }
  replaceAll(): number {
    return this.cur().replaceAll();
  }
  count(): FindCount {
    return this.cur().count();
  }
  currentIndex(): number {
    return this.cur().currentIndex();
  }
  sourceCount(): FindCount | null {
    return this.cur().sourceCount?.() ?? null;
  }
  clear(): void {
    this.options = null;
    this.last = null;
    this.backends.source.clear();
    this.backends.rendered.clear();
  }
  onChange(cb: () => void): () => void {
    const a = this.backends.source.onChange(cb);
    const b = this.backends.rendered.onChange(cb);
    return () => {
      a();
      b();
    };
  }
}
