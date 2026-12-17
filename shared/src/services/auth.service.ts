import {
  apiFetch,
  getActiveSession,
  refreshActiveSession,
  setActiveSession,
  subscribeSession,
  type ActiveSession,
  type AuthUser,
} from "../lib/api-client";

export type { ActiveSession, AuthUser };

export interface AuthProvidersStatus {
  firebasePhoneEnabled: boolean;
  brevoEmailEnabled: boolean;
}

export const authService = {
  getSession(): ActiveSession | null {
    return getActiveSession();
  },

  subscribe: subscribeSession,

  async ensureSession(): Promise<ActiveSession | null> {
    const existing = getActiveSession();
    if (existing) {
      const exp = new Date(existing.expiresAt).getTime();
      if (Number.isFinite(exp) && exp - Date.now() >= 30_000) {
        return existing;
      }
    }
    return refreshActiveSession();
  },

  getProvidersStatus(): Promise<AuthProvidersStatus> {
    return apiFetch<AuthProvidersStatus>("/auth/providers", { auth: false });
  },

  async login(identifier: string, password: string): Promise<ActiveSession> {
    const session = await apiFetch<ActiveSession>("/auth/login", {
      method: "POST",
      auth: false,
      body: JSON.stringify({ identifier, password }),
    });
    setActiveSession(session);
    return session;
  },

  async loginWithFirebase(idToken: string, fullName?: string): Promise<ActiveSession> {
    const session = await apiFetch<ActiveSession>("/auth/firebase", {
      method: "POST",
      auth: false,
      body: JSON.stringify({ idToken, fullName }),
    });
    setActiveSession(session);
    return session;
  },

  async requestEmailOtp(email: string): Promise<{ ok: true }> {
    return apiFetch<{ ok: true }>("/auth/email-otp/request", {
      method: "POST",
      auth: false,
      body: JSON.stringify({ email }),
    });
  },

  async verifyEmailOtp(email: string, code: string, fullName?: string): Promise<ActiveSession> {
    const session = await apiFetch<ActiveSession>("/auth/email-otp/verify", {
      method: "POST",
      auth: false,
      body: JSON.stringify({ email, code, fullName }),
    });
    setActiveSession(session);
    return session;
  },

  async requestRecovery(email: string): Promise<{ ok: true }> {
    return apiFetch<{ ok: true }>("/auth/recovery/request", {
      method: "POST",
      auth: false,
      body: JSON.stringify({ email }),
    });
  },

  async resetPassword(email: string, code: string, newPassword: string): Promise<{ ok: true }> {
    return apiFetch<{ ok: true }>("/auth/recovery/reset", {
      method: "POST",
      auth: false,
      body: JSON.stringify({ email, code, newPassword }),
    });
  },

  async register(input: {
    fullName: string;
    phone?: string;
    email?: string;
    password: string;
  }): Promise<{ id: string; email: string | null; phone: string | null }> {
    const data = await apiFetch<{
      user: { id: string; email: string | null; phone: string | null };
    }>("/auth/register", {
      method: "POST",
      auth: false,
      body: JSON.stringify(input),
    });
    return data.user;
  },

  async updateProfile(input: {
    fullName: string;
    phone?: string;
    email?: string;
  }): Promise<AuthUser> {
    const data = await apiFetch<{ user: AuthUser }>("/auth/profile", {
      method: "PATCH",
      body: JSON.stringify(input),
    });
    const existing = getActiveSession();
    if (existing) {
      setActiveSession({ ...existing, user: data.user });
    }
    return data.user;
  },

  async changePassword(input: { currentPassword?: string; newPassword: string }): Promise<{ ok: true }> {
    const res = await apiFetch<{ ok: true }>("/auth/change-password", {
      method: "POST",
      body: JSON.stringify(input),
    });
    const existing = getActiveSession();
    if (existing) {
      setActiveSession({
        ...existing,
        user: { ...existing.user, mustChangePassword: false },
      });
    }
    return res;
  },

  async logout(): Promise<void> {
    try {
      await apiFetch("/auth/logout", {
        method: "POST",
        auth: false,
      });
    } catch {
      // Clear memory session even if offline
    } finally {
      setActiveSession(null);
    }
  },
};
