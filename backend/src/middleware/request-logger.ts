import type { MiddlewareHandler } from "hono";

export const requestLogger: MiddlewareHandler = async (c, next) => {
  const start = Date.now();
  await next();
  const ms = Date.now() - start;
  const status = c.res.status;
  if (process.env["NODE_ENV"] !== "test") {
    console.log(`${c.req.method} ${c.req.path} -> ${status} (${ms}ms)`);
  }
};
