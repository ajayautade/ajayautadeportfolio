import { ogContentType, ogImage, ogSize } from "@/lib/og";
import { downtimeText, targetFromSlug, targetSlug, UPTIME_TARGETS } from "@/lib/uptime-targets";

export const alt = "Allowed downtime for an uptime target, by Ajay Autade";
export const size = ogSize;
export const contentType = ogContentType;

export function generateStaticParams() {
  return UPTIME_TARGETS.map((value) => ({ target: targetSlug(value) }));
}

export default async function Image({ params }: { params: Promise<{ target: string }> }) {
  const { target } = await params;
  const value = targetFromSlug(target);
  if (!value) return ogImage({ eyebrow: "Free tool", title: "Uptime and error budget calculator" });
  return ogImage({
    eyebrow: "Uptime target",
    title: `${value}% uptime: allowed downtime`,
    detail: `${downtimeText(value, "day")} a day, ${downtimeText(value, "month")} per 30-day month, ${downtimeText(value, "year")} a year.`,
  });
}
