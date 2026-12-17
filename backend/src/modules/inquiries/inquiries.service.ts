import { withDbContext, type DbAuthContext } from "../../db/client.js";

export async function createInquiry(
  ctx: DbAuthContext,
  input: { name: string; contact: string; message: string },
): Promise<{ ok: true }> {
  await withDbContext(ctx, async (tx) => {
    await tx`
      INSERT INTO public.inquiries (name, contact, message)
      VALUES (${input.name}, ${input.contact}, ${input.message})
    `;
  });
  return { ok: true };
}
