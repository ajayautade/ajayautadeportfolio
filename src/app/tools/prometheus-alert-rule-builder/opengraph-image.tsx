import { ogContentType, ogImage, ogSize } from "@/lib/og";

export const alt = "Prometheus alert rule builder and checker, a free tool by Ajay Autade";
export const size = ogSize;
export const contentType = ogContentType;

export default function Image() {
  return ogImage({ eyebrow: "Free tool", title: "Prometheus alert rule builder and checker", detail: "Write alerting rules from templates, then lint any rule file." });
}
