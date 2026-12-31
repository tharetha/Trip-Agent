export interface AuthUser {
  id: string;
  email: string | null;
  phone: string | null;
  fullName: string | null;
  jobTitle: string | null;
  roles: string[];
  operatorRole: "owner" | "dispatcher" | "driver" | "conductor" | null;
  operatorId: string | null;
  operatorHasConductors: boolean;
  mustChangePassword?: boolean;
}

export interface ActiveSession {
  accessToken: string;
  expiresAt: string;
  user: AuthUser;
  refreshToken?: string;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

const API_BASE =
  (import.meta.env["VITE_API_BASE_URL"] as string | undefined)?.replace(/\/+$/, "") || "/api/v1";

interface CapacitorGlobal {
  isNativePlatform?: () => boolean;
  Plugins?: {
    Preferences?: {
      get: (opts: { key: string }) => Promise<{ value: string | null }>;
      set: (opts: { key: string; value: string }) => Promise<void>;
      remove: (opts: { key: string }) => Promise<void>;
    };
  };
}

function getCapacitor(): CapacitorGlobal | undefined {
  if (typeof window === "undefined") return undefined;
  return (window as unknown as { Capacitor?: CapacitorGlobal }).Capacitor;
}

export function isNativeRuntime(): boolean {
  return Boolean(getCapacitor()?.isNativePlatform?.());
}

const NATIVE_REFRESH_KEY = "tripagent.native.refresh";

async function readNativeRefreshToken(): Promise<string | null> {
  if (!isNativeRuntime()) return null;
  const prefs = getCapacitor()?.Plugins?.Preferences;
  if (prefs) {
    try {
      const res = await prefs.get({ key: NATIVE_REFRESH_KEY });
      return res.value ?? null;
    } catch {
      return null;
    }
  }
  return null;
}

async function writeNativeRefreshToken(token: string | null): Promise<void> {
  if (!isNativeRuntime()) return;
  const prefs = getCapacitor()?.Plugins?.Preferences;
  if (!prefs) return;
  try {
    if (token) await prefs.set({ key: NATIVE_REFRESH_KEY, value: token });
    else await prefs.remove({ key: NATIVE_REFRESH_KEY });
  } catch {
    // Ignore native storage errors
  }
}

export type AppScope = "web" | "mobile-user" | "mobile-crew";

let configuredAppScope: AppScope | null = null;

export function configureAppScope(scope: AppScope): void {
  configuredAppScope = scope;
}

export function getAppScope(): AppScope | null {
  return configuredAppScope;
}

// Web keeps accessToken in memory and refreshToken in an HttpOnly cookie.
// Native Capacitor apps keep refreshToken in Capacitor Preferences (not browser localStorage).
let currentSession: ActiveSession | null = null;
const listeners = new Set<(session: ActiveSession | null) => void>();

export function getActiveSession(): ActiveSession | null {
  return currentSession;
}

export function setActiveSession(session: ActiveSession | null): void {
  currentSession = session;
  if (isNativeRuntime()) {
    void writeNativeRefreshToken(session?.refreshToken ?? null);
  }
  for (const listener of listeners) {
    listener(session);
  }
}

export function subscribeSession(listener: (session: ActiveSession | null) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

let refreshInFlight: Promise<ActiveSession | null> | null = null;

export async function refreshActiveSession(): Promise<ActiveSession | null> {
  if (refreshInFlight) return refreshInFlight;

  refreshInFlight = (async () => {
    try {
      const native = isNativeRuntime();
      const nativeRefresh = native
        ? currentSession?.refreshToken ?? (await readNativeRefreshToken())
        : null;

      const headers = new Headers();
      if (configuredAppScope) {
        headers.set("X-TripAgent-App", configuredAppScope);
      }
      if (native) {
        headers.set("X-Client-Platform", "native");
        if (nativeRefresh) headers.set("Content-Type", "application/json");
      }

      const res = await fetch(`${API_BASE}/auth/refresh`, {
        method: "POST",
        credentials: "include",
        headers,
        ...(native && nativeRefresh ? { body: JSON.stringify({ refreshToken: nativeRefresh }) } : {}),
      });
      if (!res.ok) {
        setActiveSession(null);
        return null;
      }
      const next = (await res.json()) as ActiveSession;
      setActiveSession(next);
      return next;
    } catch {
      return currentSession;
    } finally {
      refreshInFlight = null;
    }
  })();

  return refreshInFlight;
}

function isExpiringSoon(expiresAt: string): boolean {
  const ms = new Date(expiresAt).getTime();
  return !Number.isFinite(ms) || ms - Date.now() < 30_000;
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit & { auth?: boolean } = {},
): Promise<T> {
  const { auth = true, headers: initHeaders, ...rest } = options;
  let session = currentSession;

  if (auth && (!session || isExpiringSoon(session.expiresAt))) {
    session = await refreshActiveSession();
  }

  const native = isNativeRuntime();

  const doRequest = async (active: ActiveSession | null) => {
    const headers = new Headers(initHeaders);
    if (rest.body !== undefined && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
    if (configuredAppScope) {
      headers.set("X-TripAgent-App", configuredAppScope);
    }
    if (native) {
      headers.set("X-Client-Platform", "native");
    }
    if (auth && active?.accessToken) {
      headers.set("Authorization", `Bearer ${active.accessToken}`);
    }
    return fetch(`${API_BASE}${path}`, {
      ...rest,
      credentials: "include",
      headers,
    });
  };

  let res = await doRequest(session);

  if (auth && res.status === 401) {
    const refreshed = await refreshActiveSession();
    if (refreshed) {
      res = await doRequest(refreshed);
    }
  }

  if (!res.ok) {
    let code = "REQUEST_FAILED";
    let message = `Request failed (${res.status})`;
    try {
      const errBody = (await res.json()) as { error?: { code?: string; message?: string } };
      if (errBody.error?.message) message = errBody.error.message;
      if (errBody.error?.code) code = errBody.error.code;
    } catch {
      // Keep fallback message
    }
    throw new ApiError(res.status, code, message);
  }

  return (await res.json()) as T;
}
