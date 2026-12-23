import { ogContentType, ogImage, ogSize } from "@/lib/og";

export const alt = "Hire Ajay Autade for a project or a role";
export const size = ogSize;
export const contentType = ogContentType;

export default function Image() {
  return ogImage({
    eyebrow: "Hire me",
    title: "Hire a DevOps, cloud or platform engineer",
    detail: "For a fixed-scope project or a role on your team.",
  });
}
