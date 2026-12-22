import { ogContentType, ogImage, ogSize } from "@/lib/og";

export const alt = "Kubernetes Secret decoder and encoder, a free tool by Ajay Autade";
export const size = ogSize;
export const contentType = ogContentType;

export default function Image() {
  return ogImage({ eyebrow: "Free tool", title: "Kubernetes Secret decoder and encoder", detail: "Read every value in a Secret, or build one. In your browser only." });
}
