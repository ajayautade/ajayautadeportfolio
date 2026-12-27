import { ogContentType, ogImage, ogSize } from "@/lib/og";

export const alt = "Nginx config checker, a free tool by Ajay Autade";
export const size = ogSize;
export const contentType = ogContentType;

export default function Image() {
  return ogImage({ eyebrow: "Free tool", title: "Nginx config checker", detail: "Find the mistake, get the corrected file, test any URL." });
}
