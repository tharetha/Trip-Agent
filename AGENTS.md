<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.
<!-- LOVABLE:END -->
- Staff dashboard reads/updates bookings and inquiries with the browser client; RLS (has_role admin) is the security boundary, and the first account created becomes admin via the signup trigger.
- Exact seat bookings use the authenticated book_seats database transaction and unique trip/seat inventory; never insert reservations directly, because capacity and fares must be validated atomically.
- Seat choices live in trip search parameters so sign-in can return travellers to their selected seats; selected seats are not held until confirmation.
