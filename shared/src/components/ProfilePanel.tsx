import { useEffect, useState } from "react";
import { KeyRound, Mail, Phone, ShieldAlert, UserCheck } from "lucide-react";
import { toast } from "sonner";
import { useSession } from "../hooks/use-session";
import { authService } from "../services/auth.service";

export function ProfilePanel({
  roleLabel,
  subtitle,
  onUpdated,
}: {
  roleLabel?: string;
  subtitle?: string;
  onUpdated?: () => void;
}) {
  const { user } = useSession();
  const [fullName, setFullName] = useState(user?.fullName ?? "");
  const [phone, setPhone] = useState(user?.phone ?? "");
  const [email, setEmail] = useState(user?.email ?? "");
  const [savingProfile, setSavingProfile] = useState(false);

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [savingPassword, setSavingPassword] = useState(false);

  useEffect(() => {
    setFullName(user?.fullName ?? "");
    setPhone(user?.phone ?? "");
    setEmail(user?.email ?? "");
  }, [user?.fullName, user?.phone, user?.email]);

  if (!user) return null;

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    if (!fullName.trim()) {
      toast.error("Please enter your full name");
      return;
    }
    setSavingProfile(true);
    try {
      await authService.updateProfile({
        fullName: fullName.trim(),
        phone: phone.trim(),
        email: email.trim(),
      });
      toast.success("Profile updated");
      onUpdated?.();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not update profile");
    } finally {
      setSavingProfile(false);
    }
  }

  async function savePassword(e: React.FormEvent) {
    e.preventDefault();
    if (newPassword.length < 8) {
      toast.error("New password must be at least 8 characters");
      return;
    }
    if (newPassword !== confirmPassword) {
      toast.error("New passwords do not match");
      return;
    }
    setSavingPassword(true);
    try {
      await authService.changePassword({
        ...(currentPassword ? { currentPassword } : {}),
        newPassword,
      });
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      toast.success("Password updated cleanly");
      onUpdated?.();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not update password");
    } finally {
      setSavingPassword(false);
    }
  }

  return (
    <div className="space-y-4">
      {user.mustChangePassword && (
        <div className="flex items-start gap-2.5 rounded-2xl border border-amber-500/40 bg-amber-50 p-4 text-xs text-amber-950">
          <ShieldAlert className="mt-0.5 size-4 shrink-0 text-amber-700" />
          <div>
            <p className="font-bold">Temporary 5-digit PIN active</p>
            <p className="mt-0.5">
              For your security, please set your own personal 8+ character password below using your
              5-digit temporary PIN as the current password.
            </p>
          </div>
        </div>
      )}

      <section className="rounded-2xl border bg-card p-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h1 className="text-xl font-semibold">
              {user.fullName?.trim() || "Complete your profile"}
            </h1>
            {subtitle && <p className="text-xs text-muted-foreground">{subtitle}</p>}
          </div>
          {roleLabel && (
            <span className="rounded-full bg-primary/10 px-3 py-1 text-[11px] font-bold uppercase text-primary">
              {roleLabel}
            </span>
          )}
        </div>

        <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
          {user.phone && (
            <span className="inline-flex items-center gap-1">
              <Phone className="size-3.5 text-primary" /> {user.phone}
            </span>
          )}
          {user.email && (
            <span className="inline-flex items-center gap-1">
              <Mail className="size-3.5 text-primary" /> {user.email}
            </span>
          )}
        </div>
      </section>

      <form onSubmit={saveProfile} className="space-y-3 rounded-2xl border bg-card p-5">
        <h2 className="flex items-center gap-2 text-base font-semibold">
          <UserCheck className="size-4 text-primary" /> Personal details
        </h2>
        <label className="block text-xs font-semibold text-muted-foreground">
          Full name (used for greeting &amp; tickets)
          <input
            required
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            placeholder="e.g. Thabo Simuvwenze"
            className="input mt-1"
          />
        </label>
        <label className="block text-xs font-semibold text-muted-foreground">
          Phone number
          <input
            type="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="e.g. 0971234567 or +260971234567"
            className="input mt-1"
          />
        </label>
        <label className="block text-xs font-semibold text-muted-foreground">
          Email address
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
            className="input mt-1"
          />
        </label>
        <button
          disabled={savingProfile}
          className="w-full rounded-xl bg-primary py-2.5 text-sm font-bold text-primary-foreground disabled:opacity-60"
        >
          {savingProfile ? "Saving…" : "Save profile changes"}
        </button>
      </form>

      <form onSubmit={savePassword} className="space-y-3 rounded-2xl border bg-card p-5">
        <h2 className="flex items-center gap-2 text-base font-semibold">
          <KeyRound className="size-4 text-accent" /> Password &amp; credentials
        </h2>
        <label className="block text-xs font-semibold text-muted-foreground">
          Current password (or 5-digit temporary PIN)
          <input
            type="password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            placeholder="Leave blank if you signed up with OTP only"
            className="input mt-1"
          />
        </label>
        <label className="block text-xs font-semibold text-muted-foreground">
          New password (8+ characters)
          <input
            required
            minLength={8}
            type="password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder="Enter new password"
            className="input mt-1"
          />
        </label>
        <label className="block text-xs font-semibold text-muted-foreground">
          Confirm new password
          <input
            required
            minLength={8}
            type="password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            placeholder="Repeat new password"
            className="input mt-1"
          />
        </label>
        <button
          disabled={savingPassword}
          className="w-full rounded-xl bg-accent py-2.5 text-sm font-bold text-accent-foreground disabled:opacity-60"
        >
          {savingPassword ? "Updating…" : "Update password"}
        </button>
      </form>
    </div>
  );
}
