/**
 * Knows how fresh the lists are, to decide about reloading them when the person returns to the window. Neither
 * switching windows back and forth nor a connection that gives no answer may lead to a burst of requests.
 */
export class Freshness {
  private loading = 0;
  private loadedAt = Number.NEGATIVE_INFINITY;

  constructor(private readonly now: () => number = Date.now) {}

  /** Runs one of the loads that fill the lists. */
  async whileLoading<T>(load: () => Promise<T>): Promise<T> {
    this.loading += 1;
    try {
      return await load();
    } finally {
      this.loading -= 1;
      this.loadedAt = this.now();
    }
  }

  get isWorthReloading(): boolean {
    return this.loading === 0 && this.now() - this.loadedAt >= 10_000;
  }
}
