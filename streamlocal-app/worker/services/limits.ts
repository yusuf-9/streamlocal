export interface RateLimitPolicy {
  name: string;
  limit: number;
  periodSeconds: number;
}

export interface RateLimitService {
  check(key: string, policy: RateLimitPolicy): Promise<boolean>;
}

/** Local deterministic adapter. Replace with Cloudflare edge controls before exposing expensive APIs. */
export class InMemoryRateLimitFake implements RateLimitService {
  private readonly attempts = new Map<string, number[]>();

  async check(
    key: string,
    policy: RateLimitPolicy,
    now = Date.now(),
  ): Promise<boolean> {
    const bucketKey = `${policy.name}:${key}`;
    const threshold = now - policy.periodSeconds * 1000;
    const recent = (this.attempts.get(bucketKey) ?? []).filter(
      (time) => time > threshold,
    );
    if (recent.length >= policy.limit) {
      this.attempts.set(bucketKey, recent);
      return false;
    }
    recent.push(now);
    this.attempts.set(bucketKey, recent);
    return true;
  }
}
