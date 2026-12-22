import { ogContentType, ogImage, ogSize } from "@/lib/og";

export const alt = "Ingress to Gateway API converter, a free tool by Ajay Autade";
export const size = ogSize;
export const contentType = ogContentType;

export default function Image() {
  return ogImage({ eyebrow: "Free tool", title: "Ingress to Gateway API converter", detail: "ingress-nginx Ingresses to a Gateway and HTTPRoutes, with every annotation accounted for." });
}
