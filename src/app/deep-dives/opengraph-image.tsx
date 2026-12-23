import { ogContentType, ogImage, ogSize } from "@/lib/og";

export const alt = "CI/CD pipeline simulator by Ajay Autade";
export const size = ogSize;
export const contentType = ogContentType;

export default function Image() {
  return ogImage({ eyebrow: "Pipeline simulator", title: "What happens after a git push" });
}
