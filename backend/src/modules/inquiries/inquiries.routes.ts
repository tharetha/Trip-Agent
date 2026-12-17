import { Hono } from "hono";
import { optionalAuth, type AppVariables } from "../../middleware/auth.js";
import { rateLimit } from "../../middleware/rate-limit.js";
import { createInquirySchema } from "./inquiries.schemas.js";
import { createInquiry } from "./inquiries.service.js";

export const inquiriesRoutes = new Hono<{ Variables: AppVariables }>();

const inquiryLimiter = rateLimit({ keyPrefix: "inquiries", limit: 5, windowSeconds: 60 });

inquiriesRoutes.use("*", optionalAuth);

inquiriesRoutes.post("/", inquiryLimiter, async (c) => {
  const body = createInquirySchema.parse(await c.req.json());
  const auth = c.get("auth");
  const result = await createInquiry(
    auth ? { role: "authenticated", userId: auth.userId } : { role: "anon" },
    body,
  );
  return c.json(result, 201);
});
