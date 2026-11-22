import { Link } from "@tanstack/react-router";
import { useState } from "react";

const nav = [
  { to: "/", label: "Buses" },
  { to: "/track", label: "Track ticket" },
  { to: "/operator", label: "For operators" },
  { to: "/holidays", label: "Holidays" },
  { to: "/contact", label: "Contact" },
] as const;

export function SiteHeader() {
  const [open, setOpen] = useState(false);
  return (
    <header className="sticky top-0 z-40 border-b bg-background/90 backdrop-blur">
      <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3">
        <Link to="/" className="font-display text-2xl font-semibold text-primary">
          Trip Agent<span className="text-accent">.</span>
        </Link>
        <nav className="hidden gap-6 text-sm font-semibold md:flex">
          {nav.map((n) => (
            <Link key={n.to} to={n.to} className="hover:text-accent" activeProps={{ className: "text-accent" }} activeOptions={{ exact: true }}>
              {n.label}
            </Link>
          ))}
        </nav>
        <a href="https://wa.me/260970000000" className="hidden rounded-full bg-accent px-4 py-2 text-sm font-bold text-accent-foreground md:inline-block">
          WhatsApp us
        </a>
        <button aria-label="Menu" className="md:hidden text-2xl" onClick={() => setOpen(!open)}>☰</button>
      </div>
      {open && (
        <nav className="flex flex-col gap-3 border-t px-4 py-4 font-semibold md:hidden">
          {nav.map((n) => (
            <Link key={n.to} to={n.to} onClick={() => setOpen(false)}>{n.label}</Link>
          ))}
          <a href="https://wa.me/260970000000" className="text-accent">WhatsApp us</a>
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
          <p className="mt-2 max-w-sm text-sm opacity-80">Zambia's home for intercity bus tickets. Pay in Kwacha via Mobile Money or card.</p>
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
