/**
 * Lightweight Firebase Phone Authentication helper.
 * Loads Firebase Web SDK dynamically only when VITE_FIREBASE_API_KEY is configured,
 * keeping zero overhead when using password or Brevo email fallback.
 */

export interface FirebaseWebConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
}

export function getFirebaseWebConfig(): FirebaseWebConfig | null {
  const apiKey = (import.meta.env["VITE_FIREBASE_API_KEY"] as string | undefined)?.trim();
  const authDomain = (import.meta.env["VITE_FIREBASE_AUTH_DOMAIN"] as string | undefined)?.trim();
  const projectId = (import.meta.env["VITE_FIREBASE_PROJECT_ID"] as string | undefined)?.trim();

  if (!apiKey || !authDomain || !projectId) return null;
  return { apiKey, authDomain, projectId };
}

export async function sendFirebasePhoneOtp(
  phoneE164: string,
  recaptchaContainerId: string,
): Promise<{ confirm: (otpCode: string) => Promise<string> }> {
  const cfg = getFirebaseWebConfig();
  if (!cfg) {
    throw new Error("Firebase Phone Auth is not configured in client environment variables.");
  }

  const [{ initializeApp, getApps }, { getAuth, RecaptchaVerifier, signInWithPhoneNumber }] =
    await Promise.all([import("firebase/app"), import("firebase/auth")]);

  const app = getApps().length > 0 ? getApps()[0]! : initializeApp(cfg);
  const auth = getAuth(app);
  const verifier = new RecaptchaVerifier(auth, recaptchaContainerId, { size: "invisible" });

  try {
    const confirmation = await signInWithPhoneNumber(auth, phoneE164, verifier);
    return {
      confirm: async (otpCode: string) => {
        const cred = await confirmation.confirm(otpCode);
        return cred.user.getIdToken();
      },
    };
  } catch (err) {
    verifier.clear();
    throw err;
  }
}
