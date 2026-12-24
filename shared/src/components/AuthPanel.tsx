import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { getFirebaseWebConfig, sendFirebasePhoneOtp } from "../lib/firebase-auth";
import { authService } from "../services/auth.service";

type AuthMode = "in" | "up" | "phone_otp" | "email_otp" | "recover";

export function AuthPanel({
  title,
  subtitle,
  allowSignup = true,
  onAuthenticated,
}: {
  title?: string;
  subtitle?: string;
  allowSignup?: boolean;
  onAuthenticated: () => void;
}) {
  const [mode, setMode] = useState<AuthMode>(allowSignup ? "up" : "in");
  const [busy, setBusy] = useState(false);

  const [phoneInput, setPhoneInput] = useState("");
  const [firebaseConfirm, setFirebaseConfirm] = useState<((code: string) => Promise<string>) | null>(
    null,
  );
  const [otpCode, setOtpCode] = useState("");
  const [emailInput, setEmailInput] = useState("");
  const [emailStep, setEmailStep] = useState<"request" | "verify">("request");

  const providers = useQuery({
    queryKey: ["auth-providers"],
    queryFn: () => authService.getProvidersStatus(),
    staleTime: 60_000,
  });

  const firebaseWebReady =
    Boolean(getFirebaseWebConfig()) && Boolean(providers.data?.firebasePhoneEnabled);
  const brevoReady = Boolean(providers.data?.brevoEmailEnabled);

  async function submitPasswordAuth(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    try {
      if (mode === "in") {
        await authService.login(String(f.get("identifier")), String(f.get("password")));
        onAuthenticated();
      } else {
        await authService.register({
          fullName: String(f.get("full_name")),
          phone: String(f.get("phone") || ""),
          email: String(f.get("email") || ""),
          password: String(f.get("password")),
        });
        toast.success("Account created. Sign in with your phone number or email.");
        setMode("in");
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Authentication failed");
    } finally {
      setBusy(false);
    }
  }

  async function handleFirebaseSend(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const normalized = phoneInput.trim().startsWith("+")
        ? phoneInput.trim()
        : phoneInput.trim().startsWith("0")
          ? `+260${phoneInput.trim().slice(1)}`
          : phoneInput.trim();
      const res = await sendFirebasePhoneOtp(normalized, "shared-firebase-recaptcha");
      setFirebaseConfirm(() => res.confirm);
      toast.success("Verification SMS sent via Firebase.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not send Firebase OTP");
    } finally {
      setBusy(false);
    }
  }

  async function handleFirebaseVerify(e: React.FormEvent) {
    e.preventDefault();
    if (!firebaseConfirm) return;
    setBusy(true);
    try {
      const idToken = await firebaseConfirm(otpCode.trim());
      await authService.loginWithFirebase(idToken);
      onAuthenticated();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Invalid verification code");
    } finally {
      setBusy(false);
    }
  }

  async function handleBrevoRequest(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      if (mode === "email_otp") {
        await authService.requestEmailOtp(emailInput);
        toast.success("6-digit sign-in code sent via Brevo.");
      } else {
        await authService.requestRecovery(emailInput);
        toast.success("If an account matches that email, a recovery code has been sent.");
      }
      setEmailStep("verify");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Email request failed");
    } finally {
      setBusy(false);
    }
  }

  async function handleBrevoVerify(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    try {
      if (mode === "email_otp") {
        await authService.verifyEmailOtp(emailInput, String(f.get("code")));
        onAuthenticated();
      } else {
        await authService.resetPassword(
          emailInput,
          String(f.get("code")),
          String(f.get("new_password")),
        );
        toast.success("Password updated. Please sign in.");
        setMode("in");
        setEmailStep("request");
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Verification failed");
    } finally {
      setBusy(false);
    }
  }

  const tabs: [AuthMode, string][] = [
    ...(allowSignup ? ([["up", "Sign up"]] as [AuthMode, string][]) : []),
    ["in", "Password"],
    ["phone_otp", "Phone OTP"],
    ["email_otp", "Email fallback"],
    ["recover", "Forgot password"],
  ];

  return (
    <div>
      {title && <h1 className="text-2xl font-semibold">{title}</h1>}
      {subtitle && <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>}

      <div className="mt-4 flex flex-wrap gap-1.5 text-xs font-semibold">
        {tabs.map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => {
              setMode(k);
              setEmailStep("request");
              setFirebaseConfirm(null);
            }}
            className={`rounded-full px-3 py-1.5 ${
              mode === k ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {(mode === "in" || mode === "up") && (
        <form onSubmit={submitPasswordAuth} className="mt-4 space-y-3 rounded-2xl bg-card p-5 shadow-sm">
          {mode === "up" ? (
            <>
              <input name="full_name" required placeholder="Full name" className="input" />
              <input
                name="phone"
                required
                minLength={9}
                type="tel"
                placeholder="Phone number (e.g. 0971234567)"
                className="input"
              />
              <input
                name="email"
                type="email"
                placeholder="Email (optional, for recovery)"
                className="input"
              />
            </>
          ) : (
            <input name="identifier" required placeholder="Phone number or email" className="input" />
          )}
          <input
            name="password"
            type="password"
            required
            minLength={mode === "in" ? 5 : 8}
            placeholder={mode === "in" ? "Password (or 5-digit staff PIN)" : "Password (8+ characters)"}
            className="input"
          />
          <button
            disabled={busy}
            className="w-full rounded-xl bg-primary py-3 font-bold text-primary-foreground disabled:opacity-60"
          >
            {mode === "in" ? "Sign in" : "Create account"}
          </button>
          {mode === "up" && (
            <p className="pt-1 text-center text-xs text-muted-foreground">
              Already have an account?{" "}
              <button
                type="button"
                onClick={() => setMode("in")}
                className="font-bold text-primary underline"
              >
                Log in
              </button>
            </p>
          )}
          {mode === "in" && allowSignup && (
            <p className="pt-1 text-center text-xs text-muted-foreground">
              New to Trip Agent?{" "}
              <button
                type="button"
                onClick={() => setMode("up")}
                className="font-bold text-primary underline"
              >
                Sign up
              </button>
            </p>
          )}
        </form>
      )}

      {mode === "phone_otp" && (
        <div className="mt-4 space-y-3 rounded-2xl bg-card p-5 shadow-sm">
          <div id="shared-firebase-recaptcha" />
          {!firebaseWebReady && (
            <p className="rounded-lg bg-secondary p-3 text-xs text-muted-foreground">
              Firebase Phone Auth requires server `FIREBASE_PROJECT_ID` and client `VITE_FIREBASE_*`
              config. Use Password or Email fallback meanwhile.
            </p>
          )}
          {!firebaseConfirm ? (
            <form onSubmit={handleFirebaseSend} className="space-y-3">
              <input
                type="tel"
                required
                value={phoneInput}
                onChange={(e) => setPhoneInput(e.target.value)}
                placeholder="Phone (e.g. +260971234567)"
                className="input"
              />
              <button
                disabled={busy || !firebaseWebReady}
                className="w-full rounded-xl bg-primary py-3 font-bold text-primary-foreground disabled:opacity-60"
              >
                {busy ? "Sending…" : "Send Firebase SMS code"}
              </button>
            </form>
          ) : (
            <form onSubmit={handleFirebaseVerify} className="space-y-3">
              <input
                required
                value={otpCode}
                onChange={(e) => setOtpCode(e.target.value)}
                placeholder="6-digit SMS code"
                className="input"
              />
              <button
                disabled={busy}
                className="w-full rounded-xl bg-primary py-3 font-bold text-primary-foreground disabled:opacity-60"
              >
                Verify & sign in
              </button>
            </form>
          )}
        </div>
      )}

      {(mode === "email_otp" || mode === "recover") && (
        <div className="mt-4 space-y-3 rounded-2xl bg-card p-5 shadow-sm">
          {!brevoReady && (
            <p className="rounded-lg bg-secondary p-3 text-xs text-muted-foreground">
              Brevo email service is not configured on the server (`BREVO_API_KEY`).
            </p>
          )}
          {emailStep === "request" ? (
            <form onSubmit={handleBrevoRequest} className="space-y-3">
              <input
                type="email"
                required
                value={emailInput}
                onChange={(e) => setEmailInput(e.target.value)}
                placeholder="Your email address"
                className="input"
              />
              <button
                disabled={busy || !brevoReady}
                className="w-full rounded-xl bg-primary py-3 font-bold text-primary-foreground disabled:opacity-60"
              >
                {busy ? "Sending…" : mode === "email_otp" ? "Send sign-in code" : "Send recovery code"}
              </button>
            </form>
          ) : (
            <form onSubmit={handleBrevoVerify} className="space-y-3">
              <input
                name="code"
                required
                pattern="\d{6}"
                placeholder="6-digit email code"
                className="input"
              />
              {mode === "recover" && (
                <input
                  name="new_password"
                  type="password"
                  required
                  minLength={8}
                  placeholder="New password (8+ characters)"
                  className="input"
                />
              )}
              <button
                disabled={busy}
                className="w-full rounded-xl bg-primary py-3 font-bold text-primary-foreground disabled:opacity-60"
              >
                {mode === "email_otp" ? "Verify & sign in" : "Update password"}
              </button>
            </form>
          )}
        </div>
      )}
    </div>
  );
}
