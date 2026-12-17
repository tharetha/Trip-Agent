import { beforeAll, describe, expect, it } from "vitest";
import { cacheDel, cacheGetJson, cacheSetJson, pingRedis } from "../cache/redis.js";

describe("redis cache fail-open behavior when REDIS_URL is unset", () => {
  beforeAll(() => {
    process.env["DATABASE_URL"] = "postgres://postgres:postgres@localhost:5432/tripagent";
    delete process.env["REDIS_URL"];
  });

  it("reports disabled and returns null without throwing", async () => {
    await expect(pingRedis()).resolves.toBe("disabled");
    await expect(cacheGetJson("trips:search:::")).resolves.toBeNull();
    await expect(cacheSetJson("trips:search:::", { ok: true }, 15)).resolves.toBeUndefined();
    await expect(cacheDel("trips:search:::")).resolves.toBeUndefined();
  });
});
