import { ogContentType, ogImage, ogSize } from "@/lib/og";

export const alt = "Free DevOps tools by Ajay Autade";
export const size = ogSize;
export const contentType = ogContentType;

export default function Image() {
  return ogImage({ eyebrow: "Free tools", title: "Free DevOps tools", detail: "AWS, Kubernetes, Docker and CI/CD tools that run in your browser." });
}
