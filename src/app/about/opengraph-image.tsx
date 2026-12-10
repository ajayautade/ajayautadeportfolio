import { ogContentType, ogImage, ogSize } from "@/lib/og";

export const alt = "About Ajay Autade";
export const size = ogSize;
export const contentType = ogContentType;

export default function Image() {
  return ogImage({ eyebrow: "About", title: "Ajay Autade", detail: "Cloud & DevOps Engineer: AWS, Kubernetes, Terraform and CI/CD." });
}
