import { sleep } from "@waslaeuftin/helpers/sleep";

export class RateLimitedQueue {
  private activeRequests = 0;
  private readonly maxConcurrent: number;
  private readonly minDelayMs: number;
  private expectedNextRequestTime = 0;
  private readonly waiting: (() => void)[] = [];

  constructor(maxConcurrent: number = 3, minDelayMs: number = 334) {
    this.maxConcurrent = maxConcurrent;
    this.minDelayMs = minDelayMs; // ~3 requests per second
  }

  async run<T>(fn: () => Promise<T>): Promise<T> {
    // A finished request hands its slot to the longest waiting one.
    if (this.activeRequests >= this.maxConcurrent)
      await new Promise<void>((resolve) => this.waiting.push(resolve));
    else this.activeRequests++;

    // Enforce minimum delay between requests atomically
    const now = Date.now();
    const targetTime = Math.max(now, this.expectedNextRequestTime);
    this.expectedNextRequestTime = targetTime + this.minDelayMs;

    const delay = targetTime - now;
    if (delay > 0) {
      await sleep(delay);
    }

    try {
      return await fn();
    } finally {
      const next = this.waiting.shift();
      if (next) next();
      else this.activeRequests--;
    }
  }
}
