import { withDbContext } from "../db/client.js";
import { invalidateTripCaches } from "../modules/trips/trips.service.js";

export async function sweepExpiredBookingHolds(): Promise<string[]> {
  const rows = await withDbContext({ role: "service_role" }, async (tx) => {
    return tx<{ affected: string[] | null }[]>`
      SELECT public.expire_unpaid_booking_holds() AS affected
    `;
  });

  const tripIds = rows[0]?.affected ?? [];
  for (const tripId of tripIds) {
    await invalidateTripCaches(tripId);
  }
  return tripIds;
}

export function startHoldSweeper(intervalMs = 60_000): () => void {
  const timer = setInterval(() => {
    sweepExpiredBookingHolds()
      .then((trips) => {
        if (trips.length > 0 && process.env["NODE_ENV"] !== "test") {
          console.log(`[sweeper] Released expired seat holds for ${trips.length} trip(s)`);
        }
      })
      .catch((err) => {
        console.error("[sweeper] Hold expiry sweep failed:", err);
      });
  }, intervalMs);

  timer.unref();
  return () => clearInterval(timer);
}
