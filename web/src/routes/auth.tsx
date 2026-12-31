import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { getFirebaseWebConfig, sendFirebasePhoneOtp } from "@shared/lib/firebase-auth";
import { authService } from "@/services/auth.service";
import { operatorService } from "@/services/operator.service";
import {
  OperatorDocUploads,
  type StagedOperatorDoc,
} from "@/components/operator-doc-uploads";

/** Only allow same-site paths as a post-sign-in destination. */
function safePath(p: unknown) {
  return typeof p === "string" && p.startsWith("/") && !p.startsWith("//") ? p : "/";
}

export const Route = createFileRoute("/auth")({
  validateSearch: (s: Record<string, unknown>): { redirect: string } => ({
    redirect: safePath(s["redirect"]),
  }),
  head: () => ({
    meta: [
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { title: "Sign in — Trip Agent" },
      {
        name: "description",
        content: "Sign in or create your Trip Agent account to book bus tickets and manage your trips.",
      },
      { property: "og:title", content: "Sign in — Trip Agent" },
      { property: "og:description", content: "Your Trip Agent account." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: AuthPage,
});

type AuthMode = "in" | "up" | "phone_otp" | "email_otp" | "recover";

function AuthPage() {
  const navigate = useNavigate();
  const { redirect } = Route.useSearch();
  const isOperatorSignupFlow = redirect.startsWith("/operator");
  const [mode, setMode] = useState<AuthMode>("in");
  const [busy, setBusy] = useState(false);

  // Operator signup logo & PDF documents
  const [logoDataUrl, setLogoDataUrl] = useState("");
  const [operatorDocs, setOperatorDocs] = useState<StagedOperatorDoc[]>([]);

  // Firebase Phone OTP state
  const [phoneInput, setPhoneInput] = useState("");
  const [firebaseConfirm, setFirebaseConfirm] = useState<((code: string) => Promise<string>) | null>(
    null,
  );
  const [otpCode, setOtpCode] = useState("");

  // Brevo Email OTP & Recovery state
  const [emailInput, setEmailInput] = useState("");
  const [emailStep, setEmailStep] = useState<"request" | "verify">("request");

  const providers = useQuery({
    queryKey: ["auth-providers"],
    queryFn: () => authService.getProvidersStatus(),
    staleTime: 60_000,
  });

  const firebaseWebReady = Boolean(getFirebaseWebConfig()) && Boolean(providers.data?.firebasePhoneEnabled);
  const brevoReady = Boolean(providers.data?.brevoEmailEnabled);

  function routeAfterAuth(user: { roles: string[]; operatorRole: string | null }) {
    if (user.roles.includes("admin")) {
      navigate({ to: redirect.startsWith("/admin") ? redirect : "/admin" });
      return;
    }
    if (user.operatorRole === "owner") {
      const ownerAllowed =
        redirect.startsWith("/operator") ||
        redirect.startsWith("/buses") ||
        redirect.startsWith("/my-trips");
      navigate({ to: ownerAllowed ? redirect : "/operator" });
      return;
    }
    navigate({ to: redirect });
  }

  async function submitPasswordAuth(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    try {
      if (mode === "in") {
        const session = await authService.login(String(f.get("identifier")), String(f.get("password")));
        routeAfterAuth(session.user);
      } else if (isOperatorSignupFlow) {
        const businessName = String(f.get("business_name") || "").trim();
        const businessEmail = String(f.get("business_email") || "").trim();
        const phone = String(f.get("phone") || "").trim();
        const tpin = String(f.get("tpin") || "").trim();
        const password = String(f.get("password") || "");

        await authService.register({
          fullName: businessName,
          phone,
          email: businessEmail,
          password,
        });

        // Automatically sign in so we can attach the company record, TPIN, logo & PDFs in one step
        await authService.login(businessEmail || phone, password);

        await operatorService.register({
          name: businessName,
          phone,
          tpin,
          ...(logoDataUrl ? { logoDataUrl } : {}),
          documents: operatorDocs.map(({ docLabel, fileName, mimeType, fileBase64 }) => ({
            docLabel,
            fileName,
            mimeType,
            fileBase64,
          })),
        });

        toast.success(
          "Operator account created! Your business documents are queued for Admin verification.",
        );
        navigate({ to: redirect });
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
      const res = await sendFirebasePhoneOtp(normalized, "firebase-recaptcha");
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
      const session = await authService.loginWithFirebase(idToken);
      routeAfterAuth(session.user);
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
        toast.success("6-digit sign-in code sent to your email via Brevo.");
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
        const session = await authService.verifyEmailOtp(emailInput, String(f.get("code")));
        routeAfterAuth(session.user);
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

  const containerWidth = isOperatorSignupFlow && mode === "up" ? "max-w-xl" : "max-w-md";

  return (
    <main className={`mx-auto ${containerWidth} px-4 py-14`}>
      <h1 className="text-3xl font-semibold">
        {mode === "in"
          ? "Welcome back"
          : mode === "up"
            ? isOperatorSignupFlow
              ? "Register your operator account"
              : "Create your account"
            : mode === "phone_otp"
              ? "Phone verification"
              : mode === "email_otp"
                ? "Email code sign-in"
                : "Reset password"}
      </h1>
      <p className="mt-1 text-sm text-muted-foreground">
        {isOperatorSignupFlow && mode === "up"
          ? "Enter your business details, TPIN, company logo, and up to 5 legal PDF documents for Admin verification."
          : redirect.startsWith("/trip/")
            ? "Sign in to finish booking your seats (Guest browsing remains open)."
            : "Sign in with your phone number or email to book and manage tickets."}
      </p>

      <div className="mt-5 flex flex-wrap gap-1.5 text-xs font-semibold">
        {(
          [
            ["in", "Password"],
            ["up", "Sign up"],
            ["phone_otp", "Phone OTP"],
            ["email_otp", "Email fallback"],
            ["recover", "Forgot password"],
          ] as const
        ).map(([k, label]) => (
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
        <form onSubmit={submitPasswordAuth} className="mt-5 space-y-3 rounded-2xl border bg-card p-6 shadow-sm">
          {mode === "up" && isOperatorSignupFlow ? (
            <>
              <input
                name="business_name"
                required
                placeholder="Business Name (e.g. Mazhandu Family Bus)"
                className="input"
              />
              <input
                name="business_email"
                type="email"
                required
                placeholder="Business Email"
                className="input"
              />
              <div className="grid gap-3 sm:grid-cols-2">
                <input
                  name="phone"
                  required
                  minLength={9}
                  type="tel"
                  placeholder="Phone Number (e.g. 0971234567)"
                  className="input"
                />
                <input
                  name="tpin"
                  required
                  minLength={4}
                  maxLength={40}
                  placeholder="TPIN (Tax Payer ID)"
                  className="input uppercase"
                />
              </div>
              <input
                name="password"
                type="password"
                required
                minLength={8}
                placeholder="Password (8+ characters)"
                className="input"
              />

              <OperatorDocUploads
                logoDataUrl={logoDataUrl}
                onLogoChange={setLogoDataUrl}
                docs={operatorDocs}
                onDocsChange={setOperatorDocs}
              />
            </>
          ) : mode === "up" ? (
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
                placeholder="Email (optional, recommended for recovery)"
                className="input"
              />
              <input
                name="password"
                type="password"
                required
                minLength={8}
                placeholder="Password (8+ characters)"
                className="input"
              />
            </>
          ) : (
            <>
              <input
                name="identifier"
                required
                placeholder="Phone number or email"
                className="input"
              />
              <input
                name="password"
                type="password"
                required
                minLength={8}
                placeholder="Password (8+ characters)"
                className="input"
              />
            </>
          )}
          <button
            disabled={busy}
            className="w-full rounded-xl bg-primary py-3 font-bold text-primary-foreground disabled:opacity-60"
          >
            {busy
              ? "Please wait…"
              : mode === "in"
                ? "Sign in"
                : isOperatorSignupFlow
                  ? "Create Operator Account & Submit Documents"
                  : "Create account"}
          </button>
        </form>
      )}

      {mode === "phone_otp" && (
        <div className="mt-5 space-y-3 rounded-2xl bg-card p-6 shadow-sm">
          <div id="firebase-recaptcha" />
          {!firebaseWebReady && (
            <p className="rounded-lg bg-secondary p-3 text-xs text-muted-foreground">
              Firebase Phone Auth requires `FIREBASE_PROJECT_ID` on the server and `VITE_FIREBASE_*`
              config on the client. Use Password or Email fallback meanwhile.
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
        <div className="mt-5 space-y-3 rounded-2xl bg-card p-6 shadow-sm">
          {!brevoReady && (
            <p className="rounded-lg bg-secondary p-3 text-xs text-muted-foreground">
              Brevo transactional email is not configured on the server (`BREVO_API_KEY`).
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
    </main>
  );
}
