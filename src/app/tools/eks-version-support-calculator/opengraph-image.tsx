import { ogContentType, ogImage, ogSize } from "@/lib/og";

export const alt = "EKS version support calculator, a free tool by Ajay Autade";
export const size = ogSize;
export const contentType = ogContentType;

export default function Image() {
  return ogImage({ eyebrow: "Free tool", title: "EKS version support calculator", detail: "End of support dates, extended support cost and the upgrade path." });
}
