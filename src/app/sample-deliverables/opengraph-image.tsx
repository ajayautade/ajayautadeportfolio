import { ogContentType, ogImage, ogSize } from "@/lib/og";

export const alt = "Sample deliverables from Ajay Autade: a written scope, an infrastructure review and a handover README";
export const size = ogSize;
export const contentType = ogContentType;

export default function Image() {
  return ogImage({
    eyebrow: "Sample deliverables",
    title: "What you get, written down before you hire me.",
    detail: "A scope, a review and a handover README, based on a public project.",
  });
}
