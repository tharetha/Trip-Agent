import { Redis } from "ioredis";
import { getEnv } from "../config/env.js";

let _redis: Redis | null = null;
let _disabled = false;

export function getRedis(): Redis | null {
  if (_disabled) return null;
  if (_redis) return _redis;

  const url = getEnv().REDIS_URL?.trim();
  if (!url) {
    _disabled = true;
    return null;
  }

  _redis = new Redis(url, {
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    connectTimeout: 2000,
    retryStrategy(times) {
      return Math.min(times * 250, 5000);
    },
  });

  _redis.on("error", (err) => {
    if (process.env["NODE_ENV"] !== "test") {
      console.warn("[redis] Cache connection warning:", err.message);
    }
  });

  return _redis;
}

export async function cacheGetJson<T>(key: string): Promise<T | null> {
  const client = getRedis();
  if (!client) return null;
  try {
    const raw = await client.get(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export async function cacheSetJson(key: string, value: unknown, ttlSeconds: number): Promise<void> {
  const client = getRedis();
  if (!client) return;
  try {
    await client.set(key, JSON.stringify(value), "EX", ttlSeconds);
  } catch {
    // Fail-open on cache write errors
  }
}

export async function cacheDel(...keys: string[]): Promise<void> {
  const client = getRedis();
  if (!client || keys.length === 0) return;
  try {
    await client.del(...keys);
  } catch {
    // Fail-open on cache delete errors
  }
}

export async function cacheDelByPrefix(prefix: string): Promise<void> {
  const client = getRedis();
  if (!client) return;
  try {
    let cursor = "0";
    do {
      const [nextCursor, keys] = await client.scan(cursor, "MATCH", `${prefix}*`, "COUNT", 100);
      cursor = nextCursor;
      if (keys.length > 0) {
        await client.del(...keys);
      }
    } while (cursor !== "0");
  } catch {
    // Fail-open on cache scan/delete errors
  }
}

export async function pingRedis(): Promise<"connected" | "disconnected" | "disabled"> {
  const client = getRedis();
  if (!client) return "disabled";
  try {
    const res = await client.ping();
    return res === "PONG" ? "connected" : "disconnected";
  } catch {
    return "disconnected";
  }
}

export async function closeRedis(): Promise<void> {
  if (_redis) {
    try {
      await _redis.quit();
    } catch {
      _redis.disconnect();
    }
    _redis = null;
  }
}
