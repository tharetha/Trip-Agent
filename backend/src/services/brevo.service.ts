import { getEnv } from "../config/env.js";
import { BadRequestError } from "../middleware/error-handler.js";

export interface SendTransactionalEmailInput {
  toEmail: string;
  toName?: string;
  subject: string;
  htmlContent: string;
  textContent: string;
}

export function isBrevoConfigured(): boolean {
  const env = getEnv();
  return Boolean(env.BREVO_API_KEY?.trim() && env.BREVO_SENDER_EMAIL?.trim());
}

/**
 * Sends transactional email exclusively via Brevo's HTTP API (no raw SMTP).
 * Fails loudly when API credentials are not configured.
 */
export async function sendBrevoEmail(input: SendTransactionalEmailInput): Promise<{ messageId?: string }> {
  const env = getEnv();
  const apiKey = env.BREVO_API_KEY?.trim();
  const senderEmail = env.BREVO_SENDER_EMAIL?.trim();

  if (!apiKey || !senderEmail) {
    throw new BadRequestError(
      "Email verification fallback is not configured on this server (missing BREVO_API_KEY / BREVO_SENDER_EMAIL).",
      "BREVO_NOT_CONFIGURED",
    );
  }

  const res = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: {
      accept: "application/json",
      "content-type": "application/json",
      "api-key": apiKey,
    },
    body: JSON.stringify({
      sender: { name: env.BREVO_SENDER_NAME, email: senderEmail },
      to: [{ email: input.toEmail, name: input.toName || input.toEmail }],
      subject: input.subject,
      htmlContent: input.htmlContent,
      textContent: input.textContent,
    }),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    console.error(`[brevo] API error (${res.status}): ${body}`);
    throw new Error("Could not send transactional email via Brevo");
  }

  const data = (await res.json().catch(() => ({}))) as { messageId?: string };
  return data;
}

export async function sendStaffWelcomeEmail(input: {
  toEmail: string;
  fullName: string;
  operatorName: string;
  role: string;
  temporaryPassword?: string | null;
  phone?: string | null;
}): Promise<boolean> {
  if (!isBrevoConfigured()) return false;

  const pinBlock = input.temporaryPassword
    ? `<p><strong>Your 5-digit temporary PIN password:</strong> <code style="font-size:18px;padding:4px 8px;background:#f3f4f6;border-radius:6px;">${input.temporaryPassword}</code></p>
       <p>Please sign in to the Trip Agent Crew app (or Web Portal for dispatchers) using your ${input.phone ? `phone (${input.phone}) or ` : ""}email (${input.toEmail}) and temporary PIN, then update your password in your Profile.</p>`
    : `<p>Your existing Trip Agent account has been linked to <strong>${input.operatorName}</strong> as <strong>${input.role}</strong>. Sign in using your existing password, Phone OTP, or Email OTP fallback.</p>`;

  const textPin = input.temporaryPassword
    ? `Temporary 5-digit PIN: ${input.temporaryPassword}\nSign in using your ${input.phone ? `phone (${input.phone}) or ` : ""}email (${input.toEmail}) and update your password in Profile.`
    : `Your account has been linked as ${input.role}. Sign in with your existing credentials.`;

  try {
    await sendBrevoEmail({
      toEmail: input.toEmail,
      toName: input.fullName,
      subject: `Welcome to ${input.operatorName} on Trip Agent (${input.role})`,
      htmlContent: `
        <div style="font-family:sans-serif;max-width:520px;line-height:1.5;color:#1f2937;">
          <h2 style="color:#264d3b;">Welcome to ${input.operatorName}</h2>
          <p>Hi ${input.fullName},</p>
          <p>You have been added to <strong>${input.operatorName}</strong> on Trip Agent as a <strong>${input.role.toUpperCase()}</strong>.</p>
          ${pinBlock}
          <p style="font-size:12px;color:#6b7280;">Trip Agent Operations</p>
        </div>
      `,
      textContent: `Hi ${input.fullName},\n\nYou have been added to ${input.operatorName} on Trip Agent as a ${input.role.toUpperCase()}.\n${textPin}\n\nTrip Agent Operations`,
    });
    return true;
  } catch (err) {
    console.warn("[brevo] Staff welcome email failed:", err);
    return false;
  }
}
