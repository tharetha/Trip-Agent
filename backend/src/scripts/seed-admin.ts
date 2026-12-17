import { closeDb, withDbContext } from "../db/client.js";
import { hashPassword } from "../modules/auth/auth.service.js";

async function main() {
  const email = (process.argv[2] ?? process.env["ADMIN_EMAIL"] ?? "").trim().toLowerCase();
  const password = process.argv[3] ?? process.env["ADMIN_PASSWORD"] ?? "";
  const fullName = (process.argv[4] ?? process.env["ADMIN_NAME"] ?? "Platform Admin").trim();

  if (!email || !email.includes("@")) {
    console.error("Usage: npm run seed:admin -- <email> <password> [fullName]");
    console.error("Or set ADMIN_EMAIL and ADMIN_PASSWORD environment variables.");
    process.exit(1);
  }

  await withDbContext({ role: "service_role" }, async (tx) => {
    const existing = await tx<{ id: string }[]>`
      SELECT id FROM auth.users WHERE lower(email) = ${email} LIMIT 1
    `;

    let userId = existing[0]?.id;
    if (!userId) {
      if (password.length < 8) {
        throw new Error("Password of at least 8 characters is required when creating a new admin account");
      }
      const passwordHash = await hashPassword(password);
      const meta = JSON.stringify({ full_name: fullName });
      const created = await tx<{ id: string }[]>`
        INSERT INTO auth.users (email, password_hash, email_verified, raw_user_meta_data)
        VALUES (${email}, ${passwordHash}, true, ${meta}::jsonb)
        RETURNING id
      `;
      userId = created[0]?.id;
      console.log(`[seed:admin] Created user ${email} (${userId})`);
    } else {
      console.log(`[seed:admin] Found existing user ${email} (${userId})`);
    }

    if (!userId) {
      throw new Error("Could not resolve admin user ID");
    }

    await tx`
      INSERT INTO public.user_roles (user_id, role)
      VALUES (${userId}::uuid, 'admin'::public.app_role)
      ON CONFLICT (user_id, role) DO NOTHING
    `;
    console.log(`[seed:admin] Ensured 'admin' role for ${email}`);
  });

  await closeDb();
}

main().catch((err) => {
  console.error("[seed:admin] Failed:", err);
  process.exit(1);
});
