import { BadgeCheck } from "lucide-react";

export function VerifiedBadge({
  size = "sm",
  title = "Verified Operator",
}: {
  size?: "xs" | "sm" | "md";
  title?: string;
}) {
  const cls =
    size === "xs" ? "size-3.5" : size === "md" ? "size-5" : "size-4";
  return (
    <span title={title} aria-label={title} className="inline-flex shrink-0 items-center align-middle">
      <BadgeCheck className={`${cls} fill-sky-500 text-white`} />
    </span>
  );
}
