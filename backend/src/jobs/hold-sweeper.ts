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

export async function sweepComplianceExpiries(): Promise<{
  vehicleAlerts: number;
  docAlerts: number;
  frozenOperators: number;
}> {
  const rows = await withDbContext({ role: "service_role" }, async (tx) => {
    return tx<{ res: { vehicleAlerts: number; docAlerts: number; frozenOperators: number } }[]>`
      SELECT public.run_compliance_expiry_sweep() AS res
    `;
  });
  return rows[0]?.res ?? { vehicleAlerts: 0, docAlerts: 0, frozenOperators: 0 };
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

  // Run compliance expiry & operator re-KYC check on startup and every 6 hours
  const runCompliance = () => {
    sweepComplianceExpiries()
      .then((r) => {
        if ((r.vehicleAlerts || r.docAlerts || r.frozenOperators) && process.env["NODE_ENV"] !== "test") {
          console.log(
            `[compliance] Vehicle alerts: ${r.vehicleAlerts}, KYC alerts: ${r.docAlerts}, Frozen operators: ${r.frozenOperators}`,
          );
        }
      })
      .catch((err) => {
        console.error("[compliance] Sweep failed:", err);
      });
  };
  runCompliance();
  const complianceTimer = setInterval(runCompliance, 6 * 60 * 60 * 1000);

  timer.unref();
  complianceTimer.unref();
  return () => {
    clearInterval(timer);
    clearInterval(complianceTimer);
  };
}
