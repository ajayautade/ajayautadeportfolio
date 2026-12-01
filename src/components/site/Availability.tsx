import { site } from "@/lib/site";

/** One line about current capacity, from site.availability. Renders nothing while that is empty. */
export default function Availability({ className = "" }: { className?: string }) {
  if (!site.availability) return null;
  return (
    <p className={`flex items-start gap-2.5 text-sm text-text-secondary [&>span]:mt-1.5 ${className}`}>
      <span className="h-2 w-2 shrink-0 rounded-full bg-success" aria-hidden="true" />
      {site.availability}
    </p>
  );
}
