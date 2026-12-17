import { useEffect, useState } from "react";
import { authService, type ActiveSession, type AuthUser } from "../services/auth.service";

/** Client-side session for showing signed-in UI. Security is enforced by the backend and database. */
export function useSession() {
  const [session, setSession] = useState<ActiveSession | null>(authService.getSession());
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let active = true;
    authService.ensureSession().then((s) => {
      if (active) {
        setSession(s);
        setReady(true);
      }
    });
    const unsubscribe = authService.subscribe((s) => {
      if (active) setSession(s);
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  return { session, user: (session?.user ?? null) as AuthUser | null, ready };
}
