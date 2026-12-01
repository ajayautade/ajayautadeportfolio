import { ogContentType, ogImage, ogSize } from "@/lib/og";

export const alt = "GitHub Actions workflow checker, a free tool by Ajay Autade";
export const size = ogSize;
export const contentType = ogContentType;

export default function Image() {
  return ogImage({ eyebrow: "Free tool", title: "Workflow checker", detail: "GitHub Actions security and reliability, line by line." });
}
