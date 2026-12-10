import { ogContentType, ogImage, ogSize } from "@/lib/og";

export const alt = "DevOps blog by Ajay Autade";
export const size = ogSize;
export const contentType = ogContentType;

export default function Image() {
  return ogImage({ eyebrow: "Blog", title: "DevOps blog", detail: "AWS, Docker, Kubernetes and CI/CD, with the commands and configuration used." });
}
