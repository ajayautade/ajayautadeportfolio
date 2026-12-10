import { ogContentType, ogImage, ogSize } from "@/lib/og";

export const alt = "Privacy policy, Ajay Autade";
export const size = ogSize;
export const contentType = ogContentType;

export default function Image() {
  return ogImage({ eyebrow: "Policy", title: "Privacy Policy" });
}
