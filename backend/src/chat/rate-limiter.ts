/** Sliding-window rate limiter, keyed by user (not by socket). */
export class RateLimiter {
  private readonly hits = new Map<string, number[]>();

  constructor(private readonly max: number, private readonly windowMs: number) {}

  /** Returns 0 when the action is allowed, otherwise the ms to wait before retrying. */
  check(key: string, now = Date.now()): number {
    const recent = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    if (recent.length >= this.max) {
      this.hits.set(key, recent);
      return this.windowMs - (now - recent[0]);
    }
    recent.push(now);
    this.hits.set(key, recent);
    return 0;
  }

  forget(key: string) {
    this.hits.delete(key);
  }
}
