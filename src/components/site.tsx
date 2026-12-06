import { Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Menu, LogOut } from 'lucide-react';
import { useSession } from "@/hooks/use-session";
import { supabase } from "@/integrations/supabase/client";

const nav = [
  { to: "/", label: "Buses" },
  { to: '/my-trips', label: 'My Trips' },
  { to: "/track", label: "Track ticket" },
  { to: "/operator", label: "For operators" },
  { to: "/holidays", label: "Holidays" },
  { to: "/contact", label: "Contact" },
] as const;

export function SiteHeader() {
  const [open, setOpen] = useState(false);
  const { user, ready } = useSession();
  const qc = useQueryClient();
  const navigate = useNavigate();
  async function signOut() { await qc.cancelQueries(); qc.clear(); await supabase.auth.signOut(); setOpen(false); navigate({to:'/auth',search:{redirect:'/'},replace:true}); }
  return (
    <header className="sticky top-0 z-40 border-b bg-background/90 backdrop-blur">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3">
        <Link to="/" className="font-display text-2xl font-semibold text-primary">
          Trip Agent<span className="text-accent">.</span>
        </Link>
        <nav className="hidden gap-4 text-sm font-semibold lg:flex">
          {nav.map((n) => (
            <Link key={n.to} to={n.to} className="hover:text-accent" activeProps={{ className: "text-accent" }} activeOptions={{ exact: true }}>
              {n.label}
            </Link>
          ))}
        </nav>
        <div className="hidden items-center gap-2 lg:flex">
          {ready && (user ? (
            <Button variant="outline" onClick={signOut}><LogOut className="size-4"/> Sign out</Button>
          ) : (
            <Link to="/auth" search={{ redirect: "/" }} className="rounded-full bg-primary px-4 py-2 text-sm font-bold text-primary-foreground">Sign in</Link>
          ))}
        </div>
        <Button aria-label="Menu" variant="ghost" size="icon" className="lg:hidden" onClick={() => setOpen(!open)}><Menu/></Button>
      </div>
      {open && (
        <nav className="flex flex-col gap-3 border-t px-4 py-4 font-semibold lg:hidden">
          {nav.map((n) => (
            <Link key={n.to} to={n.to} onClick={() => setOpen(false)}>{n.label}</Link>
          ))}
          {user ? <Button variant="outline" onClick={signOut}>Sign out</Button>
            : <Link to="/auth" search={{ redirect: "/" }} className="text-accent" onClick={() => setOpen(false)}>Sign in</Link>}
        </nav>
      )}
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className="mt-20 bg-primary text-primary-foreground">
      <div className="mx-auto grid max-w-6xl gap-8 px-4 py-12 md:grid-cols-4">
        <div className="md:col-span-2">
          <p className="font-display text-2xl">Trip Agent<span className="text-accent">.</span></p>
          <p className="mt-2 max-w-sm text-sm opacity-80">Zambia's home for intercity bus tickets. Pay in Kwacha via Mobile Money or cash at boarding.</p>
        </div>
        <div className="text-sm opacity-90">
          <p className="mb-2 font-bold">Explore</p>
          <p><Link to="/">Bus tickets</Link></p>
          <p><Link to="/track">Track ticket</Link></p>
          <p><Link to="/holidays">Holiday packages</Link></p>
          <p><Link to="/contact">Contact</Link></p>
          <p><Link to="/admin">Owner login</Link></p>
        </div>
        <div className="text-sm opacity-90">
          <p className="mb-2 font-bold">Reach us</p>
          <p>Cairo Road, Lusaka</p>
          <p>+260 97 000 0000</p>
          <p>hello@tripagent.travel</p>
        </div>
      </div>
      <p className="border-t border-primary-foreground/20 py-4 text-center text-xs opacity-70">© 2026 Trip Agent. All rights reserved.</p>
    </footer>
  );
}
