import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, apiFetch, getActiveSession, refreshActiveSession, setActiveSession } from "@/lib/api-client";

describe("api-client", () => {
  beforeEach(() => {
    setActiveSession(null);
    delete (window as unknown as { Capacitor?: unknown }).Capacitor;
    vi.restoreAllMocks();
  });

  it("attaches in-memory bearer token and includes credentials without touching localStorage", async () => {
    setActiveSession({
      accessToken: "test-access-token",
      expiresAt: new Date(Date.now() + 3600_000).toISOString(),
      user: {
        id: "00000000-0000-0000-0000-000000000001",
        email: "user@example.com",
        phone: "+260971234567",
        fullName: "Test User",
        jobTitle: null,
        roles: [],
        operatorRole: null,
        operatorId: null,
        operatorHasConductors: false,
      },
    });

    expect(window.localStorage.getItem("tripagent.session")).toBeNull();

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const res = await apiFetch<{ ok: boolean }>("/auth/me");
    expect(res.ok).toBe(true);
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const headers = init.headers as Headers;
    expect(headers.get("Authorization")).toBe("Bearer test-access-token");
    expect(init.credentials).toBe("include");
  });

  it("throws ApiError with backend message on error response", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: { code: "CONFLICT", message: "Seat taken" } }), {
        status: 409,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(apiFetch("/bookings", { method: "POST", auth: false })).rejects.toMatchObject({
      name: "ApiError",
      status: 409,
      code: "CONFLICT",
      message: "Seat taken",
    } satisfies Partial<ApiError>);
    expect(getActiveSession()).toBeNull();
  });

  it("uses Capacitor Preferences & X-Client-Platform=native when running inside native shell", async () => {
    const store = new Map<string, string>();
    (window as unknown as { Capacitor?: unknown }).Capacitor = {
      isNativePlatform: () => true,
      Plugins: {
        Preferences: {
          get: async ({ key }: { key: string }) => ({ value: store.get(key) ?? null }),
          set: async ({ key, value }: { key: string; value: string }) => {
            store.set(key, value);
          },
          remove: async ({ key }: { key: string }) => {
            store.delete(key);
          },
        },
      },
    };

    setActiveSession({
      accessToken: "native-access",
      refreshToken: "native-refresh-token-123456",
      expiresAt: new Date(Date.now() + 3600_000).toISOString(),
      user: {
        id: "00000000-0000-0000-0000-000000000002",
        email: null,
        phone: "+260971111111",
        fullName: "Driver One",
        jobTitle: "Coach Driver",
        roles: [],
        operatorRole: "driver",
        operatorId: "op-1",
        operatorHasConductors: false,
      },
    });

    await Promise.resolve();
    expect(store.get("tripagent.native.refresh")).toBe("native-refresh-token-123456");

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          accessToken: "rotated-access",
          refreshToken: "rotated-refresh-123456",
          expiresAt: new Date(Date.now() + 3600_000).toISOString(),
          user: getActiveSession()!.user,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const next = await refreshActiveSession();
    expect(next?.accessToken).toBe("rotated-access");
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const headers = init.headers as Headers;
    expect(headers.get("X-Client-Platform")).toBe("native");
    expect(init.body).toBe(JSON.stringify({ refreshToken: "native-refresh-token-123456" }));
  });
});
