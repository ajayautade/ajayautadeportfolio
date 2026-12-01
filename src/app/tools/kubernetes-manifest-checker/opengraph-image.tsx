import { ogContentType, ogImage, ogSize } from "@/lib/og";

export const alt = "Kubernetes manifest checker, a free tool by Ajay Autade";
export const size = ogSize;
export const contentType = ogContentType;

export default function Image() {
  return ogImage({ eyebrow: "Free tool", title: "Kubernetes manifest checker", detail: "Image tags, resources, probes and security context, line by line." });
}
