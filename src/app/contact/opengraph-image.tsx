import { ogContentType, ogImage, ogSize } from "@/lib/og";

export const alt = "Contact Ajay Autade";
export const size = ogSize;
export const contentType = ogContentType;

export default function Image() {
  return ogImage({ eyebrow: "Contact", title: "Let’s talk about your infrastructure", detail: "Tell me what you run and what needs fixing." });
}
