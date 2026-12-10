import { ogContentType, ogImage, ogSize } from "@/lib/og";

export const alt = "Terms and conditions, Ajay Autade";
export const size = ogSize;
export const contentType = ogContentType;

export default function Image() {
  return ogImage({ eyebrow: "Policy", title: "Terms & Conditions" });
}
