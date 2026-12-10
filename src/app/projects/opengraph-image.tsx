import { ogContentType, ogImage, ogSize } from "@/lib/og";

export const alt = "DevOps and cloud projects by Ajay Autade";
export const size = ogSize;
export const contentType = ogContentType;

export default function Image() {
  return ogImage({ eyebrow: "Projects", title: "DevOps & cloud projects", detail: "Pipelines, Kubernetes, Terraform and AWS, with the code on GitHub." });
}
