import { serve } from "@hono/node-server";
import { runMigrations } from "../db/migrate.js";
import { createApp } from "./app.js";
import { getEnv } from "./config/env.js";
import { closeRedis } from "./cache/redis.js";
import { closeDb } from "./db/client.js";
import { startHoldSweeper } from "./jobs/hold-sweeper.js";

async function main() {
  const env = getEnv();

  if (env.RUN_MIGRATIONS_ON_BOOT) {
    await runMigrations(env.DATABASE_URL);
  }

  const app = createApp();
  const server = serve(
    {
      fetch: app.fetch,
      port: env.PORT,
    },
    (info) => {
      console.log(`[backend] TripAgent API listening on http://0.0.0.0:${info.port}`);
    },
  );

  const stopHoldSweeper = startHoldSweeper(60_000);

  const shutdown = async (signal: string) => {
    console.log(`[backend] Received ${signal}, shutting down gracefully...`);
    stopHoldSweeper();
    server.close(async () => {
      await Promise.all([closeDb(), closeRedis()]);
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };

  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
}

main().catch((err) => {
  console.error("[backend] Fatal startup error:", err);
  process.exit(1);
});
