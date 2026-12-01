import { ogContentType, ogImage, ogSize } from "@/lib/og";

export const alt = "Get a rough price for Cloud and DevOps work by Ajay Autade";
export const size = ogSize;
export const contentType = ogContentType;

export default function Image() {
  return ogImage({
    eyebrow: "Rough price",
    title: "Get a rough price in a minute.",
    detail: "Published starting prices, in USD. The final price is set in a written scope.",
  });
}
