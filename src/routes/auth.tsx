import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/auth")({
  head: () => ({
    meta: [
      { title: "Staff sign in — Trip Agent" },
      { name: "description", content: "Sign in to the Trip Agent staff dashboard." },
      { property: "og:title", content: "Staff sign in — Trip Agent" },
      { property: "og:description", content: "Staff access to bookings and inquiries." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: AuthPage,
});

function AuthPage() {
  const navigate = useNavigate();
  const [mode, setMode] = useState<"in" | "up">("in");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const email = String(f.get("email"));
    const password = String(f.get("password"));
    setBusy(true);
    if (mode === "in") {
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      setBusy(false);
      if (error) { toast.error(error.message); return; }
      navigate({ to: "/admin" });
    } else {
      const { error } = await supabase.auth.signUp({
        email, password,
        options: { emailRedirectTo: `${window.location.origin}/admin`, data: { full_name: String(f.get("full_name")) } },
      });
      setBusy(false);
      if (error) { toast.error(error.message); return; }
      toast.success("Check your email to confirm your account, then sign in.");
      setMode("in");
    }
  }

  return (
    <main className="mx-auto max-w-sm px-4 py-16">
      <h1 className="text-3xl font-semibold">{mode === "in" ? "Staff sign in" : "Create owner account"}</h1>
      <form onSubmit={submit} className="mt-6 space-y-3 rounded-2xl bg-card p-6 shadow-sm">
        {mode === "up" && <input name="full_name" required placeholder="Full name" className="w-full rounded-xl border bg-background px-3 py-3" />}
        <input name="email" type="email" required placeholder="Email" className="w-full rounded-xl border bg-background px-3 py-3" />
        <input name="password" type="password" required minLength={8} placeholder="Password" className="w-full rounded-xl border bg-background px-3 py-3" />
        <button disabled={busy} className="w-full rounded-xl bg-primary py-3 font-bold text-primary-foreground disabled:opacity-60">
          {mode === "in" ? "Sign in" : "Create account"}
        </button>
      </form>
      <button onClick={() => setMode(mode === "in" ? "up" : "in")} className="mt-4 text-sm text-muted-foreground underline">
        {mode === "in" ? "First time? Create the owner account" : "Already have an account? Sign in"}
      </button>
    </main>
  );
}
