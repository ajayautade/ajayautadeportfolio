import { ogContentType, ogImage, ogSize } from "@/lib/og";

export const alt = "Uptime and error budget calculator, a free tool by Ajay Autade";
export const size = ogSize;
export const contentType = ogContentType;

export default function Image() {
  return ogImage({ eyebrow: "Free tool", title: "Uptime and error budget calculator", detail: "Allowed downtime, budget left, burn rate and combined availability." });
}
