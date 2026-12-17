import postgres, { type Sql } from "postgres";
import { getEnv } from "../config/env.js";

export type DbRole = "anon" | "authenticated" | "service_role";

export interface DbAuthContext {
  role: DbRole;
  userId?: string | null;
}

let _sql: Sql | undefined;

export function getSql(): Sql {
  if (!_sql) {
    const env = getEnv();
    _sql = postgres(env.DATABASE_URL, {
      max: env.DB_POOL_MAX,
      idle_timeout: 20,
      connect_timeout: 10,
      prepare: true,
      onnotice: () => {},
    });
  }
  return _sql;
}

/**
 * Executes database work inside a transaction with PostgreSQL role and JWT claim
 * settings applied via SET LOCAL, preserving all RLS policies, triggers, and
 * SECURITY DEFINER invariants in standalone PostgreSQL.
 */
export async function withDbContext<T>(
  ctx: DbAuthContext,
  fn: (tx: postgres.TransactionSql) => Promise<T>,
): Promise<T> {
  const sql = getSql();
  return sql.begin(async (tx) => {
    const sub = ctx.userId ?? "";
    const claimsJson = JSON.stringify(sub ? { sub, role: ctx.role } : { role: ctx.role });

    await tx`SELECT set_config('request.jwt.claim.sub', ${sub}, true)`;
    await tx`SELECT set_config('request.jwt.claim.role', ${ctx.role}, true)`;
    await tx`SELECT set_config('request.jwt.claims', ${claimsJson}, true)`;

    if (ctx.role === "anon") {
      await tx.unsafe("SET LOCAL ROLE anon");
    } else if (ctx.role === "authenticated") {
      await tx.unsafe("SET LOCAL ROLE authenticated");
    } else {
      await tx.unsafe("SET LOCAL ROLE service_role");
    }

    return fn(tx);
  }) as Promise<T>;
}

export async function pingDb(): Promise<boolean> {
  try {
    await getSql()`SELECT 1`;
    return true;
  } catch {
    return false;
  }
}

export async function closeDb(): Promise<void> {
  if (_sql) {
    await _sql.end({ timeout: 5 });
    _sql = undefined;
  }
}
