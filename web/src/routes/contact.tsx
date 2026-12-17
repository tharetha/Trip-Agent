import { createFileRoute } from "@tanstack/react-router";
import { toast } from "sonner";
import { inquiriesService } from "@/services/inquiries.service";

export const Route = createFileRoute("/contact")({
  head: () => ({
    meta: [
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { title: "Contact Trip Agent — Lusaka" },
      { name: "description", content: "Talk to a Trip Agent travel agent in Lusaka by phone, WhatsApp or email." },
      { property: "og:title", content: "Contact Trip Agent" },
      { property: "og:description", content: "Real travel agents in Lusaka, ready to help." },
    ],
  }),
  component: Contact,
});

function Contact() {
  return (
    <main className="mx-auto grid max-w-5xl gap-10 px-4 py-12 md:grid-cols-2">
      <div>
        <h1 className="text-4xl font-semibold">Talk to us</h1>
        <p className="mt-3 text-muted-foreground">Our Lusaka team is here 24/7.</p>
        <ul className="mt-6 space-y-2">
          <li>📍 Cairo Road, Lusaka</li>
          <li>📞 +260 97 000 0000</li>
          <li>✉️ hello@tripagent.travel</li>
        </ul>
      </div>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const form = e.currentTarget;
          const f = new FormData(form);
          try {
            await inquiriesService.create({
              name: String(f.get("name")), contact: String(f.get("contact")), message: String(f.get("message")),
            });
            toast.success("Thanks! We'll be in touch soon.");
            form.reset();
          } catch {
            toast.error("Sorry, that didn't send. Please try again.");
          }
        }}
        className="space-y-3 rounded-2xl bg-card p-6 shadow-sm"
      >
        <input name="name" required placeholder="Your name" className="w-full rounded-xl border bg-background px-3 py-3" />
        <input name="contact" required placeholder="Phone or email" className="w-full rounded-xl border bg-background px-3 py-3" />
        <textarea name="message" required rows={4} placeholder="Where would you like to go?" className="w-full rounded-xl border bg-background px-3 py-3" />
        <button className="w-full rounded-xl bg-accent py-3 font-bold text-accent-foreground">Send</button>
      </form>
    </main>
  );
}
