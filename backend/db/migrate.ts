import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import postgres from "postgres";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function resolveMigrationsDir(): string {
  // Works from both backend/db/migrate.ts (tsx) and backend/dist/db/migrate.js (compiled)
  const direct = path.join(__dirname, "migrations");
  return direct;
}

async function findMigrationsDir(): Promise<string> {
  const candidate1 = resolveMigrationsDir();
  try {
    await fs.access(candidate1);
    return candidate1;
  } catch {
    const candidate2 = path.resolve(__dirname, "../../db/migrations");
    await fs.access(candidate2);
    return candidate2;
  }
}

export async function runMigrations(databaseUrl?: string): Promise<string[]> {
  const url = databaseUrl ?? process.env["DATABASE_URL"];
  if (!url) {
    throw new Error("DATABASE_URL is required to run migrations");
  }

  const sql = postgres(url, { max: 1, connect_timeout: 15 });
  const appliedNow: string[] = [];

  try {
    await sql`
      CREATE TABLE IF NOT EXISTS public.schema_migrations (
        filename text PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT now()
      )
    `;

    const existingRows = await sql<{ filename: string }[]>`
      SELECT filename FROM public.schema_migrations
    `;
    const applied = new Set(existingRows.map((r) => r.filename));

    const migrationsDir = await findMigrationsDir();
    const files = (await fs.readdir(migrationsDir))
      .filter((f) => f.endsWith(".sql"))
      .sort((a, b) => a.localeCompare(b));

    for (const file of files) {
      if (applied.has(file)) continue;
      const fullPath = path.join(migrationsDir, file);
      const content = await fs.readFile(fullPath, "utf8");
      console.log(`[migrate] Applying ${file}...`);
      await sql.begin(async (tx) => {
        await tx.unsafe(content);
        await tx`INSERT INTO public.schema_migrations (filename) VALUES (${file})`;
      });
      appliedNow.push(file);
    }

    if (appliedNow.length === 0) {
      console.log("[migrate] Database schema is already up to date.");
    } else {
      console.log(`[migrate] Applied ${appliedNow.length} migration(s).`);
    }

    return appliedNow;
  } finally {
    await sql.end({ timeout: 5 });
  }
}

// Allow direct CLI execution: `tsx db/migrate.ts` or `node dist/db/migrate.js`
const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : "";
const currentPath = fileURLToPath(import.meta.url);
if (invokedPath === currentPath) {
  runMigrations().catch((err) => {
    console.error("[migrate] Migration failed:", err);
    process.exit(1);
  });
}
