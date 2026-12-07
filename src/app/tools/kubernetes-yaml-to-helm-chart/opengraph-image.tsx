import { ogContentType, ogImage, ogSize } from "@/lib/og";

export const alt = "Kubernetes YAML to Helm chart converter, a free tool by Ajay Autade";
export const size = ogSize;
export const contentType = ogContentType;

export default function Image() {
  return ogImage({ eyebrow: "Free tool", title: "Kubernetes YAML to Helm chart", detail: "Templates, values.yaml, and dev and prod values from your manifests." });
}
