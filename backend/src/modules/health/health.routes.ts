import { Hono } from "hono";
import { pingRedis } from "../../cache/redis.js";
import { pingDb } from "../../db/client.js";

export const healthRoutes = new Hono();

healthRoutes.get("/", async (c) => {
  const [dbOk, redisStatus] = await Promise.all([pingDb(), pingRedis()]);
  const healthy = dbOk && redisStatus !== "disconnected";
  return c.json(
    {
      status: healthy ? "ok" : "degraded",
      db: dbOk ? "connected" : "disconnected",
      redis: redisStatus,
      timestamp: new Date().toISOString(),
    },
    healthy ? 200 : 503,
  );
});
