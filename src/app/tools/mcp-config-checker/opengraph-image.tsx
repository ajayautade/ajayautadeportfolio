import { ogContentType, ogImage, ogSize } from "@/lib/og";

export const alt = "MCP config checker, a free tool by Ajay Autade";
export const size = ogSize;
export const contentType = ogContentType;

export default function Image() {
  return ogImage({ eyebrow: "Free tool", title: "MCP config checker", detail: "Plain-text tokens, unpinned packages and folders that give away too much." });
}
