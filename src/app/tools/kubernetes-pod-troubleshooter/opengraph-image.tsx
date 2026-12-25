import { ogContentType, ogImage, ogSize } from "@/lib/og";

export const alt = "Kubernetes pod troubleshooter, a free tool by Ajay Autade";
export const size = ogSize;
export const contentType = ogContentType;

export default function Image() {
  return ogImage({ eyebrow: "Free tool", title: "Kubernetes pod troubleshooter", detail: "Paste kubectl describe pod. Get the cause, the fix and the next command." });
}
