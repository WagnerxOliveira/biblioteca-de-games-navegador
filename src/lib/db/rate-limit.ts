interface BucketState {
  tokens: number;
  lastRefillMs: number;
}

const buckets = new Map<string, BucketState>();

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

/**
 * Token-bucket API rate limiter protecting Cloud Sync endpoints against abuse.
 */
export function checkRateLimit(
  identifier: string,
  capacity = 30,
  refillPerSecond = 0.5
): RateLimitResult {
  const now = Date.now();
  const existing = buckets.get(identifier);

  if (!existing) {
    buckets.set(identifier, { tokens: capacity - 1, lastRefillMs: now });
    return { allowed: true, remaining: capacity - 1, retryAfterSeconds: 0 };
  }

  const elapsedSec = Math.max(0, (now - existing.lastRefillMs) / 1000);
  const replenished = Math.min(capacity, existing.tokens + elapsedSec * refillPerSecond);

  if (replenished < 1) {
    const waitSec = Math.ceil((1 - replenished) / refillPerSecond);
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.max(1, waitSec),
    };
  }

  existing.tokens = replenished - 1;
  existing.lastRefillMs = now;

  // Periodic map pruning for bounded memory
  if (buckets.size > 5000) {
    const cutoff = now - 10 * 60 * 1000;
    for (const [key, state] of buckets.entries()) {
      if (state.lastRefillMs < cutoff) {
        buckets.delete(key);
      }
    }
  }

  return {
    allowed: true,
    remaining: Math.floor(existing.tokens),
    retryAfterSeconds: 0,
  };
}
