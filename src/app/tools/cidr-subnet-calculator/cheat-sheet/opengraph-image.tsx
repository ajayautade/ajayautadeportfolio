import { ogContentType, ogImage, ogSize } from "@/lib/og";

export const alt = "CIDR cheat sheet by Ajay Autade";
export const size = ogSize;
export const contentType = ogContentType;

export default function Image() {
  return ogImage({ eyebrow: "Reference", title: "CIDR cheat sheet", detail: "Subnet masks, hosts and usable AWS addresses, /8 to /32." });
}
