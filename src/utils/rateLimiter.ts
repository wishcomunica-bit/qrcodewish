export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

export interface SlidingWindowLimiter {
  check: (key: string, now?: number) => RateLimitResult;
  reset: () => void;
}

/**
 * Extracts a normalized client IP address from standard proxy/Vercel headers.
 */
export function getClientIp(
  headers: Record<string, string | string[] | undefined>,
  fallbackIp?: string
): string {
  const xForwardedFor = headers['x-forwarded-for'];
  const rawXff = Array.isArray(xForwardedFor) ? xForwardedFor[0] : xForwardedFor;
  if (rawXff) {
    const first = rawXff.split(',')[0]?.trim();
    if (first) return first.slice(0, 64);
  }
  const xRealIp = headers['x-real-ip'];
  const rawReal = Array.isArray(xRealIp) ? xRealIp[0] : xRealIp;
  if (rawReal && rawReal.trim()) {
    return rawReal.trim().slice(0, 64);
  }
  return (fallbackIp || 'unknown').trim().slice(0, 64) || 'unknown';
}

/**
 * Lightweight sliding-window in-memory rate limiter with bounded memory usage.
 * Designed for defense-in-depth throttling on API and redirect endpoints.
 */
export function createSlidingWindowRateLimiter(options: {
  maxRequests: number;
  windowMs: number;
  maxKeys?: number;
}): SlidingWindowLimiter {
  const maxRequests = Math.max(1, Math.floor(options.maxRequests));
  const windowMs = Math.max(1000, Math.floor(options.windowMs));
  const maxKeys = Math.max(100, Math.floor(options.maxKeys ?? 5000));
  const buckets = new Map<string, number[]>();

  function pruneExpired(now: number) {
    const cutoff = now - windowMs;
    for (const [k, timestamps] of buckets) {
      const kept = timestamps.filter((t) => t > cutoff);
      if (kept.length === 0) buckets.delete(k);
      else buckets.set(k, kept);
    }
    while (buckets.size > maxKeys) {
      const oldestKey = buckets.keys().next().value;
      if (oldestKey === undefined) break;
      buckets.delete(oldestKey);
    }
  }

  return {
    check(rawKey: string, now = Date.now()): RateLimitResult {
      const key = String(rawKey || 'unknown').slice(0, 128);
      if (buckets.size >= maxKeys) {
        pruneExpired(now);
      }

      const cutoff = now - windowMs;
      const existing = buckets.get(key) || [];
      const active = existing.filter((t) => t > cutoff);

      if (active.length >= maxRequests) {
        buckets.set(key, active);
        const oldestInWindow = active[0] ?? now;
        const retryAfterMs = Math.max(1000, oldestInWindow + windowMs - now);
        return {
          allowed: false,
          remaining: 0,
          retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
        };
      }

      active.push(now);
      buckets.set(key, active);
      return {
        allowed: true,
        remaining: Math.max(0, maxRequests - active.length),
        retryAfterSeconds: 0,
      };
    },
    reset() {
      buckets.clear();
    },
  };
}
