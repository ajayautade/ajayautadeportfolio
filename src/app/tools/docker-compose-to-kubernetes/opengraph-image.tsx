import { ogContentType, ogImage, ogSize } from "@/lib/og";

export const alt = "Docker Compose to Kubernetes converter, a free tool by Ajay Autade";
export const size = ogSize;
export const contentType = ogContentType;

export default function Image() {
  return ogImage({
    eyebrow: "Free tool",
    title: "Docker Compose to Kubernetes converter",
    detail: "Deployments, Services, volumes and Secrets, plus what didn't carry over.",
  });
}
