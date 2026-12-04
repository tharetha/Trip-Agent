import { createServerFn } from '@tanstack/react-start';
import { requireSupabaseAuth } from '@/integrations/supabase/auth-middleware';
import { z } from 'zod';
export const getMyTrips = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator(z.object({ page: z.number().int().min(0).max(10000) }))
  .handler(async ({ data, context }) => {
    const { data: rows, error } = await context.supabase.from('bus_bookings')
      .select('id,ticket_code,passenger_name,seat_numbers,seats,payment_status,status,total,trips!inner(origin,destination,depart_at,eta_at,live_status,delay_minutes,status,operators(name)),pickup:trip_stops!bus_bookings_pickup_stop_id_fkey(name,stop_time),dropoff:trip_stops!bus_bookings_dropoff_stop_id_fkey(name)')
      .eq('user_id', context.userId).order('created_at', { ascending: false }).range(data.page * 50, data.page * 50 + 49);
    if (error) throw new Error('Your trips could not be loaded. Please try again.');
    return rows;
  });
