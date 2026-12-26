/** Fixed windows in memory: enough for a single server process. */
export class RateLimiter {
  private readonly limit: number;
  private readonly windowMs: number;
  private windowStart = 0;
  private readonly counts = new Map<string, number>();

  constructor(limit: number, windowMs: number) {
    this.limit = limit;
    this.windowMs = windowMs;
  }

  allow(key: string, now = Date.now()): boolean {
    if (now - this.windowStart >= this.windowMs) {
      this.windowStart = now;
      this.counts.clear();
    }
    const count = (this.counts.get(key) ?? 0) + 1;
    this.counts.set(key, count);
    return count <= this.limit;
  }
}
