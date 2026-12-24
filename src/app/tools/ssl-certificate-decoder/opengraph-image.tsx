import { ogContentType, ogImage, ogSize } from "@/lib/og";

export const alt = "SSL certificate decoder, a free tool by Ajay Autade";
export const size = ogSize;
export const contentType = ogContentType;

export default function Image() {
  return ogImage({ eyebrow: "Free tool", title: "SSL certificate decoder", detail: "Names, dates, chain order and when to renew. Decoded in your browser." });
}
