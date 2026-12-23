import { ogContentType, ogImage, ogSize } from "@/lib/og";

export const alt = "GitHub repository checkup, a free tool by Ajay Autade";
export const size = ogSize;
export const contentType = ogContentType;

export default function Image() {
  return ogImage({ eyebrow: "Free tool", title: "GitHub repository checkup", detail: "Dockerfiles, workflows and Kubernetes manifests in one report." });
}
