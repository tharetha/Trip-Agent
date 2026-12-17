import { apiFetch } from "../lib/api-client";

export const inquiriesService = {
  create(input: { name: string; contact: string; message: string }): Promise<{ ok: true }> {
    return apiFetch<{ ok: true }>("/inquiries", {
      method: "POST",
      auth: false,
      body: JSON.stringify(input),
    });
  },
};
