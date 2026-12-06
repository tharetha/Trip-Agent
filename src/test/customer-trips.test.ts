import { describe, expect, it } from 'vitest';
import { tripGroup, qrToken, gpsIsFresh } from '@/lib/customer-trips';
describe('private customer travel rules',()=>{
 const now=Date.parse('2026-12-04T10:00:00Z');
 it('groups a future booking as upcoming',()=>expect(tripGroup('booked','scheduled','2026-12-05T10:00:00Z','on_time',now)).toBe('upcoming'));
 it('groups an arrived trip as completed',()=>expect(tripGroup('boarded','scheduled','2026-12-05T10:00:00Z','arrived',now)).toBe('completed'));
 it('groups elapsed trips as completed',()=>expect(tripGroup('booked','scheduled','2026-12-03T10:00:00Z','on_time',now)).toBe('completed'));
 it('prioritizes booking cancellation over completion',()=>expect(tripGroup('cancelled','scheduled','2026-12-03T10:00:00Z','arrived',now)).toBe('cancelled'));
 it('groups operator-cancelled trips as cancelled',()=>expect(tripGroup('booked','cancelled','2026-12-05T10:00:00Z','on_time',now)).toBe('cancelled'));
 it('accepts only an opaque 64-hex token in the QR',()=>expect(qrToken('TA1:'+'a'.repeat(64))).toBe('a'.repeat(64)));
 it('rejects passenger data or short booking codes as QR tokens',()=>expect(qrToken('PASSENGER John SEAT 2')).toBeNull());
 it('never displays a missing GPS feed as live',()=>expect(gpsIsFresh(null,now)).toBe(false));
 it('rejects stale GPS telemetry',()=>expect(gpsIsFresh('2026-12-04T09:54:59Z',now)).toBe(false));
 it('accepts fresh telemetry',()=>expect(gpsIsFresh('2026-12-04T09:59:00Z',now)).toBe(true));
 it('accepts telemetry exactly five minutes old',()=>expect(gpsIsFresh('2026-12-04T09:55:00Z',now)).toBe(true));
 it('rejects telemetry just beyond five minutes',()=>expect(gpsIsFresh('2026-12-04T09:54:59.999Z',now)).toBe(false));
 it('rejects future-dated telemetry',()=>expect(gpsIsFresh('2026-12-04T10:00:00.001Z',now)).toBe(false));
 it('rejects invalid timestamps',()=>expect(gpsIsFresh('invalid',now)).toBe(false));
});
