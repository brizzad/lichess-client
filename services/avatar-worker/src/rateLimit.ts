// Per-isolate sliding-window rate limiter (0 KV reads/writes)
const MAX_RATE_LIMIT_BUCKETS = 4_000;
const rateLimitBuckets = new Map<string, number[]>();

export function resetRateLimitBuckets(): void {
  rateLimitBuckets.clear();
}

export function checkRateLimit(
  bucketKey: string,
  maxRequests: number,
  windowMs: number
): { allowed: true } | { allowed: false; retryAfterSec: number } {
  const now = Date.now();
  const cutoff = now - windowMs;
  const existing = rateLimitBuckets.get(bucketKey) ?? [];
  const recent = existing.filter((ts) => ts > cutoff);
  if (recent.length >= maxRequests) {
    const oldestInWindow = recent[0] ?? now;
    const retryAfterSec = Math.max(1, Math.ceil((oldestInWindow + windowMs - now) / 1000));
    rateLimitBuckets.set(bucketKey, recent);
    return { allowed: false, retryAfterSec };
  }
  recent.push(now);
  if (!rateLimitBuckets.has(bucketKey) && rateLimitBuckets.size >= MAX_RATE_LIMIT_BUCKETS) {
    const oldestKey = rateLimitBuckets.keys().next().value;
    if (oldestKey !== undefined) rateLimitBuckets.delete(oldestKey);
  }
  rateLimitBuckets.set(bucketKey, recent);
  return { allowed: true };
}
