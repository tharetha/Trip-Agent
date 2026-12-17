import type { MiddlewareHandler } from "hono";
import { getRedis } from "../cache/redis.js";

interface RateLimitOptions {
  keyPrefix: string;
  limit: number;
  windowSeconds: number;
}

const memoryCounters = new Map<string, { count: number; resetAt: number }>();

function getClientIp(headers: Headers): string {
  const xff = headers.get("x-forwarded-for");
  if (xff) {
    const first = xff.split(",")[0]?.trim();
    if (first) return first;
  }
  return headers.get("x-real-ip")?.trim() || "unknown";
}

/**
 * Redis-backed fixed-window rate limiter with an in-memory fallback when Redis
 * is unavailable or disabled in unit tests.
 */
export function rateLimit(opts: RateLimitOptions): MiddlewareHandler {
  return async (c, next) => {
    const ip = getClientIp(c.req.raw.headers);
    const key = `ratelimit:${opts.keyPrefix}:${ip}`;
    const redis = getRedis();

    let count = 0;
    let ttlSec = opts.windowSeconds;

    if (redis) {
      try {
        count = await redis.incr(key);
        if (count === 1) {
          await redis.expire(key, opts.windowSeconds);
        } else {
          const ttl = await redis.ttl(key);
          if (ttl > 0) ttlSec = ttl;
        }
      } catch {
        // Fail-open to in-memory counter if Redis transiently fails
        count = 0;
      }
    }

    if (count === 0) {
      const now = Date.now();
      const entry = memoryCounters.get(key);
      if (!entry || entry.resetAt <= now) {
        memoryCounters.set(key, { count: 1, resetAt: now + opts.windowSeconds * 1000 });
        count = 1;
        ttlSec = opts.windowSeconds;
      } else {
        entry.count += 1;
        count = entry.count;
        ttlSec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
      }
    }

    c.header("X-RateLimit-Limit", String(opts.limit));
    c.header("X-RateLimit-Remaining", String(Math.max(0, opts.limit - count)));

    if (count > opts.limit) {
      c.header("Retry-After", String(ttlSec));
      return c.json(
        {
          error: {
            code: "RATE_LIMITED",
            message: `Too many requests. Please wait ${ttlSec} seconds and try again.`,
          },
        },
        429,
      );
    }

    return next();
  };
}
