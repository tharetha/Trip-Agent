"""Run against a different signed-in traveler and an existing test booking.
Set TEST_BOOKING_REFERENCE and TEST_TRIP_ID, then run with Python.
Requires a fresh lovable auth-session test account without operator membership.
Does not mutate bookings or expose QR tokens/session credentials.
"""
import asyncio
import os
from playwright.async_api import async_playwright
from lovable_playwright_defaults import signed_in_context

async def main():
    reference = os.environ['TEST_BOOKING_REFERENCE']
    trip = os.environ['TEST_TRIP_ID']
    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True)
        context = await signed_in_context(browser)
        page = await context.new_page()
        api = {}
        def request(req):
            if '/rest/v1/' in req.url:
                api.update(base=req.url.split('/rest/v1/')[0]+'/rest/v1/', headers=req.headers)
        page.on('request', request)
        await page.goto('http://localhost:8080/my-trips', wait_until='networkidle')
        assert await page.get_by_role('heading', name='My Trips', exact=True).count() == 1
        assert await page.get_by_role('link', name='View ticket').count() == 0
        await page.goto(f'http://localhost:8080/ticket/{reference}', wait_until='networkidle')
        assert await page.get_by_role('heading', name='Ticket not found in your account').count() == 1
        response = await context.request.post(api['base']+'rpc/get_ticket', headers=api['headers'], data={'_code': reference})
        assert response.status == 200 and await response.json() == []
        response = await context.request.get(api['base']+f'passenger_tickets?select=id&trip_id=eq.{trip}', headers=api['headers'])
        assert response.status == 200 and await response.json() == []
        response = await context.request.patch(api['base']+f'passenger_tickets?trip_id=eq.{trip}', headers=api['headers'], data={'used_at':None})
        assert response.status >= 400
        response = await context.request.post(api['base']+'rpc/verify_passenger_ticket', headers=api['headers'], data={'_token':'a'*64, '_trip':trip, '_board':True})
        assert response.status >= 400
        await page.goto('http://localhost:8080/verify', wait_until='networkidle')
        assert await page.get_by_role('heading', name='Staff access required').count() == 1
        print('Other traveler cannot read booking, QR tickets, or board passengers; staff-only screen verified.')
        await browser.close()

asyncio.run(main())
