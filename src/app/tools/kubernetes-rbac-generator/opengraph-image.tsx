import { ogContentType, ogImage, ogSize } from "@/lib/og";

export const alt = "Kubernetes RBAC generator and checker, a free tool by Ajay Autade";
export const size = ogSize;
export const contentType = ogContentType;

export default function Image() {
  return ogImage({ eyebrow: "Free tool", title: "Kubernetes RBAC generator and checker", detail: "Roles, bindings and the can-i commands to test them." });
}
