import { ogContentType, ogImage, ogSize } from "@/lib/og";

export const alt = "GitHub Actions cost calculator, a free tool by Ajay Autade";
export const size = ogSize;
export const contentType = ogContentType;

export default function Image() {
  return ogImage({ eyebrow: "Free tool", title: "GitHub Actions cost calculator", detail: "Your jobs, your runners, and what rounding up really costs." });
}
