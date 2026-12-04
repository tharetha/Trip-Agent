import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/_authenticated/admin")({
  head: () => ({
    meta: [
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { title: "Staff dashboard — Trip Agent" },
      { name: "description", content: "Review and update traveller bookings and inquiries." },
      { property: "og:title", content: "Staff dashboard — Trip Agent" },
      { property: "og:description", content: "Trip Agent staff dashboard." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: Admin,
});

const STATUSES = ["new", "contacted", "confirmed", "completed", "cancelled"] as const;

function Admin() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [tab, setTab] = useState<"bookings" | "inquiries" | "operators">("operators");

  const me = useQuery({
    queryKey: ["me"],
    queryFn: async () => {
      const { data: u } = await supabase.auth.getUser();
      const id = u.user!.id;
      const [{ data: profile }, { data: roles }] = await Promise.all([
        supabase.from("profiles").select("full_name, job_title").eq("id", id).maybeSingle(),
        supabase.from("user_roles").select("role").eq("user_id", id),
      ]);
      return { email: u.user!.email, profile, isAdmin: !!roles?.some((r) => r.role === "admin") };
    },
  });

  const rows = useQuery({
    queryKey: [tab],
    enabled: !!me.data?.isAdmin && tab !== "operators",
    queryFn: async () => {
      const { data, error } = await supabase.from(tab as "bookings").select("*").order("created_at", { ascending: false });
      if (error) throw error;
      return data as any[];
    },
  });

  async function update(id: string, patch: { status?: string; staff_notes?: string }) {
    const { error } = await supabase.from(tab as "bookings").update(patch).eq("id", id);
    if (error) { toast.error("Couldn't save. Try again."); return; }
    toast.success("Saved");
    qc.invalidateQueries({ queryKey: [tab] });
  }

  async function signOut() {
    await qc.cancelQueries();
    qc.clear();
    await supabase.auth.signOut();
    navigate({ to: "/auth", search: { redirect: "/" }, replace: true });
  }

  if (me.isLoading) return <main className="mx-auto max-w-6xl px-4 py-12">Loading…</main>;
  if (!me.data?.isAdmin)
    return (
      <main className="mx-auto max-w-md px-4 py-16 text-center">
        <h1 className="text-2xl font-semibold">No access</h1>
        <p className="mt-2 text-muted-foreground">This account doesn't have dashboard access.</p>
        <button onClick={signOut} className="mt-4 underline">Sign out</button>
      </main>
    );

  const list = rows.data ?? [];
  const counts = STATUSES.map((s) => [s, list.filter((r) => r.status === s).length] as const);

  return (
    <main className="mx-auto max-w-6xl px-4 py-10">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-semibold">Staff dashboard</h1>
          <p className="text-sm text-muted-foreground">
            {me.data.profile?.full_name || me.data.email} · {me.data.profile?.job_title ?? "Manager"}
          </p>
        </div>
        <button onClick={signOut} className="rounded-full border px-4 py-2 text-sm font-semibold">Sign out</button>
      </div>

      <div className="mt-6 flex gap-2">
        {(["operators", "bookings", "inquiries"] as const).map((t) => (
          <button key={t} onClick={() => setTab(t)}
            className={`rounded-full px-4 py-2 text-sm font-bold capitalize ${tab === t ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}>
            {t}
          </button>
        ))}
      </div>

      {tab === "operators" ? <Operators /> : <>
      <div className="mt-4 flex flex-wrap gap-2 text-xs">
        {counts.map(([s, n]) => (
          <span key={s} className="rounded-full bg-secondary px-3 py-1 capitalize">{s}: <b>{n}</b></span>
        ))}
      </div>

      <div className="mt-6 space-y-4">
        {rows.isLoading && <p>Loading…</p>}
        {!rows.isLoading && list.length === 0 && <p className="text-muted-foreground">Nothing here yet.</p>}
        {list.map((r) => (
          <article key={r.id} className="rounded-2xl border bg-card p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                {tab === "bookings" ? (
                  <>
                    <p className="text-xs font-bold uppercase text-accent">{r.kind}</p>
                    <p className="font-display text-lg">{r.origin} → {r.destination}</p>
                    <p className="text-sm text-muted-foreground">
                      {r.depart_date ?? "—"}{r.return_date ? ` to ${r.return_date}` : ""}
                    </p>
                    <p className="mt-1 text-sm">{r.traveler_name} · <a className="underline" href={`tel:${r.phone}`}>{r.phone}</a></p>
                  </>
                ) : (
                  <>
                    <p className="font-display text-lg">{r.name}</p>
                    <p className="text-sm">{r.contact}</p>
                    <p className="mt-2 whitespace-pre-wrap text-sm text-muted-foreground">{r.message}</p>
                  </>
                )}
                <p className="mt-2 text-xs text-muted-foreground">Received {new Date(r.created_at).toLocaleString()}</p>
              </div>
              <select value={r.status} onChange={(e) => update(r.id, { status: e.target.value })}
                aria-label="Status" className="rounded-xl border bg-background px-3 py-2 text-sm capitalize">
                {STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
            <form className="mt-3 flex gap-2" onSubmit={(e) => {
              e.preventDefault();
              update(r.id, { staff_notes: String(new FormData(e.currentTarget).get("notes")) });
            }}>
              <input name="notes" defaultValue={r.staff_notes ?? ""} placeholder="Staff notes…" className="flex-1 rounded-xl border bg-background px-3 py-2 text-sm" />
              <button className="rounded-xl bg-accent px-4 text-sm font-bold text-accent-foreground">Save</button>
            </form>
          </article>
        ))}
      </div>
      </>}
    </main>
  );
}

function Operators() {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["admin-operators"],
    queryFn: async () => {
      const { data, error } = await supabase.from("operators").select("*").order("created_at", { ascending: false });
      if (error) throw error;
      return data;
    },
  });
  async function setApproved(id: string, approved: boolean) {
    const { error } = await supabase.from("operators").update({ approved }).eq("id", id);
    if (error) { toast.error("Couldn't save"); return; }
    toast.success(approved ? "Operator approved" : "Operator hidden");
    qc.invalidateQueries({ queryKey: ["admin-operators"] });
  }
  return (
    <div className="mt-6 space-y-3">
      {q.data?.length === 0 && <p className="text-muted-foreground">No bus operators have registered yet.</p>}
      {q.data?.map((o) => (
        <article key={o.id} className="flex items-center justify-between gap-3 rounded-2xl border bg-card p-4">
          <div><p className="font-semibold">{o.name}</p><p className="text-sm text-muted-foreground">{o.phone} · joined {new Date(o.created_at).toLocaleDateString()}</p></div>
          <button onClick={() => setApproved(o.id, !o.approved)} className={`rounded-full px-4 py-2 text-sm font-bold ${o.approved ? "border" : "bg-accent text-accent-foreground"}`}>
            {o.approved ? "Approved · hide" : "Approve"}
          </button>
        </article>
      ))}
    </div>
  );
}
