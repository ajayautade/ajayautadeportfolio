import { ogContentType, ogImage, ogSize } from "@/lib/og";

export const alt = "Terraform plan explainer, a free tool by Ajay Autade";
export const size = ogSize;
export const contentType = ogContentType;

export default function Image() {
  return ogImage({
    eyebrow: "Free tool",
    title: "Terraform plan explainer",
    detail: "Creates, updates, replacements and destroys, risky ones first.",
  });
}
