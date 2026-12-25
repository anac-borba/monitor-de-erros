export class RateLimiter {
  private buckets = new Map<string, { tokens: number; at: number }>();
  constructor(private perMinute: number, private burst = perMinute, private now = () => Date.now()) {}

  take(key: string): boolean {
    const t = this.now();
    const b = this.buckets.get(key) ?? { tokens: this.burst, at: t };
    b.tokens = Math.min(this.burst, b.tokens + ((t - b.at) / 60000) * this.perMinute);
    b.at = t;
    const ok = b.tokens >= 1;
    if (ok) b.tokens -= 1;
    this.buckets.set(key, b);
    if (this.buckets.size > 10000) this.sweep(t);
    return ok;
  }

  private sweep(t: number) {
    for (const [key, b] of this.buckets) if (t - b.at > 60000) this.buckets.delete(key);
    for (const key of this.buckets.keys()) { if (this.buckets.size <= 9000) break; this.buckets.delete(key); }
  }
}
